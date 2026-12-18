import { useState } from 'react';
import { Play, RotateCcw } from 'lucide-react';
import type {
  DatasetMetadata,
  DetectorModel,
  PerturbationPattern,
  StressTestParams,
  StressTestResult,
  TargetChannel,
} from '../shared/types';
import {
  MAX_FREQ_AMPLITUDE_HZ,
  MAX_TIE_AMPLITUDE_MW,
  PATTERN_LABELS,
} from '../shared/physics';
import { DualChannelChart, type SignalKey } from './Charts';
import { StatusText } from './StatusText';

interface TelemetryViewProps {
  datasets: DatasetMetadata[];
  activeDatasetId: string;
  onSelectDataset: (id: string) => void;
  params: StressTestParams;
  onChangeParams: (next: StressTestParams) => void;
  onRunStressTest: () => void;
  onResetParams: () => void;
  isRunning: boolean;
  result: StressTestResult | null;
  model: DetectorModel | null;
  onOpenExplanations: () => void;
}

const CHANNELS: Array<{ id: TargetChannel; label: string }> = [
  { id: 'both', label: 'Both Channels' },
  { id: 'deltaFreq', label: 'Δf Only' },
  { id: 'tieLineMw', label: 'Tie-Line Only' },
];

const SIGNALS: Array<{ id: SignalKey; label: string }> = [
  { id: 'deltaFreqHz', label: 'Δf (Hz)' },
  { id: 'aceMw', label: 'ACE (MW)' },
  { id: 'tieLineMw', label: 'Tie-Line' },
  { id: 'physicsResidual', label: 'Residual' },
];

