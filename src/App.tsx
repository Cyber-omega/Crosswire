import { useCallback, useEffect, useState } from 'react';
import { TopBar, type ActiveTab } from './components/TopBar';
import { TelemetryView } from './components/TelemetryView';
import { ExplanationsView } from './components/ExplanationsView';
import { BenchmarksView } from './components/BenchmarksView';
import { DatasetsView } from './components/DatasetsView';
import {
  deleteDataset,
  downloadJsonFile,
  fetchDatasets,
  runBatchBenchmark,
  runPmuTest,
  runStressTest,
  trainModel,
  uploadDatasetCsv,
} from './utils/api';
import type {
  BenchmarkBatchResult,
  DatasetKind,
  DatasetMetadata,
  DetectorModel,
  PerturbationPattern,
  PmuStressResult,
  StressTestParams,
  StressTestResult,
} from './shared/types';

const DEFAULT_PARAMS: StressTestParams = {
  datasetId: 'synthetic-neso',
  pattern: 'ramp_drift',
  channel: 'both',
  freqAmplitudeHz: 0.065,
  tieAmplitudeMw: 18,
  startFraction: 0.25,
  durationFraction: 0.35,
  seed: 7,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('telemetry');
  const [datasets, setDatasets] = useState<DatasetMetadata[]>([]);
  const [activeNesoId, setActiveNesoId] = useState<string>('synthetic-neso');
  const [activePmuId, setActivePmuId] = useState<string>('synthetic-pmu');
  const [model, setModel] = useState<DetectorModel | null>(null);

  const [params, setParams] = useState<StressTestParams>(DEFAULT_PARAMS);
  const [stressResult, setStressResult] = useState<StressTestResult | null>(null);
  const [batchResult, setBatchResult] = useState<BenchmarkBatchResult | null>(null);
  const [pmuResult, setPmuResult] = useState<PmuStressResult | null>(null);

  const [isRunningStress, setIsRunningStress] = useState(false);
  const [isTraining, setIsTraining] = useState(false);
  const [isBenchmarking, setIsBenchmarking] = useState(false);
  const [isRunningPmu, setIsRunningPmu] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const executeStress = useCallback(async (nextParams: StressTestParams) => {
    setIsRunningStress(true);
    setErrorBanner(null);
    try {
      const { result, model: updatedModel } = await runStressTest(nextParams);
      setStressResult(result);
      setModel(updatedModel);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to execute stress test.');
    } finally {
      setIsRunningStress(false);
    }
  }, []);

  const executePmu = useCallback(
    async (
      datasetId: string,
      payload: {
        pattern: PerturbationPattern;
        amplitudeSigma: number;
        targetRelay: 'R1' | 'R2' | 'R3' | 'R4' | 'all';
      }
    ) => {
      setIsRunningPmu(true);
      setErrorBanner(null);
      try {
        const { result } = await runPmuTest({ datasetId, ...payload });
        setPmuResult(result);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to execute PMU stress test.');
      } finally {
        setIsRunningPmu(false);
      }
    },
    []
  );

  // Initial load with synthetic fallback telemetry
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { datasets: list, activeModel } = await fetchDatasets();
        if (!active) return;
        setDatasets(list);
        setModel(activeModel);
        await Promise.all([
          executeStress(DEFAULT_PARAMS),
          executePmu('synthetic-pmu', {
            pattern: 'step_offset',
            amplitudeSigma: 0.85,
            targetRelay: 'R2',
          }),
        ]);
      } catch (err) {
        if (active) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to connect to Crosswire API.');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [executeStress, executePmu]);

  const handleSelectNeso = async (id: string) => {
    setActiveNesoId(id);
    const next = { ...params, datasetId: id };
    setParams(next);
    await executeStress(next);
  };

  const handleSelectPmu = async (id: string) => {
    setActivePmuId(id);
    await executePmu(id, {
      pattern: pmuResult?.pattern ?? 'step_offset',
      amplitudeSigma: pmuResult?.amplitudeSigma ?? 0.85,
      targetRelay: pmuResult?.targetRelay ?? 'R2',
    });
  };

  const handleTrainModel = async () => {
    setIsTraining(true);
    setErrorBanner(null);
    try {
      const { model: trained } = await trainModel(activeNesoId, 17);
      setModel(trained);
      await executeStress({ ...params, datasetId: activeNesoId });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to train baseline model.');
    } finally {
      setIsTraining(false);
    }
  };

  const handleRunBatch = async () => {
    setIsBenchmarking(true);
    setErrorBanner(null);
    try {
      const { batch, model: currentModel } = await runBatchBenchmark(activeNesoId, 101);
      setBatchResult(batch);
      setModel(currentModel);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to run benchmark batch.');
    } finally {
      setIsBenchmarking(false);
    }
  };

  const handleApplyPreset = async (
    pattern: PerturbationPattern,
    freqAmp: number,
    tieAmp: number
  ) => {
    const next: StressTestParams = {
      ...params,
      datasetId: activeNesoId,
      pattern,
      channel: 'both',
      freqAmplitudeHz: freqAmp,
      tieAmplitudeMw: tieAmp,
    };
    setParams(next);
    setActiveTab('telemetry');
    await executeStress(next);
  };

  const handleUploadCsv = async (file: File, kind: DatasetKind) => {
    const { dataset } = await uploadDatasetCsv(file, kind);
    const { datasets: refreshed } = await fetchDatasets();
    setDatasets(refreshed);
    if (kind === 'neso') {
      setActiveNesoId(dataset.id);
      const next = { ...params, datasetId: dataset.id };
      setParams(next);
      await executeStress(next);
    } else {
      setActivePmuId(dataset.id);
      await executePmu(dataset.id, {
        pattern: 'step_offset',
        amplitudeSigma: 0.85,
        targetRelay: 'R2',
      });
    }
  };

  const handleDeleteDataset = async (id: string) => {
    setErrorBanner(null);
    try {
      await deleteDataset(id);
      const { datasets: refreshed } = await fetchDatasets();
      setDatasets(refreshed);
      if (activeNesoId === id) {
        setActiveNesoId('synthetic-neso');
        const next = { ...params, datasetId: 'synthetic-neso' };
        setParams(next);
        await executeStress(next);
      }
      if (activePmuId === id) {
        setActivePmuId('synthetic-pmu');
        await executePmu('synthetic-pmu', {
          pattern: 'step_offset',
          amplitudeSigma: 0.85,
          targetRelay: 'R2',
        });
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete dataset.');
    }
  };

  const handleExportReport = () => {
    downloadJsonFile(`crosswire-report-${new Date().toISOString().slice(0, 10)}.json`, {
      application: 'Crosswire',
      safetyScope: 'isolated-bounded-simulator',
      exportedAt: new Date().toISOString(),
      activeDatasetId: activeNesoId,
      model,
      stressResult,
      batchResult,
      pmuResult,
    });
  };

  const activeNesoLabel =
    datasets.find((d) => d.id === activeNesoId)?.name ?? 'Synthetic NESO Grid Frequency (50 Hz)';

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onExportReport={handleExportReport}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 md:px-6 py-5 md:py-6 space-y-5">
        {/* Quiet safety-scope & active dataset context line */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pb-3 border-b border-slate-200/80">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-700">Isolated Research Simulator</span>
            <span aria-hidden="true">·</span>
            <span>Bounded fixed-pattern AGC and PMU stress tests</span>
            <span aria-hidden="true">·</span>
            <span>No live SCADA or control-network connectivity</span>
          </div>
          <span className="font-mono text-slate-600 tabular-nums">
            Nominal 50.000 Hz · B = 220 MW/Hz
          </span>
        </div>

        {errorBanner && (
          <div
            role="alert"
            className="flex items-center justify-between gap-4 bg-rose-50 border border-rose-200 text-rose-900 text-xs px-4 py-2.5 rounded-sm"
          >
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="font-medium text-rose-700 hover:underline whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'telemetry' && (
          <TelemetryView
            datasets={datasets}
            activeDatasetId={activeNesoId}
            onSelectDataset={(id) => void handleSelectNeso(id)}
            params={params}
            onChangeParams={setParams}
            onRunStressTest={() => void executeStress({ ...params, datasetId: activeNesoId })}
            onResetParams={() => {
              const reset = { ...DEFAULT_PARAMS, datasetId: activeNesoId };
              setParams(reset);
              void executeStress(reset);
            }}
            isRunning={isRunningStress}
            result={stressResult}
            model={model}
            onOpenExplanations={() => setActiveTab('explanations')}
          />
        )}

        {activeTab === 'explanations' && (
          <ExplanationsView
            result={stressResult}
            onJumpToTelemetry={() => setActiveTab('telemetry')}
          />
        )}

        {activeTab === 'benchmarks' && (
          <BenchmarksView
            model={model}
            batch={batchResult}
            activeDatasetLabel={activeNesoLabel}
            isTraining={isTraining}
            isBenchmarking={isBenchmarking}
            onTrainModel={() => void handleTrainModel()}
            onRunBatch={() => void handleRunBatch()}
            onApplyPreset={(pattern, freqAmp, tieAmp) =>
              void handleApplyPreset(pattern, freqAmp, tieAmp)
            }
          />
        )}

        {activeTab === 'datasets' && (
          <DatasetsView
            datasets={datasets}
            activeNesoId={activeNesoId}
            activePmuId={activePmuId}
            onSelectNeso={(id) => void handleSelectNeso(id)}
            onSelectPmu={(id) => void handleSelectPmu(id)}
            onUploadCsv={handleUploadCsv}
            onDeleteDataset={handleDeleteDataset}
            pmuResult={pmuResult}
            isRunningPmu={isRunningPmu}
            onRunPmuTest={(payload) => void executePmu(activePmuId, payload)}
          />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-8">
        <div className="max-w-[1440px] mx-auto px-4 md:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Crosswire · Offline research prototype, not certified for operational grid control.</span>
          <span>Environment files (.env) and uploaded CSVs are excluded from source control.</span>
        </div>
      </footer>
    </div>
  );
}
