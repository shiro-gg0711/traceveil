import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ArenaView } from './Arena';
import { type ArenaSummary, api, fileUrl, type RefSummary, type RunSummary } from './api';
import { BlendView } from './Blend';
import { BROWSER_LABEL, type BrowserSource, desktop } from './desktop';

type Route =
  | { kind: 'home' }
  | { kind: 'ref'; name: string }
  | { kind: 'run'; id: string }
  | { kind: 'arena'; id: string }
  | { kind: 'blend' };

function parseHash(): Route {
  const [, kind, id] = window.location.hash.split('/');
  if (kind === 'refs' && id) return { kind: 'ref', name: decodeURIComponent(id) };
  if (kind === 'runs' && id) return { kind: 'run', id: decodeURIComponent(id) };
  if (kind === 'blend') return { kind: 'blend' };
  if (kind === 'arenas' && id) return { kind: 'arena', id: decodeURIComponent(id) };
  return { kind: 'home' };
}

const pct = (v: number) => `${(Math.round(v * 1000) / 10).toFixed(1)}%`;

export function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [refs, setRefs] = useState<RefSummary[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [arenas, setArenas] = useState<ArenaSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    Promise.all([api.refs(), api.runs(), api.arenas()])
      .then(([r, u, a]) => {
        setRefs(r);
        setRuns(u);
        setArenas(a);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    reload();
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [reload]);

  return (
    <div className="shell">
      <aside className="side">
        <a className="brand" href="#/">
          Design DNA Studio
        </a>
        <ul className="nav">
          <li>
            <a href="#/blend" aria-current={route.kind === 'blend'}>
              Blend
            </a>
          </li>
        </ul>
        <h2 className="side-title">References</h2>
        <ul className="nav">
          {refs.map((r) => (
            <li key={r.name}>
              <a
                href={`#/refs/${encodeURIComponent(r.name)}`}
                aria-current={route.kind === 'ref' && route.name === r.name}
              >
                {r.name}
              </a>
            </li>
          ))}
          {refs.length === 0 && <li className="muted">none yet</li>}
        </ul>
        <h2 className="side-title">Arena</h2>
        <ul className="nav">
          {arenas.map((a) => (
            <li key={a.id}>
              <a
                href={`#/arenas/${encodeURIComponent(a.id)}`}
                aria-current={route.kind === 'arena' && route.id === a.id}
              >
                {a.id} <span className="muted">{a.selected ? `✓ ${a.selected}` : (a.best ?? '')}</span>
              </a>
            </li>
          ))}
          {arenas.length === 0 && <li className="muted">none yet</li>}
        </ul>
        <h2 className="side-title">Critique runs</h2>
        <ul className="nav">
          {runs.map((r) => (
            <li key={r.runId}>
              <a
                href={`#/runs/${encodeURIComponent(r.runId)}`}
                aria-current={route.kind === 'run' && route.id === r.runId}
              >
                <span className={`dot ${r.verdict}`} />
                {r.runId} <span className="muted">{r.score}</span>
              </a>
            </li>
          ))}
          {runs.length === 0 && <li className="muted">none yet</li>}
        </ul>
      </aside>
      <main className="main">
        {error && <p className="banner">{error}</p>}
        {route.kind === 'home' && <Home refs={refs} onDone={reload} />}
        {route.kind === 'ref' && <RefView name={route.name} />}
        {route.kind === 'run' && <RunView id={route.id} />}
        {route.kind === 'arena' && <ArenaView id={route.id} onChange={reload} />}
        {route.kind === 'blend' && <BlendView refs={refs} onSaved={reload} />}
      </main>
    </div>
  );
}

function Home({ refs, onDone }: { refs: RefSummary[]; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [target, setTarget] = useState('');

  const run =
    (label: string, fn: (f: FormData) => Promise<string>) => async (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const form = new FormData(e.currentTarget);
      setBusy(label);
      setMsg(null);
      try {
        window.location.hash = await fn(form);
        onDone();
      } catch (err) {
        setMsg((err as Error).message);
      } finally {
        setBusy(null);
      }
    };

  return (
    <section>
      <h1>Overview</h1>
      <p className="lede">
        Extract measurable design rules from a reference URL, then critique a page against them. The same
        functions run from the CLI: <code>npm run dna -- extract | compile | critique</code>.
      </p>
      {desktop && <DesktopPanel />}
      <div className="forms">
        <form
          className="panel"
          onSubmit={run('extract', async (f) => {
            const r = await api.extract(String(f.get('url')), String(f.get('name')));
            return `#/refs/${encodeURIComponent(r.name)}`;
          })}
        >
          <h2>Extract a reference</h2>
          <label>
            Public URL
            <input name="url" type="url" required placeholder="https://example.com/" />
          </label>
          <label>
            Name
            <input name="name" required pattern="[A-Za-z0-9][A-Za-z0-9._-]*" placeholder="example" />
          </label>
          <button type="submit" disabled={busy !== null}>
            {busy === 'extract' ? 'Extracting…' : 'Extract'}
          </button>
        </form>
        <form
          className="panel"
          onSubmit={run('critique', async (f) => {
            const r = await api.critique(String(f.get('url')), String(f.get('ref')));
            return `#/runs/${encodeURIComponent(r.runId)}`;
          })}
        >
          <h2>Critique a page</h2>
          <label>
            Target URL
            <input
              name="url"
              type="url"
              required
              placeholder="http://localhost:5173/"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          {desktop && (
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                const url = await desktop?.pickHtml();
                if (url) setTarget(url);
              }}
            >
              Choose an HTML file…
            </button>
          )}
          <label>
            Reference
            <select name="ref" required>
              {refs.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy !== null || refs.length === 0}>
            {busy === 'critique' ? 'Running…' : 'Run critique'}
          </button>
        </form>
        <form
          className="panel"
          onSubmit={run('arena', async (f) => {
            const r = await api.createArena(String(f.get('id')), String(f.get('ref')));
            return `#/arenas/${encodeURIComponent(r.arenaId)}`;
          })}
        >
          <h2>Design Arena</h2>
          <p className="muted">
            Renders the example content in three compositions with this DNA and critiques each at PC and SP.
          </p>
          <label>
            Arena id
            <input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9._-]*" placeholder="landing" />
          </label>
          <label>
            Reference
            <select name="ref" required>
              {refs.map((r) => (
                <option key={r.name}>{r.name}</option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy !== null || refs.length === 0}>
            {busy === 'arena' ? 'Running (~30 s)…' : 'Run arena'}
          </button>
        </form>
      </div>
      {msg && <p className="banner">{msg}</p>}
    </section>
  );
}

function DesktopPanel() {
  const [status, setStatus] = useState<BrowserSource | null | 'checking'>('checking');
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    desktop
      ?.browserStatus()
      .then(setStatus)
      .catch((e: Error) => setErr(e.message));
    return desktop?.onBrowserProgress(setProgress);
  }, []);

  const install = async () => {
    setErr(null);
    setProgress('Starting download…');
    try {
      setStatus(await (desktop as NonNullable<typeof desktop>).installBrowser());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="panel desktop">
      <div>
        <h2>Browser for extract and critique</h2>
        {status === 'checking' && <p className="muted">Checking…</p>}
        {status && status !== 'checking' && <p>Using {BROWSER_LABEL[status]}.</p>}
        {status === null && (
          <p>
            No Chrome or Edge found. Download Playwright's headless Chromium (about 100 MB) into the app data
            folder to start extracting.
          </p>
        )}
        {progress && <p className="muted">{progress}</p>}
        {err && <p className="banner">{err}</p>}
      </div>
      <div className="actions">
        {status === null && (
          <button type="button" onClick={install} disabled={progress !== null}>
            {progress ? 'Downloading…' : 'Download Chromium'}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => desktop?.openData('.dna')}>
          Open data folder
        </button>
      </div>
    </div>
  );
}

function useLoad<T>(fn: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload only when the key changes
  useEffect(() => {
    setData(null);
    setErr(null);
    fn()
      .then(setData)
      .catch((e: Error) => setErr(e.message));
  }, [key]);
  return { data, err };
}

function RefView({ name }: { name: string }) {
  const { data, err } = useLoad(() => api.ref(name), name);
  const [tab, setTab] = useState<'tokens' | 'rules' | 'json'>('tokens');
  if (err) return <p className="banner">{err}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { dna } = data;
  const t = dna.typography;
  return (
    <section>
      <h1>{data.name}</h1>
      <p className="meta">
        <a href={dna.source.url}>{dna.source.url}</a> · {dna.source.viewport.width}×
        {dna.source.viewport.height} · captured {dna.source.capturedAt.slice(0, 16).replace('T', ' ')} ·{' '}
        <code>{data.dnaPath}</code>
      </p>

      <h2>Color</h2>
      <p className="meta">
        accent area {pct(dna.color.accentAreaRatio)} · neutral area {pct(dna.color.neutralAreaRatio)} · accent
        hues {dna.color.accentHueCount}
      </p>
      <ul className="swatches">
        {dna.color.palette.map((p) => (
          <li key={p.hex}>
            <span className="chip" style={{ background: p.hex }} />
            <code>{p.hex}</code>
            <span className="muted">
              {p.role} · {pct(p.areaRatio)}
            </span>
          </li>
        ))}
      </ul>

      {dna.color.allowedColors.length > 0 && (
        <p className="meta">
          allowed, not tokenized:{' '}
          {dna.color.allowedColors.map((p) => (
            <span key={p.hex} className="mini">
              <span className="chip small" style={{ background: p.hex }} />
              <code>{p.hex}</code>
            </span>
          ))}
        </p>
      )}

      <h2>Typography</h2>
      <p className="meta">
        body {t.bodySize}px · h1 {t.h1Size}px · jump ratio <strong>{t.jumpRatio}</strong> · scale ratio{' '}
        {t.scaleRatio} · line-height {t.lineHeight.body}/{t.lineHeight.heading} · families{' '}
        {t.families.map((f) => `${f.family} (${f.role} ${pct(f.usageRatio)})`).join(', ')}
      </p>
      <table className="table">
        <tbody>
          {[...t.scale].reverse().map((s) => (
            <tr key={s}>
              <td className="num">{s}px</td>
              <td className="sample" style={{ fontSize: Math.min(s, 64) }}>
                Ag
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Spacing and shape</h2>
      <p className="meta">
        base {dna.spacing.baseUnit}px · on-grid {pct(dna.spacing.onGridRatio)} · section gap{' '}
        {dna.spacing.sectionGapMedian}px · radii{' '}
        {dna.shape.radii
          .map((r) => `${r.px >= 9999 ? 'full' : `${r.px}px`} (${pct(r.usageRatio)})`)
          .join(', ')}{' '}
        · shadows {dna.shape.shadowCount} · max width {dna.layout.contentMaxWidth}px · measure{' '}
        {dna.layout.measureChars} ch
      </p>
      <ul className="bars">
        {dna.spacing.scale.map((s) => (
          <li key={s}>
            <span className="num">{s}px</span>
            <span className="bar" style={{ width: Math.min(s, 400) }} />
          </li>
        ))}
      </ul>

      <h2>Anti-Slop constraints</h2>
      <ul className="list">
        {dna.antiSlop.map((c) => (
          <li key={c.id}>
            <code>{c.id}</code> <span className={`sev ${c.severity}`}>{c.severity}</span> {c.description}
          </li>
        ))}
        {dna.notes.map((n) => (
          <li key={n} className="muted">
            {n}
          </li>
        ))}
      </ul>

      <h2>Generated files</h2>
      {desktop && (
        <p>
          <button type="button" className="secondary" onClick={() => desktop?.exportRef(name)}>
            Export tokens.css and .claude/rules/design.md…
          </button>
        </p>
      )}
      <div className="tabs" role="tablist">
        {(['tokens', 'rules', 'json'] as const).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {k === 'tokens' ? 'tokens.css' : k === 'rules' ? '.claude/rules/design.md' : 'design-dna.json'}
          </button>
        ))}
      </div>
      <pre className="code">
        {tab === 'tokens' ? data.tokensCss : tab === 'rules' ? data.designMd : JSON.stringify(dna, null, 2)}
      </pre>

      <h2>Reference screenshots</h2>
      <div className="shots">
        {data.tiles.map((p) => (
          <a key={p} href={fileUrl(p)}>
            <img src={fileUrl(p)} alt={p} loading="lazy" />
          </a>
        ))}
      </div>
    </section>
  );
}

function RunView({ id }: { id: string }) {
  const { data, err } = useLoad(() => api.run(id), id);
  const [raw, setRaw] = useState(false);
  if (err) return <p className="banner">{err}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const r = data.report;
  const sbs = r.images.filter((i) => i.kind === 'side-by-side');
  return (
    <section>
      <h1>
        <span className={`verdict ${r.verdict}`}>{r.verdict.toUpperCase()}</span> {r.score}/100
      </h1>
      <p className="meta">
        {r.counts.error} errors · {r.counts.warn} warns · delta: fixed {r.delta.fixed}, new {r.delta.new},
        remaining {r.delta.remaining}
        {r.delta.previousRunId ? ` (vs ${r.delta.previousRunId})` : ' (first run)'}
      </p>
      <p className="meta">
        target <a href={r.targetUrl}>{r.targetUrl}</a> · DNA <code>{r.dnaPath}</code> · run{' '}
        <code>{r.runId}</code>
      </p>

      <h2>Violations ({r.violations.length})</h2>
      <table className="table violations">
        <thead>
          <tr>
            <th>Severity</th>
            <th>Check</th>
            <th>Element</th>
            <th>Actual</th>
            <th>Fix</th>
            <th>Crop</th>
          </tr>
        </thead>
        <tbody>
          {r.violations.map((v) => (
            <tr key={v.id}>
              <td>
                <span className={`sev ${v.severity}`}>{v.severity}</span>
              </td>
              <td>
                <code>{v.check}</code>
              </td>
              <td>
                <code className="selector">{v.selector}</code>
                {v.snippet && <div className="muted">“{v.snippet}”</div>}
              </td>
              <td>
                {v.property}: {v.actual}
                <div className="muted">expected {v.expected}</div>
              </td>
              <td>{v.fix}</td>
              <td>
                {v.crop && (
                  <a href={fileUrl(v.crop)}>
                    <img className="crop" src={fileUrl(v.crop)} alt={`crop ${v.id}`} loading="lazy" />
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Reference | target</h2>
      <div className="shots wide">
        {sbs.map((i) => (
          <a key={i.path} href={fileUrl(i.path)}>
            <img src={fileUrl(i.path)} alt={i.path} loading="lazy" />
          </a>
        ))}
      </div>

      <h2>
        report.md{' '}
        <button type="button" className="link" onClick={() => setRaw(!raw)}>
          {raw ? 'hide' : 'show'}
        </button>
      </h2>
      {raw && <pre className="code">{data.reportMd}</pre>}
    </section>
  );
}
