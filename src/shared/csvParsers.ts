import type {
  ConsistencyStatus,
  PerturbationPattern,
  PmuDatasetSummary,
  PmuRelayStats,
  PmuStressResult,
} from './types';
import {
  NOMINAL_FREQUENCY_HZ,
  classifyConsistency,
  computePatternEnvelope,
  createSeededRng,
  gaussianRandom,
} from './physics';
import { clampNumber } from './security';

export interface ParsedCsvTable {
  headers: string[];
  rows: string[][];
}

/**
 * RFC-4180-compatible CSV parser supporting quoted commas and CR/LF newlines.
 */
export function parseCsvText(rawText: string, maxRows = 12000): ParsedCsvTable {
  const cleaned = rawText.replace(/^\uFEFF/, '');
  const lines: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) lines.push(row);
      row = [];
      field = '';
      i++;
      if (lines.length > maxRows) break;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) lines.push(row);
      row = [];
      field = '';
      if (lines.length > maxRows) break;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) lines.push(row);
  }

  if (lines.length < 2) {
    throw new Error('CSV must include a header row and at least one data row.');
  }

  const headers = lines[0].map((h) => h.trim());
  return { headers, rows: lines.slice(1) };
}

export function resampleSeries(values: number[], targetCount = 120): number[] {
  if (values.length === 0) return [];
  if (values.length === 1) return Array.from({ length: targetCount }, () => values[0]);
  if (values.length === targetCount) return values.map((v) => Number(v.toFixed(6)));

  const out: number[] = [];
  for (let i = 0; i < targetCount; i++) {
    const pos = (i / (targetCount - 1)) * (values.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(values.length - 1, lo + 1);
    const frac = pos - lo;
    const interpolated = values[lo] + frac * (values[hi] - values[lo]);
    out.push(Number(interpolated.toFixed(6)));
  }
  return out;
}

export interface ParsedNesoDataset {
  rawRowCount: number;
  frequencyColumn: string;
  deltaFreqSeries: number[];
  meanHz: number;
  minHz: number;
  maxHz: number;
}

/**
 * Parses NESO frequency CSVs containing an `f` or `frequency` column in Hz.
 * Converts absolute Hz values relative to 50 Hz and resamples to 120 points.
 */
export function parseNesoCsv(rawText: string, targetCount = 120): ParsedNesoDataset {
  const { headers, rows } = parseCsvText(rawText);
  const freqIdx = headers.findIndex((h) => {
    const norm = h.toLowerCase().trim();
    return norm === 'f' || norm === 'frequency' || norm === 'freq' || norm === 'freq_hz';
  });

  if (freqIdx === -1) {
    throw new Error('NESO CSV requires an "f" or "frequency" column containing grid frequency in Hz.');
  }

  const hzValues: number[] = [];
  for (const row of rows) {
    const parsed = Number(row[freqIdx]);
    if (Number.isFinite(parsed) && parsed > 40 && parsed < 70) {
      hzValues.push(parsed);
    }
  }

  if (hzValues.length < 10) {
    throw new Error('NESO CSV must contain at least 10 valid numeric frequency readings (40–70 Hz).');
  }

  const deltaFreq = hzValues.map((hz) => hz - NOMINAL_FREQUENCY_HZ);
  const meanHz = hzValues.reduce((a, b) => a + b, 0) / hzValues.length;
  const minHz = Math.min(...hzValues);
  const maxHz = Math.max(...hzValues);

  return {
    rawRowCount: hzValues.length,
    frequencyColumn: headers[freqIdx],
    deltaFreqSeries: resampleSeries(deltaFreq, targetCount),
    meanHz: Number(meanHz.toFixed(4)),
    minHz: Number(minHz.toFixed(4)),
    maxHz: Number(maxHz.toFixed(4)),
  };
}

export interface ParsedPmuDataset {
  summary: PmuDatasetSummary;
  relaySeries: Record<'R1' | 'R2' | 'R3' | 'R4', number[]>;
}

const RELAY_IDS = ['R1', 'R2', 'R3', 'R4'] as const;

function meanAndStd(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 1 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, std: Math.max(1e-4, Math.sqrt(variance)) };
}

