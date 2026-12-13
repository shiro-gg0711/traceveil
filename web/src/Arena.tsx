// Design Arena: same DNA + content, several compositions side by side with PC/SP previews and scores.
import { useEffect, useState } from 'react';
import type { ArenaResult, ArenaVariantResult } from '../../src/arena/schema';
import { type ArenaDetail, api, fileUrl } from './api';

type View = 'pc' | 'sp';

export function ArenaView({ id, onChange }: { id: string; onChange: () => void }) {
  const [data, setData] = useState<ArenaDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<View>('pc');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setData(null);
    setErr(null);
    api
      .arena(id)
      .then(setData)
      .catch((e: Error) => setErr(e.message));
  }, [id]);

  const update = (result: ArenaResult) => {
    setData((d) => (d ? { ...d, result } : d));
    onChange();
  };
  const act = async (fn: () => Promise<ArenaResult>) => {
    setBusy(true);
    setErr(null);
    try {
      update(await fn());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (err && !data) return <p className="banner">{err}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const { spec, result } = data;
  const rank = new Map(result?.ranking.map((v, i) => [v, i + 1]));
  const variants = result
    ? [...result.variants].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
    : [];

  return (
    <section>
      <h1>Arena · {spec.id}</h1>
      <p className="meta">
        DNA <a href={`#/refs/${encodeURIComponent(spec.dnaId)}`}>{spec.dnaId}</a> · content “
        {spec.content.headline}” · {spec.variants.length} compositions · PC {spec.viewports.pc.width}px / SP{' '}
        {spec.viewports.sp.width}px
        {result && ` · run ${result.createdAt.slice(0, 16).replace('T', ' ')}`}
      </p>
      <div className="arena-bar">
        <div className="tabs" role="tablist" aria-label="Preview viewport">
          {(['pc', 'sp'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}>
              {k === 'pc' ? `PC ${spec.viewports.pc.width}` : `SP ${spec.viewports.sp.width}`}
            </button>
          ))}
        </div>
        <button type="button" disabled={busy} onClick={() => act(() => api.rerunArena(spec.id))}>
          {busy ? 'Running…' : 'Re-run critique'}
        </button>
      </div>
      {err && <p className="banner">{err}</p>}
      {!result && <p className="muted">Not run yet.</p>}
      <div
        className="arena"
        style={{ gridTemplateColumns: `repeat(${Math.max(variants.length, 1)}, minmax(0, 1fr))` }}
      >
        {variants.map((v) => (
          <VariantCard
            key={v.id}
            v={v}
            rank={rank.get(v.id) ?? 0}
            view={view}
            selected={result?.selected === v.id}
            busy={busy}
            onSelect={(sel) => act(() => api.selectVariant(spec.id, sel ? v.id : null))}
          />
        ))}
      </div>
    </section>
  );
}

function VariantCard(props: {
  v: ArenaVariantResult;
  rank: number;
  view: View;
  selected: boolean;
  busy: boolean;
  onSelect: (selected: boolean) => void;
}) {
  const { v, view, selected } = props;
  const [all, setAll] = useState(false);
  const r = v[view];
  const shown = all ? r.violations : r.violations.slice(0, 6);
  return (
    <article className={`variant${selected ? ' selected' : ''}`} aria-label={v.label}>
      <header className="variant-head">
        <span className="rank">#{props.rank}</span>
        <h2>{v.label}</h2>
        {selected && <span className="adopted">Adopted</span>}
      </header>
      <p className="scores">
        <strong className="big">{v.score}</strong>
        <span className={`score-chip ${v.pc.verdict}`}>
          PC {v.pc.score} · {v.pc.counts.error}E {v.pc.counts.warn}W
        </span>
        <span className={`score-chip ${v.sp.verdict}`}>
          SP {v.sp.score} · {v.sp.counts.error}E {v.sp.counts.warn}W
        </span>
      </p>
      <div className={`preview ${view}`}>
        {r.thumb ? (
          <a href={fileUrl(r.thumb)}>
            <img src={fileUrl(r.thumb)} alt={`${v.label} ${view.toUpperCase()} preview`} loading="lazy" />
          </a>
        ) : (
          <p className="muted">no screenshot</p>
        )}
      </div>
      <h3 className="vio-title">
        Violations ({r.violationsTotal}) · {view.toUpperCase()}
      </h3>
      <ul className="vio">
        {shown.map((x) => (
          <li key={x.id}>
            <span className={`sev ${x.severity}`}>{x.severity}</span> <code>{x.check}</code>
            <div className="muted">{x.fix}</div>
          </li>
        ))}
        {r.violations.length === 0 && <li className="muted">none</li>}
      </ul>
      {r.violations.length > 6 && (
        <button type="button" className="link" onClick={() => setAll(!all)}>
          {all ? 'fewer' : `show ${r.violations.length - 6} more`}
        </button>
      )}
      <footer className="variant-foot">
        <button type="button" disabled={props.busy} onClick={() => props.onSelect(!selected)}>
          {selected ? 'Unadopt' : 'Adopt this'}
        </button>
        {v.htmlPath && <a href={fileUrl(v.htmlPath)}>Open HTML</a>}
        <a href={fileUrl(r.reportMd)}>report.md</a>
      </footer>
    </article>
  );
}