export function TelemetryView({
  datasets,
  activeDatasetId,
  onSelectDataset,
  params,
  onChangeParams,
  onRunStressTest,
  onResetParams,
  isRunning,
  result,
  model,
  onOpenExplanations,
}: TelemetryViewProps) {
  const [selectedSignal, setSelectedSignal] = useState<SignalKey>('deltaFreqHz');
  const nesoDatasets = datasets.filter((d) => d.kind === 'neso');

  const update = <K extends keyof StressTestParams>(key: K, value: StressTestParams[K]) => {
    onChangeParams({ ...params, [key]: value });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[316px_1fr] gap-6 items-start">
      {/* Left Control & Parameter Column */}
      <aside className="bg-white border border-slate-200 p-5 space-y-5 lg:sticky lg:top-[76px]">
        <div className="pb-3 border-b border-slate-200">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Stress Test Parameters
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Bounded fixed-pattern profiles inside an isolated simulator.
          </p>
        </div>

        {/* Active NESO dataset */}
        <div className="space-y-1.5">
          <label htmlFor="telemetry-dataset" className="block text-xs font-medium text-slate-700">
            Telemetry Dataset
          </label>
          <select
            id="telemetry-dataset"
            value={activeDatasetId}
            onChange={(e) => onSelectDataset(e.target.value)}
            className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-sm text-slate-900"
          >
            {nesoDatasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        {/* Pattern selector */}
        <div className="space-y-1.5">
          <label htmlFor="stress-pattern" className="block text-xs font-medium text-slate-700">
            Perturbation Pattern
          </label>
          <select
            id="stress-pattern"
            value={params.pattern}
            onChange={(e) => update('pattern', e.target.value as PerturbationPattern)}
            className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-sm text-slate-900"
          >
            {(Object.keys(PATTERN_LABELS) as PerturbationPattern[]).map((key) => (
              <option key={key} value={key}>
                {PATTERN_LABELS[key]}
              </option>
            ))}
          </select>
        </div>

        {/* Target channel segmented buttons */}
        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-slate-700">Target Channel</span>
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-sm">
            {CHANNELS.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => update('channel', ch.id)}
                className={`py-1.5 px-1 text-[11px] font-medium rounded-sm whitespace-nowrap transition-colors ${
                  params.channel === ch.id
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                {ch.id === 'both' ? 'Both' : ch.id === 'deltaFreq' ? 'Δf' : 'Tie'}
              </button>
            ))}
          </div>
        </div>

        {/* Frequency amplitude slider */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="freq-amp" className="font-medium text-slate-700">
              Frequency Offset Limit
            </label>
            <span className="font-mono tabular-nums text-slate-900">
              ±{params.freqAmplitudeHz.toFixed(3)} Hz
            </span>
          </div>
          <input
            id="freq-amp"
            type="range"
            min={0}
            max={MAX_FREQ_AMPLITUDE_HZ}
            step={0.005}
            value={params.freqAmplitudeHz}
            disabled={params.channel === 'tieLineMw'}
            onChange={(e) => update('freqAmplitudeHz', Number(e.target.value))}
            className="w-full lab-slider disabled:opacity-40"
          />
          <div className="flex justify-between font-mono text-[10px] text-slate-400">
            <span>0.000 Hz</span>
            <span>{MAX_FREQ_AMPLITUDE_HZ.toFixed(3)} Hz cap</span>
          </div>
        </div>

        {/* Tie-line amplitude slider */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="tie-amp" className="font-medium text-slate-700">
              Tie-Line Offset Limit
            </label>
            <span className="font-mono tabular-nums text-slate-900">
              ±{params.tieAmplitudeMw.toFixed(1)} MW
            </span>
          </div>
          <input
            id="tie-amp"
            type="range"
            min={0}
            max={MAX_TIE_AMPLITUDE_MW}
            step={1}
            value={params.tieAmplitudeMw}
            disabled={params.channel === 'deltaFreq'}
            onChange={(e) => update('tieAmplitudeMw', Number(e.target.value))}
            className="w-full lab-slider disabled:opacity-40"
          />
          <div className="flex justify-between font-mono text-[10px] text-slate-400">
            <span>0.0 MW</span>
            <span>{MAX_TIE_AMPLITUDE_MW.toFixed(1)} MW cap</span>
          </div>
        </div>

        {/* Window Start & Duration */}
        <div className="grid grid-cols-2 gap-3 pt-1">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <label htmlFor="win-start" className="font-medium text-slate-700">Start</label>
              <span className="font-mono tabular-nums text-slate-600">{Math.round(params.startFraction * 100)}%</span>
            </div>
            <input
              id="win-start"
              type="range"
              min={0.1}
              max={0.7}
              step={0.05}
              value={params.startFraction}
              onChange={(e) => update('startFraction', Number(e.target.value))}
              className="w-full lab-slider"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <label htmlFor="win-dur" className="font-medium text-slate-700">Duration</label>
              <span className="font-mono tabular-nums text-slate-600">{Math.round(params.durationFraction * 100)}%</span>
            </div>
            <input
              id="win-dur"
              type="range"
              min={0.1}
              max={0.5}
              step={0.05}
              value={params.durationFraction}
              onChange={(e) => update('durationFraction', Number(e.target.value))}
              className="w-full lab-slider"
            />
          </div>
        </div>

        {/* Actions */}
        <div className="pt-3 border-t border-slate-200 flex items-center gap-2">
          <button
            type="button"
            onClick={onRunStressTest}
            disabled={isRunning}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-sm transition-colors whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isRunning ? 'Running…' : 'Run Stress Test'}</span>
          </button>
          <button
            type="button"
            onClick={onResetParams}
            disabled={isRunning}
            aria-label="Reset stress test parameters"
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-sm transition-colors inline-flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>
        </div>
      </aside>

      {/* Main Telemetry Viewport */}
      <div className="space-y-6 min-w-0">
        {/* KPI Strip (4 calibrated metrics with unboxed hairlines) */}
        {result && (
          <div className="grid grid-cols-2 md:grid-cols-4 bg-white border border-slate-200 divide-y md:divide-y-0 md:divide-x divide-slate-200">
            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-500">Detector Score</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
                  {(result.perturbedScore * 100).toFixed(1)}
                </span>
                <span className="font-mono text-xs text-slate-400">%</span>
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                Base {(result.baselineScore * 100).toFixed(1)}% · Δ{result.scoreDelta >= 0 ? '+' : ''}{(result.scoreDelta * 100).toFixed(1)}
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-500">Peak Physics Residual</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
                  {result.physicsPerturbed.maxResidual.toFixed(3)}
                </span>
                <span className="font-mono text-xs text-slate-400">norm</span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  Lim {result.physicsPerturbed.residualThreshold.toFixed(2)}
                </span>
                <StatusText status={result.physicsPerturbed.status} />
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-500">Attribution Stability (ρ)</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
                  {result.drift.spearmanRho.toFixed(3)}
                </span>
                <span className="font-mono text-xs text-slate-400">rho</span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  L1 {result.drift.l1Shift.toFixed(2)}
                </span>
                <StatusText status={result.drift.status} />
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-500">Peak RoCoF</div>
              <div className="mt-1 flex items-baseline gap-1.5">
                <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900">
                  {result.physicsPerturbed.maxRocofHzPerSec.toFixed(4)}
                </span>
                <span className="font-mono text-xs text-slate-400">Hz/s</span>
              </div>
              <div className="mt-1 text-xs font-mono tabular-nums text-slate-500">
                Violations {result.physicsPerturbed.violationRatePct.toFixed(1)}%
              </div>
            </div>
          </div>
        )}

        {/* Primary Signal Stage */}
        <section className="bg-white border border-slate-200 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                AGC Telemetry &amp; Residual Trace
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {result ? `${result.datasetLabel} · ${PATTERN_LABELS[result.params.pattern]} · Samples ${result.windowStartIndex}–${result.windowEndIndex}` : 'Loading synthetic telemetry…'}
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-sm">
              {SIGNALS.map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => setSelectedSignal(sig.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm whitespace-nowrap transition-colors ${
                    selectedSignal === sig.id
                      ? 'bg-white text-slate-900 border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 border border-transparent'
                  }`}
                >
                  {sig.label}
                </button>
              ))}
            </div>
          </div>

          {result ? (
            <DualChannelChart
              baseline={result.baselineSeries}
              perturbed={result.perturbedSeries}
              signal={selectedSignal}
              windowStartIndex={result.windowStartIndex}
              windowEndIndex={result.windowEndIndex}
              threshold={model?.residualThreshold ?? result.physicsPerturbed.residualThreshold}
              height={300}
            />
          ) : (
            <div className="h-[300px] bg-slate-50 border border-slate-200 flex items-center justify-center text-sm text-slate-500">
              Initializing telemetry simulator…
            </div>
          )}
        </section>

        {/* Bottom Split: Physics-Consistency Checks + Top Attribution Snapshot */}
        {result && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="bg-white border border-slate-200 p-5">
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Physics-Consistency Checks
                </h3>
                <StatusText status={result.physicsPerturbed.status} />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2 pr-3 font-medium">Invariant</th>
                      <th className="py-2 px-3 text-right font-medium">Observed</th>
                      <th className="py-2 px-3 text-right font-medium">Limit</th>
                      <th className="py-2 pl-3 text-right font-medium">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.physicsPerturbed.checks.map((chk) => (
                      <tr key={chk.name}>
                        <td className="py-2.5 pr-3 text-slate-800">{chk.name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                          {chk.observed} <span className="text-slate-400">{chk.unit}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500">
                          {chk.limit} <span className="text-slate-400">{chk.unit}</span>
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <StatusText status={chk.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-white border border-slate-200 p-5">
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Top Attribution Drivers
                </h3>
                <button
                  type="button"
                  onClick={onOpenExplanations}
                  className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  Inspect full robustness
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2 pr-3 font-medium">Feature</th>
                      <th className="py-2 px-2 text-right font-medium">Base</th>
                      <th className="py-2 px-2 text-right font-medium">Perturbed</th>
                      <th className="py-2 pl-2 text-right font-medium">Rank Δ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...result.attributions]
                      .sort((a, b) => a.perturbedRank - b.perturbedRank)
                      .slice(0, 4)
                      .map((a) => {
                        const rDiff = a.baselineRank - a.perturbedRank;
                        return (
                          <tr key={a.key}>
                            <td className="py-2.5 pr-3 text-slate-800">{a.label}</td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600">
                              {a.baselineSharePct.toFixed(1)}%
                            </td>
                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-900 font-medium">
                              {a.perturbedSharePct.toFixed(1)}%
                            </td>
                            <td className="py-2.5 pl-2 text-right font-mono tabular-nums text-slate-600">
                              {rDiff === 0 ? '0' : rDiff > 0 ? `+${rDiff}` : `${rDiff}`}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