/**
 * Parses MSU/ORNL-style PMU CSVs with numeric columns and optional `marker` column.
 * Relay prefixes R1–R4 are grouped automatically.
 */
export function parsePmuCsv(rawText: string, targetPoints = 96): ParsedPmuDataset {
  const { headers, rows } = parseCsvText(rawText);
  const markerIdx = headers.findIndex((h) => h.toLowerCase().trim() === 'marker');

  const numericCols: Array<{ header: string; index: number; values: number[] }> = [];
  for (let c = 0; c < headers.length; c++) {
    if (c === markerIdx) continue;
    const vals: number[] = [];
    for (const row of rows) {
      const v = Number(row[c]);
      if (Number.isFinite(v)) vals.push(v);
    }
    if (vals.length >= Math.max(4, Math.floor(rows.length * 0.5))) {
      numericCols.push({ header: headers[c], index: c, values: vals });
    }
  }

  if (numericCols.length < 2) {
    throw new Error('PMU CSV requires at least 2 numeric measurement columns (e.g., R1-PA1:VH, R2-PA1:VH).');
  }

  const markerSet = new Set<string>();
  if (markerIdx !== -1) {
    for (const row of rows) {
      if (row[markerIdx]) markerSet.add(row[markerIdx]);
    }
  }

  const grouped: Record<'R1' | 'R2' | 'R3' | 'R4', typeof numericCols> = {
    R1: [],
    R2: [],
    R3: [],
    R4: [],
  };
  const unassigned: string[] = [];

  for (const col of numericCols) {
    const match = col.header.trim().toUpperCase().match(/^(R[1-4])(?:[-_:\s.]|$)/);
    if (match) {
      const rid = match[1] as 'R1' | 'R2' | 'R3' | 'R4';
      grouped[rid].push(col);
    } else {
      unassigned.push(col.header);
    }
  }

  // Fallback round-robin grouping if no R1-R4 prefixes appear in column names
  const hasAnyRelayPrefix = RELAY_IDS.some((rid) => grouped[rid].length > 0);
  if (!hasAnyRelayPrefix) {
    numericCols.forEach((col, idx) => {
      grouped[RELAY_IDS[idx % 4]].push(col);
    });
    unassigned.length = 0;
  }

  const relaySeries = {} as Record<'R1' | 'R2' | 'R3' | 'R4', number[]>;
  const relaysSummary: PmuDatasetSummary['relays'] = [];

  for (const rid of RELAY_IDS) {
    const cols = grouped[rid];
    if (cols.length === 0) {
      relaySeries[rid] = Array.from({ length: targetPoints }, () => 0);
      relaysSummary.push({ relayId: rid, columns: [], sampleMean: 0, sampleStd: 0 });
      continue;
    }

    // Aggregate standardized composite signal across relay columns
    const colStats = cols.map((col) => meanAndStd(col.values));
    const minLen = Math.min(...cols.map((c) => c.values.length));
    const composite: number[] = [];
    for (let i = 0; i < minLen; i++) {
      let acc = 0;
      for (let j = 0; j < cols.length; j++) {
        acc += (cols[j].values[i] - colStats[j].mean) / colStats[j].std;
      }
      composite.push(acc / cols.length);
    }

    const rawMean = colStats.reduce((a, b) => a + b.mean, 0) / colStats.length;
    const rawStd = colStats.reduce((a, b) => a + b.std, 0) / colStats.length;

    relaySeries[rid] = resampleSeries(composite, targetPoints);
    relaysSummary.push({
      relayId: rid,
      columns: cols.map((c) => c.header),
      sampleMean: Number(rawMean.toFixed(3)),
      sampleStd: Number(rawStd.toFixed(3)),
    });
  }

  const previewRows = rows.slice(0, 6).map((row) => {
    const rec: Record<string, number | string> = {};
    headers.slice(0, 7).forEach((h, idx) => {
      const val = row[idx] ?? '';
      const num = Number(val);
      rec[h] = val !== '' && Number.isFinite(num) ? Number(num.toFixed(3)) : val;
    });
    return rec;
  });

  return {
    summary: {
      rowCount: rows.length,
      numericColumnCount: numericCols.length,
      hasMarkerColumn: markerIdx !== -1,
      markerValues: Array.from(markerSet).slice(0, 8),
      relays: relaysSummary,
      unassignedColumns: unassigned.slice(0, 12),
      previewRows,
    },
    relaySeries,
  };
}

