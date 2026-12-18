import { useState } from 'react';
import { Play, RefreshCw, Download } from 'lucide-react';
import type { BenchmarkBatchResult, DetectorModel, PerturbationPattern } from '../shared/types';
import { PATTERN_LABELS } from '../shared/physics';
import { StatusText } from './StatusText';

interface BenchmarksViewProps {
  model: DetectorModel | null;
  batch: BenchmarkBatchResult | null;
  activeDatasetLabel: string;
  isTraining: boolean;
  isBenchmarking: boolean;
  onTrainModel: () => void;
  onRunBatch: () => void;
  onApplyPreset: (pattern: PerturbationPattern, freqAmp: number, tieAmp: number) => void;
}

type HeatmapMetric = 'score' | 'residual' | 'spearman';

function heatmapCellColor(metric: HeatmapMetric, value: number): string {
  if (metric === 'spearman') {
    // Lower rho = stronger attribution drift (amber/crimson)
    if (value < 0.55) return 'bg-rose-100 text-rose-900 border-rose-200';
    if (value < 0.8) return 'bg-amber-100 text-amber-900 border-amber-200';
    return 'bg-emerald-50 text-emerald-900 border-emerald-200';
  }
  if (metric === 'residual') {
    if (value > 1.2) return 'bg-rose-100 text-rose-900 border-rose-200';
    if (value > 0.72) return 'bg-amber-100 text-amber-900 border-amber-200';
    return 'bg-cyan-50 text-cyan-900 border-cyan-200';
  }
  if (value >= 0.92) return 'bg-blue-700 text-white border-blue-800';
  if (value >= 0.52) return 'bg-blue-100 text-blue-950 border-blue-200';
  return 'bg-slate-50 text-slate-800 border-slate-200';
}

