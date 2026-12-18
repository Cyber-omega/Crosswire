import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import {
  buildAgcSeriesFromDeltaFreq,
  generateSyntheticFrequencyHz,
  SAMPLE_INTERVAL_SEC,
} from './src/shared/physics';
import {
  evaluateStressTest,
  runBenchmarkBatch,
  trainBaselineModel,
} from './src/shared/attribution';
import {
  generateSyntheticPmuDataset,
  parseNesoCsv,
  parsePmuCsv,
  runPmuStressTest,
  type ParsedPmuDataset,
} from './src/shared/csvParsers';
import {
  clampNumber,
  isAllowedCsvFilename,
  looksLikeTextCsv,
  parseCorsAllowlist,
  resolveSafeUploadPath,
  sanitizeDatasetName,
} from './src/shared/security';
import type {
  AgcSample,
  DatasetKind,
  DatasetMetadata,
  DetectorModel,
  PerturbationPattern,
  StressTestParams,
} from './src/shared/types';

interface StoredDatasetRecord {
  metadata: DatasetMetadata;
  storedFilename?: string;
  agcSeries?: AgcSample[];
  pmuData?: ParsedPmuDataset;
}

const PORT = Number(process.env.PORT || process.env.API_PORT || 3000);
const APP_ENV = process.env.APP_ENV || process.env.NODE_ENV || 'development';
const MAX_UPLOAD_MB = Math.floor(clampNumber(Number(process.env.MAX_UPLOAD_MB), 1, 100, 50));
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const CORS_ALLOWLIST = new Set(parseCorsAllowlist(process.env.CORS_ORIGINS));

const workspaceRoot = path.resolve(process.cwd());
const requestedUploadDir = path.resolve(workspaceRoot, process.env.UPLOAD_DIR || 'backend/uploads');
const UPLOAD_DIR = requestedUploadDir.startsWith(workspaceRoot + path.sep)
  ? requestedUploadDir
  : path.resolve(workspaceRoot, 'backend/uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// In-memory catalog initialized with deterministic synthetic fallback datasets
const datasets = new Map<string, StoredDatasetRecord>();
const syntheticNesoSeries = buildAgcSeriesFromDeltaFreq(
  generateSyntheticFrequencyHz(120, 42),
  SAMPLE_INTERVAL_SEC,
  101
);
const syntheticPmu = generateSyntheticPmuDataset(88, 96);

datasets.set('synthetic-neso', {
  metadata: {
    id: 'synthetic-neso',
    name: 'Synthetic NESO Grid Frequency (50 Hz)',
    kind: 'neso',
    source: 'synthetic',
    uploadedAt: '2026-01-01T00:00:00.000Z',
    rowCount: 120,
    resampledCount: 120,
    sampleIntervalSec: SAMPLE_INTERVAL_SEC,
    notes: 'Built-in deterministic AGC fallback telemetry relative to 50.000 Hz.',
  },
  agcSeries: syntheticNesoSeries,
});

datasets.set('synthetic-pmu', {
  metadata: {
    id: 'synthetic-pmu',
    name: 'Synthetic MSU/ORNL PMU Relays (R1–R4)',
    kind: 'pmu',
    source: 'synthetic',
    uploadedAt: '2026-01-01T00:00:00.000Z',
    rowCount: syntheticPmu.summary.rowCount,
    resampledCount: 96,
    sampleIntervalSec: 0.5,
    notes: 'Built-in four-relay phasor fallback dataset with marker labels.',
    pmuSummary: syntheticPmu.summary,
  },
  pmuData: syntheticPmu,
});

let activeModel: DetectorModel = trainBaselineModel(syntheticNesoSeries, 'synthetic-neso', 17);

function getAgcSeries(datasetId?: string): { record: StoredDatasetRecord; series: AgcSample[] } {
  const candidate = datasetId ? datasets.get(datasetId) : undefined;
  if (candidate && candidate.agcSeries) {
    return { record: candidate, series: candidate.agcSeries };
  }
  const fallback = datasets.get('synthetic-neso')!;
  return { record: fallback, series: fallback.agcSeries! };
}

function getPmuRecord(datasetId?: string): { record: StoredDatasetRecord; pmu: ParsedPmuDataset } {
  const candidate = datasetId ? datasets.get(datasetId) : undefined;
  if (candidate && candidate.pmuData) {
    return { record: candidate, pmu: candidate.pmuData };
  }
  const fallback = datasets.get('synthetic-pmu')!;
  return { record: fallback, pmu: fallback.pmuData! };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 4,
  },
  fileFilter: (_req, file, cb) => {
    const okExt = isAllowedCsvFilename(file.originalname);
    const okMime =
      !file.mimetype ||
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/csv' ||
      file.mimetype === 'text/plain' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'application/octet-stream';
    if (!okExt || !okMime) {
      cb(new Error('Only .csv files are accepted for dataset upload.'));
      return;
    }
    cb(null, true);
  },
});

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');

  const origin = req.headers.origin;
  if (origin && typeof origin === 'string') {
    const normalized = origin.replace(/\/+$/, '');
    const hostHeader = req.get('x-forwarded-host') || req.get('host') || '';
    const sameHost = hostHeader && normalized.endsWith(`//${hostHeader}`);
    if (CORS_ALLOWLIST.has(normalized) || sameHost) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: '1mb' }));

