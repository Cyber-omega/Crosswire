import type {
  BenchmarkBatchResult,
  DatasetKind,
  DatasetMetadata,
  DetectorModel,
  PerturbationPattern,
  PmuStressResult,
  StressTestParams,
  StressTestResult,
} from '../shared/types';

async function readJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}.`);
  }
  return data;
}

export async function fetchDatasets(): Promise<{
  datasets: DatasetMetadata[];
  activeModel: DetectorModel;
}> {
  const res = await fetch('/api/datasets');
  return readJson(res);
}

export async function trainModel(
  datasetId: string,
  seed = 17
): Promise<{ model: DetectorModel; datasetLabel: string }> {
  const res = await fetch('/api/train', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ datasetId, seed }),
  });
  return readJson(res);
}

export async function runStressTest(
  params: Partial<StressTestParams>
): Promise<{ result: StressTestResult; model: DetectorModel }> {
  const res = await fetch('/api/attack/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return readJson(res);
}

export async function runBatchBenchmark(
  datasetId: string,
  seed = 101
): Promise<{ batch: BenchmarkBatchResult; model: DetectorModel }> {
  const res = await fetch('/api/benchmark/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ datasetId, seed }),
  });
  return readJson(res);
}

export async function uploadDatasetCsv(
  file: File,
  kind: DatasetKind
): Promise<{ dataset: DatasetMetadata }> {
  const form = new FormData();
  form.append('kind', kind);
  form.append('file', file);
  const res = await fetch('/api/datasets/upload', {
    method: 'POST',
    body: form,
  });
  return readJson(res);
}

export async function deleteDataset(id: string): Promise<{ deleted: string }> {
  const res = await fetch(`/api/datasets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return readJson(res);
}

export async function runPmuTest(payload: {
  datasetId?: string;
  pattern: PerturbationPattern;
  amplitudeSigma: number;
  targetRelay: 'R1' | 'R2' | 'R3' | 'R4' | 'all';
  seed?: number;
}): Promise<{ result: PmuStressResult }> {
  const res = await fetch('/api/pmu/deceive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return readJson(res);
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildSampleNesoCsv(): File {
  const lines = ['dtm,f'];
  const base = Date.UTC(2026, 4, 12, 8, 0, 0);
  for (let i = 0; i < 120; i++) {
    const ts = new Date(base + i * 1000).toISOString();
    const hz =
      50.0 +
      0.032 * Math.sin((2 * Math.PI * i) / 48) -
      0.018 * Math.cos((2 * Math.PI * i) / 21) +
      (i > 40 && i < 58 ? -0.028 * Math.exp(-(i - 40) / 6) : 0);
    lines.push(`${ts},${hz.toFixed(5)}`);
  }
  return new File([lines.join('\n')], 'neso_frequency_sample.csv', { type: 'text/csv' });
}

export function buildSamplePmuCsv(): File {
  const lines = [
    'R1-PA1:VH,R1-F:HZ,R2-PA1:VH,R2-F:HZ,R3-PM1:V,R3-F:HZ,R4-PA1:VH,R4-F:HZ,marker',
  ];
  for (let i = 0; i < 80; i++) {
    const s = Math.sin((2 * Math.PI * i) / 28);
    const c = Math.cos((2 * Math.PI * i) / 19);
    const marker = i >= 26 && i <= 48 ? 'StressWindow' : 'Natural';
    lines.push(
      [
        (122.4 + s * 1.9).toFixed(3),
        (50.0 + s * 0.022).toFixed(4),
        (121.8 + (s * 1.7 + c * 0.4)).toFixed(3),
        (50.0 + s * 0.019).toFixed(4),
        (123.1 + (s * 1.8 - c * 0.35)).toFixed(3),
        (50.0 + s * 0.021).toFixed(4),
        (122.0 + (s * 1.6 + c * 0.5)).toFixed(3),
        (50.0 + s * 0.018).toFixed(4),
        marker,
      ].join(',')
    );
  }
  return new File([lines.join('\n')], 'msu_ornl_pmu_sample.csv', { type: 'text/csv' });
}
