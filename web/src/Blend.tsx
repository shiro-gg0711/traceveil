// Blend: pick 2-3 references and one source per axis; preview the blended palette, type scale,
// contrast audit and tokens.css (dry run), then save as a new reference.
import { useEffect, useState } from 'react';
import type { BlendAxis } from '../../src/blend/schema';
import { api, type BlendPreview, type RefSummary } from './api';

const AXES: { key: BlendAxis; label: string; hint: string }[] = [
  { key: 'palette', label: 'Palette', hint: 'color roles, accents' },
  { key: 'typography', label: 'Typography', hint: 'fonts, jump ratio, measure' },
  { key: 'spacing', label: 'Spacing', hint: 'section / card spacing, rhythm' },
  { key: 'surface', label: 'Surface', hint: 'radii, 1px rules, shadows, layout' },
];

export function BlendView({ refs, onSaved }: { refs: RefSummary[]; onSaved: () => void }) {
  const [sources, setSources] = useState<string[]>([]);
  const [axes, setAxes] = useState<Record<BlendAxis, string>>({
    palette: '',
    typography: '',
    spacing: '',
    surface: '',
  });
  const [accent, setAccent] = useState('');
  const [strict, setStrict] = useState(false);
  const [name, setName] = useState('blend');
  const [preview, setPreview] = useState<BlendPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Default: the first two references; axes alternate between them.
  useEffect(() => {
    if (sources.length || refs.length < 2) return;
    const [a, b] = refs.map((r) => r.name) as [string, string];
    setSources([a, b]);
    setAxes({ palette: a, typography: b, spacing: b, surface: a });
  }, [refs, sources.length]);

  const valid = sources.length >= 2 && Object.values(axes).every((v) => sources.includes(v));
  const request = (dryRun: boolean) => ({
    name,
    sources,
    axes,
    accent: accent && sources.includes(accent) ? accent : undefined,
    contrast: strict ? ('strict' as const) : ('fix' as const),
    dryRun,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: preview whenever the selection changes
  useEffect(() => {
    if (!valid) {
      setPreview(null);
      return;
    }
    let live = true;
    setErr(null);
    api
      .blend(request(true))
      .then((p) => live && setPreview(p))
      .catch((e: Error) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [
    valid,
    sources.join(),
    axes.palette,
    axes.typography,
    axes.spacing,
    axes.surface,
    accent,
    strict,
    name,
  ]);

  const toggle = (ref: string) => {
    const next = sources.includes(ref) ? sources.filter((s) => s !== ref) : [...sources, ref].slice(0, 3);
    setSources(next);
    const fallback = next[0] ?? '';
    setAxes((a) => {
      const out = { ...a };
      for (const k of AXES) if (!next.includes(out[k.key])) out[k.key] = fallback;
      return out;
    });
    if (!next.includes(accent)) setAccent('');
  };

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.blend(request(false));
      setPreview(r);
      if (r.written) {
        onSaved();
        window.location.hash = `#/refs/${encodeURIComponent(r.dnaId)}`;
      } else setMsg('Contrast pairs fail in strict mode: nothing saved.');
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (refs.length < 2) return <p className="muted">Blend needs at least two extracted references.</p>;
  const c = preview?.recipe.contrast;
  const t = preview?.dna.typography;
  const changed = new Map(c?.adjustments.map((a) => [a.to, a]) ?? []);

  return (
    <section>
      <h1>Blend</h1>
      <p className="lede">
        Take each axis from one reference. Text and accent colors are checked against WCAG AA and nudged in
        OKLCH lightness when a pair breaks (strict: refuse instead). CLI: <code>npm run dna -- blend</code>.
      </p>

      <div className="blend-form panel">
        <fieldset className="blend-sources">
          <legend>Sources (2-3)</legend>
          {refs.map((r) => (
            <label key={r.name} className="check">
              <input type="checkbox" checked={sources.includes(r.name)} onChange={() => toggle(r.name)} />
              {r.name}
            </label>
          ))}
        </fieldset>
        <div className="blend-axes">
          {AXES.map((a) => (
            <label key={a.key}>
              {a.label} <span className="muted">{a.hint}</span>
              <select
                aria-label={a.label}
                value={axes[a.key]}
                onChange={(e) => setAxes({ ...axes, [a.key]: e.target.value })}
              >
                {sources.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          ))}
          <label>
            Accent <span className="muted">optional override</span>
            <select aria-label="Accent" value={accent} onChange={(e) => setAccent(e.target.value)}>
              <option value="">same as palette</option>
              {sources.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="blend-save">
          <label>
            Name
            <input
              aria-label="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            strict contrast
          </label>
          <button type="button" disabled={!valid || busy || !preview?.ok} onClick={save}>
            {busy ? 'Saving…' : 'Save blend'}
          </button>
        </div>
      </div>
      {err && <p className="banner">{err}</p>}
      {msg && <p className="banner">{msg}</p>}

      {preview && c && t && (
        <>
          <h2>Palette</h2>
          <ul className="swatches">
            {preview.dna.color.palette.map((p) => {
              const adj = changed.get(p.hex);
              return (
                <li key={`${p.role}-${p.hex}`}>
                  <span className="chip" style={{ background: p.hex }} />
                  <code>{p.hex}</code>
                  <span className="muted">
                    {p.role}
                    {adj && ` · fixed from ${adj.from}`}
                  </span>
                </li>
              );
            })}
          </ul>

          <h2>
            Contrast{' '}
            <span className={`verdict ${preview.ok ? 'pass' : 'fail'}`}>
              {c.pairs.filter((p) => p.ok).length}/{c.pairs.length} pass · {c.adjustments.length} fixed
            </span>
          </h2>
          <table className="table" data-testid="contrast-table">
            <thead>
              <tr>
                <th>Pair</th>
                <th>Sample</th>
                <th>Ratio</th>
                <th>Min</th>
              </tr>
            </thead>
            <tbody>
              {c.pairs.map((p) => (
                <tr key={p.id}>
                  <td>
                    <code>{p.id}</code>
                  </td>
                  <td>
                    <span className="pair-sample" style={{ color: p.fgHex, background: p.bgHex }}>
                      Aa {p.fgHex} / {p.bgHex}
                    </span>
                  </td>
                  <td className={p.ok ? 'verdict pass' : 'verdict fail'}>{p.ratio}:1</td>
                  <td>{p.min}:1</td>
                </tr>
              ))}
            </tbody>
          </table>
          {c.warnings.length > 0 && (
            <ul className="list">
              {c.warnings.map((w) => (
                <li key={w} className="sev warn">
                  {w}
                </li>
              ))}
            </ul>
          )}

          <h2>Type scale</h2>
          <p className="meta">
            {t.families.map((f) => f.family).join(', ')} · body {t.bodySize}px · h1 {t.h1Size}px · jump ratio{' '}
            <strong>{t.jumpRatio}</strong> · measure {preview.dna.layout.measureChars}{' '}
            {preview.dna.layout.measureScript}
          </p>
          <table className="table">
            <tbody>
              {[...t.scale].reverse().map((s) => (
                <tr key={s}>
                  <td className="num">{s}px</td>
                  <td
                    className="sample"
                    style={{
                      fontSize: Math.min(s, 64),
                      fontFamily: t.families[0]?.family,
                      color: textColor(preview),
                    }}
                  >
                    Ag 文字
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2>tokens.css</h2>
          <pre className="code" data-testid="tokens-preview">
            {preview.tokensCss}
          </pre>
        </>
      )}
    </section>
  );
}

const textColor = (p: BlendPreview) =>
  p.dna.color.palette.find((c) => c.role === 'text-primary')?.hex ?? 'inherit';
