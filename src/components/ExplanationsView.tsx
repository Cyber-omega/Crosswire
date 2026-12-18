import type { StressTestResult } from '../shared/types';
import { PATTERN_LABELS } from '../shared/physics';
import { AttributionBarChart, RobustnessRadarChart } from './Charts';
import { StatusText } from './StatusText';

interface ExplanationsViewProps {
  result: StressTestResult | null;
  onJumpToTelemetry: () => void;
}

export function ExplanationsView({ result, onJumpToTelemetry }: ExplanationsViewProps) {
  if (!result) {
    return (
      <div className="bg-white border border-slate-200 p-8 text-center">
        <p className="text-sm text-slate-600">No stress test result available yet.</p>
        <button
          type="button"
          onClick={onJumpToTelemetry}
          className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-sm"
        >
          Open Telemetry Console
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
            Explanation Robustness
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Additive feature attribution stability comparing clean AGC telemetry against{' '}
            {PATTERN_LABELS[result.params.pattern]} (±{result.params.freqAmplitudeHz.toFixed(3)} Hz / ±{result.params.tieAmplitudeMw.toFixed(1)} MW).
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono text-slate-600">
          <span>{result.datasetLabel}</span>
          <span aria-hidden="true">·</span>
          <StatusText status={result.drift.status} />
        </div>
      </div>

      {/* Drift Metrics Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 bg-white border border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Spearman Rank Correlation</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {result.drift.spearmanRho.toFixed(3)}
            </span>
            <span className="font-mono text-xs text-slate-400">ρ ∈ [-1, 1]</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">1.000 indicates identical ranking</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Top-3 Feature Overlap</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {result.drift.top3Overlap}
            </span>
            <span className="font-mono text-xs text-slate-400">%</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">Shared top three drivers</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">L1 Attribution Shift</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {result.drift.l1Shift.toFixed(3)}
            </span>
            <span className="font-mono text-xs text-slate-400">norm</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">0.000 indicates zero mass shift</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] font-medium text-slate-500">Cosine Similarity</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
              {result.drift.cosineSimilarity.toFixed(3)}
            </span>
            <span className="font-mono text-xs text-slate-400">cos θ</span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Negative when log-odds flip sign · rank Δ {result.drift.meanAbsRankChange.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Main Visual Comparison */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.75fr] gap-6 items-stretch">
        <section className="bg-white border border-slate-200 p-5">
          <h2 className="font-display text-base font-semibold text-slate-900 mb-4">
            Baseline vs. Perturbed Contributions
          </h2>
          <AttributionBarChart attributions={result.attributions} />
        </section>

        <section className="bg-white border border-slate-200 p-5 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 mb-1">
              Normalized Share Profile
            </h2>
            <p className="text-xs text-slate-500 mb-3">
              Percentage of total attribution magnitude assigned to each engineered AGC feature.
            </p>
          </div>
          <RobustnessRadarChart attributions={result.attributions} />
        </section>
      </div>

      {/* Complete Feature Attribution Table */}
      <section className="bg-white border border-slate-200 p-5">
        <h2 className="font-display text-base font-semibold text-slate-900 mb-3">
          Feature Rank-Stability Breakdown
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-4 font-medium">Feature</th>
                <th className="py-2.5 px-3 text-right font-medium">Base Value</th>
                <th className="py-2.5 px-3 text-right font-medium">Perturbed Value</th>
                <th className="py-2.5 px-3 text-right font-medium">Base Contrib</th>
                <th className="py-2.5 px-3 text-right font-medium">Perturbed Contrib</th>
                <th className="py-2.5 px-3 text-right font-medium">Base Share</th>
                <th className="py-2.5 px-3 text-right font-medium">Perturbed Share</th>
                <th className="py-2.5 pl-3 text-right font-medium">Rank (B → P)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {[...result.attributions]
                .sort((a, b) => a.perturbedRank - b.perturbedRank)
                .map((attr) => (
                  <tr key={attr.key} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-4 font-sans text-slate-900 font-medium">
                      {attr.label}{' '}
                      <span className="font-mono font-normal text-[11px] text-slate-400">({attr.unit})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-600">{attr.baselineValue.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right text-slate-900">{attr.perturbedValue.toFixed(3)}</td>
                    <td className="py-2.5 px-3 text-right text-slate-600">
                      {attr.baselineContribution >= 0 ? '+' : ''}{attr.baselineContribution.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-900">
                      {attr.perturbedContribution >= 0 ? '+' : ''}{attr.perturbedContribution.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-slate-600">{attr.baselineSharePct.toFixed(1)}%</td>
                    <td className="py-2.5 px-3 text-right text-slate-900">{attr.perturbedSharePct.toFixed(1)}%</td>
                    <td className="py-2.5 pl-3 text-right text-slate-700">
                      #{attr.baselineRank} → #{attr.perturbedRank}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