export function BenchmarksView({
  model,
  batch,
  activeDatasetLabel,
  isTraining,
  isBenchmarking,
  onTrainModel,
  onRunBatch,
  onApplyPreset,
}: BenchmarksViewProps) {
  const [metric, setMetric] = useState<HeatmapMetric>('score');

  const exportCsv = () => {
    if (!batch) return;
    const header = [
      'pattern',
      'magnitude_level',
      'freq_amp_hz',
      'tie_amp_mw',
      'detector_score',
      'flagged',
      'max_residual',
      'physics_status',
      'spearman_rho',
      'l1_shift',
      'top3_overlap_pct',
      'drift_status',
    ].join(',');
    const rows = batch.cells.map((c) =>
      [
        c.pattern,
        c.magnitudeLevel,
        c.freqAmplitudeHz,
        c.tieAmplitudeMw,
        c.perturbedScore,
        c.detectionFlag,
        c.maxResidual,
        c.physicsStatus,
        c.spearmanRho,
        c.l1Shift,
        c.top3Overlap,
        c.driftStatus,
      ].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crosswire-benchmark-${batch.runId}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const patterns: PerturbationPattern[] = [
    'step_offset',
    'ramp_drift',
    'periodic_bias',
    'noise_burst',
  ];
  const levels: Array<'low' | 'medium' | 'high'> = ['low', 'medium', 'high'];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
            Model Calibration &amp; Batch Benchmarks
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Train the L2-regularized AGC detector and sweep all four bounded perturbation patterns across three amplitudes on {activeDatasetLabel}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTrainModel}
            disabled={isTraining}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-sm disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTraining ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isTraining ? 'Training…' : 'Train Baseline'}</span>
          </button>
          <button
            type="button"
            onClick={onRunBatch}
            disabled={isBenchmarking}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-sm whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isBenchmarking ? 'Running Batch…' : 'Run Benchmark Batch'}</span>
          </button>
        </div>
      </div>

      {/* Baseline Model Metrics */}
      {model && (
        <section className="bg-white border border-slate-200 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-4 border-b border-slate-200">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Active Detector Calibration
            </h2>
            <span className="text-xs font-mono text-slate-500">
              Trained on {model.metrics.trainingSamples} windows · {new Date(model.trainedAt).toLocaleTimeString()}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {[
              { label: 'Accuracy', value: `${model.metrics.accuracy.toFixed(1)}%` },
              { label: 'Precision', value: `${model.metrics.precision.toFixed(1)}%` },
              { label: 'Recall', value: `${model.metrics.recall.toFixed(1)}%` },
              { label: 'F1 Score', value: `${model.metrics.f1.toFixed(1)}%` },
              { label: 'ROC AUC', value: model.metrics.rocAuc.toFixed(3) },
              { label: 'Residual Limit', value: `${model.residualThreshold.toFixed(3)}` },
            ].map((item) => (
              <div key={item.label} className="border-t border-slate-100 pt-2.5">
                <div className="text-[11px] text-slate-500">{item.label}</div>
                <div className="font-mono tabular-nums text-lg font-semibold text-slate-900 mt-0.5">
                  {item.value}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Batch Matrix Heatmap */}
      <section className="bg-white border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Pattern × Amplitude Robustness Matrix
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Select any cell to load that exact bounded test into the Telemetry console.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-sm">
            {([
              { id: 'score', label: 'Detector Score' },
              { id: 'residual', label: 'Max Residual' },
              { id: 'spearman', label: 'Spearman ρ' },
            ] as Array<{ id: HeatmapMetric; label: string }>).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMetric(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors ${
                  metric === opt.id
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {batch ? (
          <>
            <div className="overflow-x-auto">
              <div className="min-w-[540px] grid grid-cols-[150px_repeat(3,1fr)] gap-2">
                <div />
                {levels.map((lvl) => (
                  <div key={lvl} className="text-center font-mono text-xs text-slate-600 pb-1">
                    {lvl === 'low' ? 'Low (±0.02 Hz / 5 MW)' : lvl === 'medium' ? 'Medium (±0.06 Hz / 16 MW)' : 'High (±0.12 Hz / 32 MW)'}
                  </div>
                ))}

                {patterns.map((pat) => (
                  <div key={pat} className="contents">
                    <div className="flex items-center text-xs font-medium text-slate-800 pr-2">
                      {PATTERN_LABELS[pat]}
                    </div>
                    {levels.map((lvl) => {
                      const cell = batch.cells.find(
                        (c) => c.pattern === pat && c.magnitudeLevel === lvl
                      );
                      if (!cell) return <div key={lvl} />;
                      const value =
                        metric === 'score'
                          ? cell.perturbedScore
                          : metric === 'residual'
                            ? cell.maxResidual
                            : cell.spearmanRho;
                      const formatted =
                        metric === 'score'
                          ? `${(value * 100).toFixed(1)}%`
                          : value.toFixed(3);
                      return (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => onApplyPreset(cell.pattern, cell.freqAmplitudeHz, cell.tieAmplitudeMw)}
                          className={`p-4 border rounded-sm text-left transition-transform hover:scale-[1.01] ${heatmapCellColor(metric, value)}`}
                        >
                          <div className="font-mono tabular-nums text-lg font-semibold">
                            {formatted}
                          </div>
                          <div className="text-[11px] opacity-85 mt-1 font-mono tabular-nums">
                            {metric === 'score'
                              ? `ρ ${cell.spearmanRho.toFixed(2)} · res ${cell.maxResidual.toFixed(2)}`
                              : `score ${(cell.perturbedScore * 100).toFixed(0)}% · top3 ${cell.top3Overlap}%`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs font-mono text-slate-600 tabular-nums">
              <div className="flex flex-wrap items-center gap-4">
                <span>Runs: {batch.totalRuns}</span>
                <span aria-hidden="true">·</span>
                <span>Detection Rate: {batch.detectionRatePct}%</span>
                <span aria-hidden="true">·</span>
                <span>Physics Flags: {batch.physicsFlagRatePct}%</span>
                <span aria-hidden="true">·</span>
                <span>Mean ρ: {batch.meanSpearmanRho.toFixed(3)}</span>
              </div>
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 font-sans font-medium text-blue-700 hover:underline"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Download Matrix CSV</span>
              </button>
            </div>
          </>
        ) : (
          <div className="py-12 bg-slate-50 border border-slate-200 text-center text-sm text-slate-500">
            Click <strong className="text-slate-700">Run Benchmark Batch</strong> to evaluate all 12 bounded stress scenarios.
          </div>
        )}
      </section>

      {/* Detailed Batch Table */}
      {batch && (
        <section className="bg-white border border-slate-200 p-5">
          <h2 className="font-display text-sm font-semibold text-slate-900 mb-3">
            Detailed Scenario Ledger
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Pattern</th>
                  <th className="py-2 px-3 font-medium">Level</th>
                  <th className="py-2 px-3 text-right font-medium">Score</th>
                  <th className="py-2 px-3 text-right font-medium">Max Residual</th>
                  <th className="py-2 px-3 text-right font-medium">Physics</th>
                  <th className="py-2 px-3 text-right font-medium">Spearman ρ</th>
                  <th className="py-2 px-3 text-right font-medium">L1 Shift</th>
                  <th className="py-2 pl-3 text-right font-medium">Drift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {batch.cells.map((cell) => (
                  <tr key={`${cell.pattern}-${cell.magnitudeLevel}`} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-sans text-slate-900 font-medium">{cell.patternLabel}</td>
                    <td className="py-2 px-3 font-sans text-slate-600 capitalize">{cell.magnitudeLevel}</td>
                    <td className="py-2 px-3 text-right text-slate-900">{(cell.perturbedScore * 100).toFixed(1)}%</td>
                    <td className="py-2 px-3 text-right text-slate-700">{cell.maxResidual.toFixed(3)}</td>
                    <td className="py-2 px-3 text-right"><StatusText status={cell.physicsStatus} /></td>
                    <td className="py-2 px-3 text-right text-slate-900">{cell.spearmanRho.toFixed(3)}</td>
                    <td className="py-2 px-3 text-right text-slate-700">{cell.l1Shift.toFixed(3)}</td>
                    <td className="py-2 pl-3 text-right"><StatusText status={cell.driftStatus} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