export function generateSyntheticPmuDataset(seed = 88, count = 96): ParsedPmuDataset {
  const rng = createSeededRng(seed);
  const relaySeries = {} as Record<'R1' | 'R2' | 'R3' | 'R4', number[]>;
  const phaseShift: Record<'R1' | 'R2' | 'R3' | 'R4', number> = {
    R1: 0,
    R2: 0.45,
    R3: 0.9,
    R4: 1.35,
  };

  for (const rid of RELAY_IDS) {
    const arr: number[] = [];
    for (let i = 0; i < count; i++) {
      const commonMode = 0.85 * Math.sin((2 * Math.PI * i) / 36);
      const localMode = 0.35 * Math.cos((2 * Math.PI * i) / 18 + phaseShift[rid]);
      const noise = gaussianRandom(rng) * 0.14;
      arr.push(Number((commonMode + localMode + noise).toFixed(4)));
    }
    relaySeries[rid] = arr;
  }

  return {
    summary: {
      rowCount: count,
      numericColumnCount: 16,
      hasMarkerColumn: true,
      markerValues: ['Natural', 'NoEvents', 'StressWindow'],
      relays: RELAY_IDS.map((rid) => ({
        relayId: rid,
        columns: [`${rid}-PA1:VH`, `${rid}-PA2:VH`, `${rid}-PM1:V`, `${rid}-F:HZ`],
        sampleMean: rid === 'R1' ? 50.002 : rid === 'R2' ? 49.998 : rid === 'R3' ? 50.004 : 49.996,
        sampleStd: 0.82,
      })),
      unassignedColumns: [],
      previewRows: Array.from({ length: 5 }, (_, i) => ({
        'R1-PA1:VH': Number((122.4 + relaySeries.R1[i] * 2.1).toFixed(3)),
        'R2-PA1:VH': Number((121.9 + relaySeries.R2[i] * 2.0).toFixed(3)),
        'R3-PA1:VH': Number((123.1 + relaySeries.R3[i] * 1.9).toFixed(3)),
        'R4-PA1:VH': Number((122.0 + relaySeries.R4[i] * 2.2).toFixed(3)),
        marker: 'Natural',
      })),
    },
    relaySeries,
  };
}

function pearsonCorr(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 1;
  const ma = a.slice(0, n).reduce((x, y) => x + y, 0) / n;
  const mb = b.slice(0, n).reduce((x, y) => x + y, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da === 0 || db === 0) return 0;
  return num / Math.sqrt(da * db);
}

