import { useRef, useState, type ChangeEvent } from 'react';
import { Upload, Trash2, Play, FileSpreadsheet } from 'lucide-react';
import type {
  DatasetKind,
  DatasetMetadata,
  PerturbationPattern,
  PmuStressResult,
} from '../shared/types';
import { PATTERN_LABELS } from '../shared/physics';
import { buildSampleNesoCsv, buildSamplePmuCsv } from '../utils/api';
import { PmuRelayChart } from './Charts';
import { StatusText } from './StatusText';

interface DatasetsViewProps {
  datasets: DatasetMetadata[];
  activeNesoId: string;
  activePmuId: string;
  onSelectNeso: (id: string) => void;
  onSelectPmu: (id: string) => void;
  onUploadCsv: (file: File, kind: DatasetKind) => Promise<void>;
  onDeleteDataset: (id: string) => Promise<void>;
  pmuResult: PmuStressResult | null;
  isRunningPmu: boolean;
  onRunPmuTest: (payload: {
    pattern: PerturbationPattern;
    amplitudeSigma: number;
    targetRelay: 'R1' | 'R2' | 'R3' | 'R4' | 'all';
  }) => void;
}

export function DatasetsView({
  datasets,
  activeNesoId,
  activePmuId,
  onSelectNeso,
  onSelectPmu,
  onUploadCsv,
  onDeleteDataset,
  pmuResult,
  isRunningPmu,
  onRunPmuTest,
}: DatasetsViewProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploadKind, setUploadKind] = useState<DatasetKind>('neso');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [pmuPattern, setPmuPattern] = useState<PerturbationPattern>('step_offset');
  const [pmuRelay, setPmuRelay] = useState<'R1' | 'R2' | 'R3' | 'R4' | 'all'>('R2');
  const [pmuSigma, setPmuSigma] = useState<number>(0.85);

  const handleFile = async (file: File, kind: DatasetKind) => {
    setUploadError(null);
    setUploadSuccess(null);
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setUploadError('Only .csv files are accepted.');
      return;
    }
    setIsUploading(true);
    try {
      await onUploadCsv(file, kind);
      setUploadSuccess(`Uploaded ${file.name} (${kind.toUpperCase()}).`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleFile(file, uploadKind);
  };

  const pmuDatasets = datasets.filter((d) => d.kind === 'pmu');
  const activePmuMeta = pmuDatasets.find((d) => d.id === activePmuId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
          Datasets &amp; PMU Relay Monitoring
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Ingest NESO frequency CSVs (converted relative to 50 Hz) or MSU/ORNL PMU CSVs with automatic R1–R4 relay grouping. Uploads stay isolated in server storage ignored by Git.
        </p>
      </div>

      {/* Upload + Catalog split */}
      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6 items-stretch">
        <section className="bg-white border border-slate-200 p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Upload Research CSV
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              CSV-only with header validation, capped at 50 MB by default.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700">Dataset Schema</span>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 border border-slate-200 rounded-sm">
              <button
                type="button"
                onClick={() => setUploadKind('neso')}
                className={`py-1.5 text-xs font-medium rounded-sm transition-colors ${
                  uploadKind === 'neso'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                NESO Frequency
              </button>
              <button
                type="button"
                onClick={() => setUploadKind('pmu')}
                className={`py-1.5 text-xs font-medium rounded-sm transition-colors ${
                  uploadKind === 'pmu'
                    ? 'bg-white text-slate-900 border border-slate-200'
                    : 'text-slate-600 hover:text-slate-900 border border-transparent'
                }`}
              >
                MSU/ORNL PMU
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">
            {uploadKind === 'neso'
              ? 'Requires an "f" or "frequency" column in Hz. Values are centered around 50.000 Hz and resampled to 120 uniform points.'
              : 'Numeric PMU columns with optional "marker". Column prefixes R1–R4 are grouped automatically into four relay channels.'}
          </p>

          <div>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              onChange={onFileChange}
              className="sr-only"
              id="csv-upload-input"
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileRef.current?.click()}
              className="w-full py-5 px-4 border border-dashed border-slate-300 hover:border-blue-700 bg-slate-50 hover:bg-blue-50/40 rounded-sm text-center transition-colors disabled:opacity-50"
            >
              <Upload className="w-5 h-5 text-blue-700 mx-auto mb-1.5" aria-hidden="true" />
              <div className="text-xs font-medium text-slate-900">
                {isUploading ? 'Validating and uploading…' : `Choose ${uploadKind.toUpperCase()} CSV file`}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">.csv only · max 50 MB default</div>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="text-[11px] font-medium text-slate-500">Quick Sample Ingestion</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isUploading}
                onClick={() => void handleFile(buildSampleNesoCsv(), 'neso')}
                className="inline-flex items-center justify-center gap-1 py-2 px-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-sm disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sample NESO</span>
              </button>
              <button
                type="button"
                disabled={isUploading}
                onClick={() => void handleFile(buildSamplePmuCsv(), 'pmu')}
                className="inline-flex items-center justify-center gap-1 py-2 px-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-sm disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sample PMU</span>
              </button>
            </div>
          </div>

          {uploadError && (
            <div role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 px-3 py-2 rounded-sm">
              {uploadError}
            </div>
          )}
          {uploadSuccess && (
            <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-sm">
              {uploadSuccess}
            </div>
          )}
        </section>

        {/* Dataset Inventory Table */}
        <section className="bg-white border border-slate-200 p-5">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-200">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Available Datasets ({datasets.length})
            </h2>
            <span className="text-xs text-slate-500">Synthetic fallback + session uploads</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Dataset</th>
                  <th className="py-2 px-3 font-medium">Type</th>
                  <th className="py-2 px-3 text-right font-medium">Rows</th>
                  <th className="py-2 pl-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((d) => {
                  const isActive = d.kind === 'neso' ? d.id === activeNesoId : d.id === activePmuId;
                  return (
                    <tr key={d.id} className={isActive ? 'bg-blue-50/40' : ''}>
                      <td className="py-3 pr-3">
                        <div className="font-medium text-slate-900">{d.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{d.notes}</div>
                      </td>
                      <td className="py-3 px-3 font-mono text-slate-600 uppercase whitespace-nowrap">
                        {d.kind} · {d.source}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {d.rowCount}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => (d.kind === 'neso' ? onSelectNeso(d.id) : onSelectPmu(d.id))}
                            className={`text-xs font-medium ${isActive ? 'text-slate-500' : 'text-blue-700 hover:underline'}`}
                          >
                            {isActive ? 'Active' : 'Use'}
                          </button>
                          {d.source === 'upload' && (
                            <button
                              type="button"
                              aria-label={`Delete ${d.name}`}
                              onClick={() => void onDeleteDataset(d.id)}
                              className="p-1 text-slate-500 hover:text-rose-700"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* PMU R1-R4 Relay Consistency Stress Test */}
      <section className="bg-white border border-slate-200 p-5 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 pb-3 border-b border-slate-200">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              PMU Relay Consistency Stress Test (R1–R4)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {activePmuMeta ? `${activePmuMeta.name} · ${activePmuMeta.pmuSummary?.numericColumnCount ?? 0} numeric columns` : 'Four-relay phasor check'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="PMU perturbation pattern"
              value={pmuPattern}
              onChange={(e) => setPmuPattern(e.target.value as PerturbationPattern)}
              className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-sm text-slate-900"
            >
              {(Object.keys(PATTERN_LABELS) as PerturbationPattern[]).map((k) => (
                <option key={k} value={k}>{PATTERN_LABELS[k]}</option>
              ))}
            </select>

            <select
              aria-label="Target PMU relay"
              value={pmuRelay}
              onChange={(e) => setPmuRelay(e.target.value as 'R1' | 'R2' | 'R3' | 'R4' | 'all')}
              className="h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-sm text-slate-900"
            >
              <option value="R1">Relay R1</option>
              <option value="R2">Relay R2</option>
              <option value="R3">Relay R3</option>
              <option value="R4">Relay R4</option>
              <option value="all">All Relays</option>
            </select>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <span>Amplitude</span>
              <input
                type="range"
                min={0.1}
                max={2.2}
                step={0.05}
                value={pmuSigma}
                onChange={(e) => setPmuSigma(Number(e.target.value))}
                className="w-24 lab-slider"
              />
              <span className="font-mono tabular-nums w-12">{pmuSigma.toFixed(2)}σ</span>
            </label>

            <button
              type="button"
              disabled={isRunningPmu}
              onClick={() =>
                onRunPmuTest({
                  pattern: pmuPattern,
                  amplitudeSigma: pmuSigma,
                  targetRelay: pmuRelay,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-sm whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isRunningPmu ? 'Running…' : 'Run PMU Test'}</span>
            </button>
          </div>
        </div>

        {pmuResult && (
          <div className="grid grid-cols-1 xl:grid-cols-[1.35fr_0.65fr] gap-6 items-start">
            <PmuRelayChart result={pmuResult} />

            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs border-b border-slate-200 pb-2">
                <span className="text-slate-600">
                  Anomaly score:{' '}
                  <strong className="font-mono tabular-nums text-slate-900">
                    {(pmuResult.perturbedAnomalyScore * 100).toFixed(1)}%
                  </strong>{' '}
                  <span className="text-slate-400 font-mono">
                    (base {(pmuResult.baselineAnomalyScore * 100).toFixed(1)}%)
                  </span>
                </span>
                <StatusText status={pmuResult.consistencyStatus} />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2 font-medium">Relay</th>
                      <th className="py-2 px-2 text-right font-medium">Cols</th>
                      <th className="py-2 px-2 text-right font-medium">Shift</th>
                      <th className="py-2 px-2 text-right font-medium">Corr Δ</th>
                      <th className="py-2 pl-2 text-right font-medium">State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {pmuResult.relays.map((r) => (
                      <tr key={r.relayId}>
                        <td className="py-2 pr-2 font-semibold text-slate-900">{r.relayId}</td>
                        <td className="py-2 px-2 text-right text-slate-500">{r.columnCount}</td>
                        <td className="py-2 px-2 text-right text-slate-900">{r.residualShift.toFixed(3)}</td>
                        <td className="py-2 px-2 text-right text-slate-700">{r.correlationDrop.toFixed(3)}</td>
                        <td className="py-2 pl-2 text-right"><StatusText status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
