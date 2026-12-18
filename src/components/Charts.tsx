import { useState, type MouseEvent } from 'react';
import type { AgcSample, FeatureAttribution, PmuStressResult } from '../shared/types';

export type SignalKey = 'deltaFreqHz' | 'aceMw' | 'tieLineMw' | 'physicsResidual';

interface DualChannelChartProps {
  baseline: AgcSample[];
  perturbed: AgcSample[];
  signal: SignalKey;
  windowStartIndex: number;
  windowEndIndex: number;
  threshold?: number;
  height?: number;
}

const SIGNAL_CONFIG: Record<
  SignalKey,
  { label: string; unit: string; digits: number; pertColor: string }
> = {
  deltaFreqHz: { label: 'Frequency Deviation (Δf vs 50 Hz)', unit: 'Hz', digits: 4, pertColor: '#0E7490' },
  aceMw: { label: 'Area Control Error (ACE)', unit: 'MW', digits: 2, pertColor: '#B45309' },
  tieLineMw: { label: 'Tie-Line Power Flow (ΔP)', unit: 'MW', digits: 2, pertColor: '#0E7490' },
  physicsResidual: { label: 'Physics Residual', unit: 'norm', digits: 3, pertColor: '#BE123C' },
};

export function DualChannelChart({
  baseline,
  perturbed,
  signal,
  windowStartIndex,
  windowEndIndex,
  threshold,
  height = 290,
}: DualChannelChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const cfg = SIGNAL_CONFIG[signal];

  const width = 820;
  const pad = { top: 20, right: 20, bottom: 32, left: 60 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const n = Math.max(2, baseline.length);
  const values: number[] = [];
  for (let i = 0; i < baseline.length; i++) {
    values.push(baseline[i][signal], perturbed[i]?.[signal] ?? baseline[i][signal]);
  }
  if (typeof threshold === 'number' && signal === 'physicsResidual') {
    values.push(threshold);
  }

  let minY = Math.min(...values);
  let maxY = Math.max(...values);
  if (signal === 'physicsResidual') {
    minY = 0;
    maxY = Math.max(maxY * 1.12, (threshold ?? 0.85) * 1.25, 0.5);
  } else {
    const span = Math.max(1e-4, maxY - minY);
    minY -= span * 0.14;
    maxY += span * 0.14;
  }

  const xOf = (idx: number) => pad.left + (idx / (n - 1)) * plotW;
  const yOf = (val: number) => pad.top + plotH - ((val - minY) / Math.max(1e-6, maxY - minY)) * plotH;

  const makePath = (series: AgcSample[]) =>
    series
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(2)} ${yOf(pt[signal]).toFixed(2)}`)
      .join(' ');

  const yTicks = Array.from({ length: 5 }, (_, i) => minY + ((maxY - minY) * i) / 4);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => Math.round(frac * (n - 1)));

  const handleMove = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const clamped = Math.max(pad.left, Math.min(pad.left + plotW, relX));
    const idx = Math.round(((clamped - pad.left) / plotW) * (n - 1));
    setHoverIdx(Math.max(0, Math.min(n - 1, idx)));
  };

  const winX1 = xOf(windowStartIndex);
  const winX2 = xOf(windowEndIndex);

  const activeBase = hoverIdx !== null ? baseline[hoverIdx] : null;
  const activePert = hoverIdx !== null ? perturbed[hoverIdx] : null;

  return (
    <div className="relative w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-xs text-slate-600">
        <span className="font-medium text-slate-800">{cfg.label}</span>
        <div className="flex items-center gap-4 font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-blue-700 inline-block" aria-hidden="true" />
            <span>Baseline</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-4 h-0.5 inline-block border-t-2 border-dashed"
              style={{ borderColor: cfg.pertColor }}
              aria-hidden="true"
            />
            <span>Perturbed</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-2.5 bg-amber-100 border border-amber-300 inline-block" aria-hidden="true" />
            <span>Stress Window</span>
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto cursor-crosshair select-none bg-white border border-slate-200 rounded-sm"
        onMouseMove={handleMove}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={`${cfg.label} comparison chart`}
      >
        {/* Shaded stress test window */}
        <rect
          x={winX1}
          y={pad.top}
          width={Math.max(4, winX2 - winX1)}
          height={plotH}
          fill="#FEF3C7"
          fillOpacity="0.65"
        />
        <line x1={winX1} x2={winX1} y1={pad.top} y2={pad.top + plotH} stroke="#F59E0B" strokeDasharray="3 3" strokeWidth="1" />
        <line x1={winX2} x2={winX2} y1={pad.top} y2={pad.top + plotH} stroke="#F59E0B" strokeDasharray="3 3" strokeWidth="1" />

        {/* Horizontal coordinate grid lines */}
        {yTicks.map((tick, idx) => {
          const y = yOf(tick);
          return (
            <g key={idx}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text
                x={pad.left - 8}
                y={y + 4}
                textAnchor="end"
                className="fill-slate-500 font-mono text-[10px] tabular-nums"
              >
                {tick.toFixed(cfg.digits === 4 ? 3 : cfg.digits === 3 ? 2 : 1)}
              </text>
            </g>
          );
        })}

        {/* Zero reference line for bipolar channels */}
        {minY < 0 && maxY > 0 && (
          <line
            x1={pad.left}
            x2={pad.left + plotW}
            y1={yOf(0)}
            y2={yOf(0)}
            stroke="#94A3B8"
            strokeWidth="1"
          />
        )}

        {/* Threshold line for physics residual */}
        {typeof threshold === 'number' && signal === 'physicsResidual' && (
          <g>
            <line
              x1={pad.left}
              x2={pad.left + plotW}
              y1={yOf(threshold)}
              y2={yOf(threshold)}
              stroke="#BE123C"
              strokeWidth="1.25"
              strokeDasharray="6 4"
            />
            <text
              x={pad.left + plotW - 4}
              y={yOf(threshold) - 5}
              textAnchor="end"
              className="fill-rose-700 font-mono text-[10px]"
            >
              Limit {threshold.toFixed(2)}
            </text>
          </g>
        )}

        {/* X axis ticks */}
        {xTicks.map((idx) => (
          <text
            key={idx}
            x={xOf(idx)}
            y={height - 10}
            textAnchor="middle"
            className="fill-slate-500 font-mono text-[10px] tabular-nums"
          >
            {(baseline[idx]?.timeSec ?? idx).toFixed(0)}s
          </text>
        ))}

        {/* Baseline path (solid cobalt) */}
        <path
          d={makePath(baseline)}
          fill="none"
          stroke="#1D4ED8"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />

        {/* Perturbed path (dashed accent) */}
        <path
          d={makePath(perturbed)}
          fill="none"
          stroke={cfg.pertColor}
          strokeWidth="1.9"
          strokeDasharray="5 3"
          strokeLinejoin="round"
        />

        {/* Crosshair hover indicator */}
        {hoverIdx !== null && activeBase && activePert && (
          <g>
            <line
              x1={xOf(hoverIdx)}
              x2={xOf(hoverIdx)}
              y1={pad.top}
              y2={pad.top + plotH}
              stroke="#334155"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle cx={xOf(hoverIdx)} cy={yOf(activeBase[signal])} r="3.5" fill="#1D4ED8" stroke="#FFFFFF" strokeWidth="1.2" />
            <circle cx={xOf(hoverIdx)} cy={yOf(activePert[signal])} r="3.5" fill={cfg.pertColor} stroke="#FFFFFF" strokeWidth="1.2" />
          </g>
        )}
      </svg>

      {hoverIdx !== null && activeBase && activePert && (
        <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-sm">
          <span className="text-slate-500">t = {activeBase.timeSec.toFixed(1)}s</span>
          <span>
            Baseline: <strong className="text-blue-700">{activeBase[signal].toFixed(cfg.digits)} {cfg.unit}</strong>
          </span>
          <span>
            Perturbed: <strong style={{ color: cfg.pertColor }}>{activePert[signal].toFixed(cfg.digits)} {cfg.unit}</strong>
          </span>
          <span>
            Delta: <strong>{(activePert[signal] - activeBase[signal] >= 0 ? '+' : '')}{(activePert[signal] - activeBase[signal]).toFixed(cfg.digits)} {cfg.unit}</strong>
          </span>
        </div>
      )}
    </div>
  );
}

interface AttributionBarChartProps {
  attributions: FeatureAttribution[];
}

export function AttributionBarChart({ attributions }: AttributionBarChartProps) {
  const maxAbs = Math.max(
    0.25,
    ...attributions.flatMap((a) => [Math.abs(a.baselineContribution), Math.abs(a.perturbedContribution)])
  );

  const sorted = [...attributions].sort((a, b) => a.perturbedRank - b.perturbedRank);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs text-slate-500 font-mono pb-1 border-b border-slate-200">
        <span>Feature Attribution (log-odds contribution)</span>
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-blue-700 inline-block" aria-hidden="true" />
            <span>Baseline</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-cyan-700 inline-block" aria-hidden="true" />
            <span>Perturbed</span>
          </span>
        </div>
      </div>

      {sorted.map((item) => {
        const basePct = (Math.abs(item.baselineContribution) / maxAbs) * 50;
        const pertPct = (Math.abs(item.perturbedContribution) / maxAbs) * 50;
        const baseLeft = item.baselineContribution >= 0 ? 50 : 50 - basePct;
        const pertLeft = item.perturbedContribution >= 0 ? 50 : 50 - pertPct;
        const rankDelta = item.baselineRank - item.perturbedRank;

        return (
          <div key={item.key} className="grid grid-cols-[128px_1fr_92px] items-center gap-3 text-xs">
            <div className="truncate font-medium text-slate-700" title={item.label}>
              {item.label}
            </div>
            <div className="relative h-6 bg-slate-50 border border-slate-200/80 rounded-sm">
              {/* Zero center line */}
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-400" aria-hidden="true" />
              <div
                className="absolute top-1 h-1.5 bg-blue-700"
                style={{ left: `${baseLeft}%`, width: `${Math.max(1, basePct)}%` }}
                title={`Baseline: ${item.baselineContribution.toFixed(3)}`}
              />
              <div
                className="absolute bottom-1 h-1.5 bg-cyan-700"
                style={{ left: `${pertLeft}%`, width: `${Math.max(1, pertPct)}%` }}
                title={`Perturbed: ${item.perturbedContribution.toFixed(3)}`}
              />
            </div>
            <div className="text-right font-mono tabular-nums text-[11px] text-slate-600 whitespace-nowrap">
              {item.perturbedContribution >= 0 ? '+' : ''}{item.perturbedContribution.toFixed(2)}
              {rankDelta !== 0 && (
                <span className={`ml-1.5 ${rankDelta > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
                  {rankDelta > 0 ? `↑${rankDelta}` : `↓${Math.abs(rankDelta)}`}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

interface RobustnessRadarChartProps {
  attributions: FeatureAttribution[];
}

const RADAR_SHORT_LABELS: Record<FeatureAttribution['key'], string> = {
  meanAbsAce: '|ACE|',
  maxAbsDeltaFreq: 'Peak |Δf|',
  aceSlopeRms: 'ACE Slope',
  swingResidualMean: 'Mean Res',
  swingResidualMax: 'Peak Res',
  rocofPeak: 'RoCoF',
  freqTieCorrGap: 'Δf–Tie Gap',
  agcLagError: 'AGC Lag',
};

export function RobustnessRadarChart({ attributions }: RobustnessRadarChartProps) {
  const width = 420;
  const height = 320;
  const cx = width / 2;
  const cy = height / 2;
  const radius = 104;
  const count = attributions.length;
  const maxShare = Math.max(
    25,
    ...attributions.flatMap((a) => [a.baselineSharePct, a.perturbedSharePct])
  );

  const pointAt = (idx: number, ratio: number) => {
    const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * radius * ratio,
      y: cy + Math.sin(angle) * radius * ratio,
    };
  };

  const polygonStr = (vals: number[]) =>
    vals
      .map((v, i) => {
        const pt = pointAt(i, Math.min(1, v / maxShare));
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');

  const rings = [0.25, 0.5, 0.75, 1.0];

  return (
    <div className="flex flex-col items-center">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full max-w-[420px] h-auto" role="img" aria-label="Attribution share radar chart">
        {rings.map((r) => (
          <polygon
            key={r}
            points={Array.from({ length: count }, (_, i) => {
              const p = pointAt(i, r);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            }).join(' ')}
            fill="none"
            stroke="#CBD5E1"
            strokeWidth="1"
          />
        ))}

        {attributions.map((attr, i) => {
          const edge = pointAt(i, 1);
          const lbl = pointAt(i, 1.3);
          return (
            <g key={attr.key}>
              <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke="#CBD5E1" strokeWidth="1" />
              <text
                x={lbl.x}
                y={lbl.y}
                textAnchor="middle"
                dominantBaseline="middle"
                className="fill-slate-600 font-mono text-[10px]"
              >
                {RADAR_SHORT_LABELS[attr.key] ?? attr.label}
              </text>
            </g>
          );
        })}

        <polygon
          points={polygonStr(attributions.map((a) => a.baselineSharePct))}
          fill="#1D4ED8"
          fillOpacity="0.16"
          stroke="#1D4ED8"
          strokeWidth="2"
        />
        <polygon
          points={polygonStr(attributions.map((a) => a.perturbedSharePct))}
          fill="#0E7490"
          fillOpacity="0.18"
          stroke="#0E7490"
          strokeWidth="2"
          strokeDasharray="4 3"
        />
      </svg>
      <div className="flex items-center gap-5 text-xs font-mono text-slate-600 mt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-blue-700 inline-block" aria-hidden="true" />
          <span>Baseline Share (%)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-t-2 border-dashed border-cyan-700 inline-block" aria-hidden="true" />
          <span>Perturbed Share (%)</span>
        </span>
        <span className="text-slate-400">Max {Math.ceil(maxShare)}%</span>
      </div>
    </div>
  );
}

interface PmuRelayChartProps {
  result: PmuStressResult;
}

const RELAY_COLORS: Record<'R1' | 'R2' | 'R3' | 'R4', string> = {
  R1: '#1D4ED8',
  R2: '#0E7490',
  R3: '#047857',
  R4: '#B45309',
};

export function PmuRelayChart({ result }: PmuRelayChartProps) {
  const width = 760;
  const height = 230;
  const pad = { top: 18, right: 20, bottom: 28, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const series = result.timeSeries;
  const allVals = series.flatMap((pt) => [
    pt.r1,
    pt.r2,
    pt.r3,
    pt.r4,
    pt.r1Perturbed,
    pt.r2Perturbed,
    pt.r3Perturbed,
    pt.r4Perturbed,
  ]);
  const minY = Math.min(...allVals) - 0.3;
  const maxY = Math.max(...allVals) + 0.3;
  const n = Math.max(2, series.length);

  const xOf = (i: number) => pad.left + (i / (n - 1)) * plotW;
  const yOf = (v: number) => pad.top + plotH - ((v - minY) / Math.max(1e-4, maxY - minY)) * plotH;

  const pathFor = (getter: (pt: PmuStressResult['timeSeries'][number]) => number) =>
    series
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(getter(pt)).toFixed(1)}`)
      .join(' ');

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto bg-white border border-slate-200 rounded-sm" role="img" aria-label="PMU R1 through R4 relay comparison chart">
        {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
          const val = minY + (maxY - minY) * t;
          const y = yOf(val);
          return (
            <g key={i}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text x={pad.left - 8} y={y + 3} textAnchor="end" className="fill-slate-500 font-mono text-[10px] tabular-nums">
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}

        <path d={pathFor((p) => p.r1Perturbed)} fill="none" stroke={RELAY_COLORS.R1} strokeWidth={result.targetRelay === 'R1' || result.targetRelay === 'all' ? 2.1 : 1.2} strokeOpacity={result.targetRelay === 'R1' || result.targetRelay === 'all' ? 1 : 0.45} />
        <path d={pathFor((p) => p.r2Perturbed)} fill="none" stroke={RELAY_COLORS.R2} strokeWidth={result.targetRelay === 'R2' || result.targetRelay === 'all' ? 2.1 : 1.2} strokeOpacity={result.targetRelay === 'R2' || result.targetRelay === 'all' ? 1 : 0.45} />
        <path d={pathFor((p) => p.r3Perturbed)} fill="none" stroke={RELAY_COLORS.R3} strokeWidth={result.targetRelay === 'R3' || result.targetRelay === 'all' ? 2.1 : 1.2} strokeOpacity={result.targetRelay === 'R3' || result.targetRelay === 'all' ? 1 : 0.45} />
        <path d={pathFor((p) => p.r4Perturbed)} fill="none" stroke={RELAY_COLORS.R4} strokeWidth={result.targetRelay === 'R4' || result.targetRelay === 'all' ? 2.1 : 1.2} strokeOpacity={result.targetRelay === 'R4' || result.targetRelay === 'all' ? 1 : 0.45} />

        {/* Overlay baseline dashed curve for targeted single relay */}
        {result.targetRelay !== 'all' && (
          <path
            d={pathFor((p) =>
              result.targetRelay === 'R1'
                ? p.r1
                : result.targetRelay === 'R2'
                  ? p.r2
                  : result.targetRelay === 'R3'
                    ? p.r3
                    : p.r4
            )}
            fill="none"
            stroke="#0F172A"
            strokeWidth="1.4"
            strokeDasharray="4 3"
          />
        )}
      </svg>

      <div className="flex flex-wrap items-center gap-4 mt-2 text-xs font-mono text-slate-600">
        {(['R1', 'R2', 'R3', 'R4'] as const).map((rid) => (
          <span key={rid} className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 inline-block" style={{ backgroundColor: RELAY_COLORS[rid] }} aria-hidden="true" />
            <span>{rid}{result.targetRelay === rid || result.targetRelay === 'all' ? ' (perturbed)' : ''}</span>
          </span>
        ))}
        {result.targetRelay !== 'all' && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-slate-900 inline-block" aria-hidden="true" />
            <span>{result.targetRelay} baseline</span>
          </span>
        )}
      </div>
    </div>
  );
}