// GET /api/health
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'crosswire-api',
    env: APP_ENV,
    safetyScope: 'isolated-bounded-simulator',
    maxUploadMb: MAX_UPLOAD_MB,
    datasetCount: datasets.size,
    modelTrainedAt: activeModel.trainedAt,
  });
});

// GET /api/datasets
app.get('/api/datasets', (_req: Request, res: Response) => {
  const list = Array.from(datasets.values())
    .map((entry) => entry.metadata)
    .sort((a, b) => (a.source === b.source ? b.uploadedAt.localeCompare(a.uploadedAt) : a.source === 'synthetic' ? -1 : 1));
  res.json({
    datasets: list,
    activeModel,
  });
});

// GET /api/datasets/:id
app.get('/api/datasets/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const entry = datasets.get(id);
  if (!entry) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  res.json({
    metadata: entry.metadata,
    agcSeries: entry.agcSeries ?? null,
    pmuSummary: entry.pmuData?.summary ?? null,
  });
});

// DELETE /api/datasets/:id
app.delete('/api/datasets/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '');
  const entry = datasets.get(id);
  if (!entry) {
    res.status(404).json({ error: 'Dataset not found.' });
    return;
  }
  if (entry.metadata.source === 'synthetic') {
    res.status(400).json({ error: 'Built-in synthetic datasets cannot be deleted.' });
    return;
  }
  if (entry.storedFilename) {
    try {
      const target = resolveSafeUploadPath(UPLOAD_DIR, entry.storedFilename);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch {
      // Ignore cleanup errors for already-removed files
    }
  }
  datasets.delete(id);
  res.json({ deleted: id });
});

// POST /api/train
app.post('/api/train', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as { datasetId?: unknown; seed?: unknown }) : {};
  const datasetId = typeof body.datasetId === 'string' ? body.datasetId : 'synthetic-neso';
  const seed = Math.floor(clampNumber(Number(body.seed), 1, 999999, 17));
  const { record, series } = getAgcSeries(datasetId);
  activeModel = trainBaselineModel(series, record.metadata.id, seed);
  res.json({
    model: activeModel,
    datasetLabel: record.metadata.name,
  });
});

// POST /api/attack/run
app.post('/api/attack/run', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Partial<StressTestParams>) : {};
  const { record, series } = getAgcSeries(typeof body.datasetId === 'string' ? body.datasetId : undefined);
  const result = evaluateStressTest(
    series,
    activeModel,
    body,
    record.metadata.id,
    record.metadata.name,
    `cw-${crypto.randomBytes(4).toString('hex')}`
  );
  res.json({
    result,
    model: activeModel,
  });
});

// POST /api/benchmark/batch
app.post('/api/benchmark/batch', (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as { datasetId?: unknown; seed?: unknown }) : {};
  const datasetId = typeof body.datasetId === 'string' ? body.datasetId : undefined;
  const seed = Math.floor(clampNumber(Number(body.seed), 1, 999999, 101));
  const { record, series } = getAgcSeries(datasetId);
  const batch = runBenchmarkBatch(series, activeModel, record.metadata.id, record.metadata.name, seed);
  res.json({
    batch,
    model: activeModel,
  });
});