export function runPmuStressTest(
  pmu: ParsedPmuDataset,
  datasetId: string,
  datasetLabel: string,
  input: {
    pattern?: PerturbationPattern;
    amplitudeSigma?: number;
    targetRelay?: 'R1' | 'R2' | 'R3' | 'R4' | 'all';
    seed?: number;
  }
): PmuStressResult {
  const validPatterns: PerturbationPattern[] = [
    'step_offset',
    'ramp_drift',
    'periodic_bias',
    'noise_burst',
  ];
  const pattern = input.pattern && validPatterns.includes(input.pattern) ? input.pattern : 'step_offset';
  const amplitudeSigma = clampNumber(Number(input.amplitudeSigma), 0, 2.5, 0.85);
  const targetRelay =
    input.targetRelay === 'R1' ||
    input.targetRelay === 'R2' ||
    input.targetRelay === 'R3' ||
    input.targetRelay === 'R4' ||
    input.targetRelay === 'all'
      ? input.targetRelay
      : 'R2';
  const rng = createSeededRng(Math.floor(clampNumber(Number(input.seed), 1, 99999, 23)));

  const len = pmu.relaySeries.R1.length;
  const startIdx = Math.floor(len * 0.28);
  const endIdx = Math.floor(len * 0.65);

  const perturbedSeries = {} as Record<'R1' | 'R2' | 'R3' | 'R4', number[]>;
  for (const rid of RELAY_IDS) {
    const applies = targetRelay === 'all' || targetRelay === rid;
    perturbedSeries[rid] = pmu.relaySeries[rid].map((v, i) => {
      if (!applies || i < startIdx || i > endIdx) return v;
      const env = computePatternEnvelope(pattern, i - startIdx, endIdx - startIdx + 1, rng);
      return Number((v + env * amplitudeSigma).toFixed(4));
    });
  }

  const relays: PmuRelayStats[] = RELAY_IDS.map((rid) => {
    const baseArr = pmu.relaySeries[rid];
    const pertArr = perturbedSeries[rid];
    const bStats = meanAndStd(baseArr);
    const pStats = meanAndStd(pertArr);
    const residualShift = Number(
      (
        baseArr.reduce((acc, v, i) => acc + Math.abs(pertArr[i] - v), 0) / Math.max(1, baseArr.length)
      ).toFixed(3)
    );

    const refRelay = rid === 'R1' ? 'R2' : 'R1';
    const baseCorr = pearsonCorr(baseArr, pmu.relaySeries[refRelay]);
    const pertCorr = pearsonCorr(pertArr, perturbedSeries[refRelay]);
    const correlationDrop = Number(Math.max(0, baseCorr - pertCorr).toFixed(3));

    const status: ConsistencyStatus =
      residualShift > 0.36 || correlationDrop > 0.28
        ? 'exceeded'
        : residualShift > 0.16 || correlationDrop > 0.12
          ? 'drift'
          : 'nominal';

    const colList = pmu.summary.relays.find((r) => r.relayId === rid)?.columns ?? [];

    return {
      relayId: rid,
      columnCount: colList.length,
      columns: colList,
      baselineMean: Number(bStats.mean.toFixed(3)),
      baselineStd: Number(bStats.std.toFixed(3)),
      perturbedMean: Number(pStats.mean.toFixed(3)),
      residualShift,
      correlationDrop,
      status,
    };
  });

  const maxShift = Math.max(...relays.map((r) => r.residualShift));
  const baselineAnomalyScore = 0.14;
  const perturbedAnomalyScore = Number(
    Math.min(0.99, baselineAnomalyScore + maxShift * 0.92).toFixed(3)
  );
  const consistencyStatus: ConsistencyStatus = relays.some((r) => r.status === 'exceeded')
    ? 'exceeded'
    : relays.some((r) => r.status === 'drift')
      ? 'drift'
      : 'nominal';

  const timeSeries = Array.from({ length: len }, (_, idx) => ({
    idx,
    r1: pmu.relaySeries.R1[idx] ?? 0,
    r2: pmu.relaySeries.R2[idx] ?? 0,
    r3: pmu.relaySeries.R3[idx] ?? 0,
    r4: pmu.relaySeries.R4[idx] ?? 0,
    r1Perturbed: perturbedSeries.R1[idx] ?? 0,
    r2Perturbed: perturbedSeries.R2[idx] ?? 0,
    r3Perturbed: perturbedSeries.R3[idx] ?? 0,
    r4Perturbed: perturbedSeries.R4[idx] ?? 0,
  }));

  return {
    runId: `pmu-${Date.now()}`,
    datasetId,
    datasetLabel,
    pattern,
    amplitudeSigma,
    targetRelay,
    baselineAnomalyScore,
    perturbedAnomalyScore,
    consistencyStatus,
    relays,
    timeSeries,
  };
}