// POST /api/datasets/upload (multipart kind=neso|pmu)
app.post('/api/datasets/upload', (req: Request, res: Response) => {
  upload.single('file')(req, res, (uploadErr: unknown) => {
    if (uploadErr) {
      const msg =
        uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
          ? `File exceeds the ${MAX_UPLOAD_MB} MB upload limit.`
          : uploadErr instanceof Error
            ? uploadErr.message
            : 'Upload rejected.';
      res.status(400).json({ error: msg });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Select a CSV file to upload.' });
      return;
    }

    const kindRaw = typeof req.body?.kind === 'string' ? req.body.kind.toLowerCase().trim() : '';
    const kind: DatasetKind = kindRaw === 'pmu' ? 'pmu' : 'neso';

    const content = file.buffer.toString('utf8');
    if (!looksLikeTextCsv(content)) {
      res.status(400).json({ error: 'Uploaded file does not appear to be valid delimited CSV text.' });
      return;
    }

    const id = `${kind}-${crypto.randomBytes(4).toString('hex')}`;
    const storedFilename = `${id}.csv`;
    const safeName = sanitizeDatasetName(file.originalname);

    try {
      const safePath = resolveSafeUploadPath(UPLOAD_DIR, storedFilename);

      if (kind === 'neso') {
        const parsed = parseNesoCsv(content, 120);
        const agcSeries = buildAgcSeriesFromDeltaFreq(parsed.deltaFreqSeries, SAMPLE_INTERVAL_SEC, 131);
        fs.writeFileSync(safePath, content, { encoding: 'utf8', mode: 0o600 });

        const metadata: DatasetMetadata = {
          id,
          name: safeName,
          kind: 'neso',
          source: 'upload',
          uploadedAt: new Date().toISOString(),
          rowCount: parsed.rawRowCount,
          resampledCount: agcSeries.length,
          sampleIntervalSec: SAMPLE_INTERVAL_SEC,
          sizeBytes: file.size,
          notes: `Parsed "${parsed.frequencyColumn}" (${parsed.minHz.toFixed(3)}–${parsed.maxHz.toFixed(3)} Hz, mean ${parsed.meanHz.toFixed(3)} Hz) relative to 50.000 Hz.`,
        };

        datasets.set(id, { metadata, storedFilename, agcSeries });
        res.status(201).json({ dataset: metadata, agcSeries });
        return;
      }

      const parsedPmu = parsePmuCsv(content, 96);
      fs.writeFileSync(safePath, content, { encoding: 'utf8', mode: 0o600 });

      const metadata: DatasetMetadata = {
        id,
        name: safeName,
        kind: 'pmu',
        source: 'upload',
        uploadedAt: new Date().toISOString(),
        rowCount: parsedPmu.summary.rowCount,
        resampledCount: 96,
        sampleIntervalSec: 0.5,
        sizeBytes: file.size,
        notes: `${parsedPmu.summary.numericColumnCount} numeric PMU channels grouped into R1–R4${parsedPmu.summary.hasMarkerColumn ? ' with marker column.' : '.'}`,
        pmuSummary: parsedPmu.summary,
      };

      datasets.set(id, { metadata, storedFilename, pmuData: parsedPmu });
      res.status(201).json({ dataset: metadata, pmuSummary: parsedPmu.summary });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse uploaded CSV.';
      res.status(400).json({ error: msg });
    }
  });
});

// POST /api/pmu/deceive
app.post('/api/pmu/deceive', (req: Request, res: Response) => {
  const body =
    req.body && typeof req.body === 'object'
      ? (req.body as {
          datasetId?: unknown;
          pattern?: unknown;
          amplitudeSigma?: unknown;
          targetRelay?: unknown;
          seed?: unknown;
        })
      : {};
  const { record, pmu } = getPmuRecord(typeof body.datasetId === 'string' ? body.datasetId : undefined);
  const result = runPmuStressTest(pmu, record.metadata.id, record.metadata.name, {
    pattern: typeof body.pattern === 'string' ? (body.pattern as PerturbationPattern) : 'step_offset',
    amplitudeSigma: Number(body.amplitudeSigma),
    targetRelay:
      body.targetRelay === 'R1' ||
      body.targetRelay === 'R2' ||
      body.targetRelay === 'R3' ||
      body.targetRelay === 'R4' ||
      body.targetRelay === 'all'
        ? body.targetRelay
        : 'R2',
    seed: Number(body.seed),
  });
  res.json({ result });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(workspaceRoot, 'dist');
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Crosswire server listening on http://localhost:${PORT} (${APP_ENV})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Crosswire server:', err);
  process.exit(1);
});
