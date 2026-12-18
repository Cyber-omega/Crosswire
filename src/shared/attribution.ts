import type {
  AgcSample,
  BenchmarkBatchResult,
  BenchmarkCell,
  ConsistencyStatus,
  DetectorModel,
  ExplanationDriftMetrics,
  FeatureAttribution,
  FeatureVector,
  PerturbationPattern,
  StressTestParams,
  StressTestResult,
} from './types';
import {
  PATTERN_LABELS,
  applyBoundedPerturbation,
  buildAgcSeriesFromDeltaFreq,
  createSeededRng,
  generateSyntheticFrequencyHz,
  summarizePhysicsChecks,
} from './physics';

export const FEATURE_META: Array<{
  key: keyof FeatureVector;
  label: string;
  unit: string;
}> = [
  { key: 'meanAbsAce', label: 'Mean |ACE|', unit: 'MW' },
  { key: 'maxAbsDeltaFreq', label: 'Peak |Δf|', unit: 'Hz' },
  { key: 'aceSlopeRms', label: 'ACE Slope RMS', unit: 'MW/s' },
  { key: 'swingResidualMean', label: 'Mean Residual', unit: 'norm' },
  { key: 'swingResidualMax', label: 'Peak Residual', unit: 'norm' },
  { key: 'rocofPeak', label: 'Peak RoCoF', unit: 'Hz/s' },
  { key: 'freqTieCorrGap', label: 'Δf–Tie Gap', unit: 'MW' },
  { key: 'agcLagError', label: 'AGC Lag Error', unit: 'MW' },
];

export const FEATURE_KEYS = FEATURE_META.map((f) => f.key);

export function extractFeatures(series: AgcSample[]): FeatureVector {
  const n = Math.max(1, series.length);
  let sumAbsAce = 0;
  let maxAbsDf = 0;
  let sumSlopeSq = 0;
  let sumRes = 0;
  let maxRes = 0;
  let maxRocof = 0;
  let sumCorrGap = 0;
  let sumLagErr = 0;

  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    sumAbsAce += Math.abs(s.aceMw);
    maxAbsDf = Math.max(maxAbsDf, Math.abs(s.deltaFreqHz));
    sumRes += s.physicsResidual;
    maxRes = Math.max(maxRes, s.physicsResidual);
    maxRocof = Math.max(maxRocof, Math.abs(s.rocofHzPerSec));
    sumCorrGap += Math.abs(s.tieLineMw + s.deltaFreqHz * 145.0);
    sumLagErr += Math.abs(s.agcCmdMw - s.mechPowerMw);

    if (i > 0) {
      const dt = Math.max(0.1, s.timeSec - series[i - 1].timeSec);
      const slope = (s.aceMw - series[i - 1].aceMw) / dt;
      sumSlopeSq += slope * slope;
    }
  }

  return {
    meanAbsAce: Number((sumAbsAce / n).toFixed(4)),
    maxAbsDeltaFreq: Number(maxAbsDf.toFixed(5)),
    aceSlopeRms: Number(Math.sqrt(sumSlopeSq / Math.max(1, n - 1)).toFixed(4)),
    swingResidualMean: Number((sumRes / n).toFixed(4)),
    swingResidualMax: Number(maxRes.toFixed(4)),
    rocofPeak: Number(maxRocof.toFixed(5)),
    freqTieCorrGap: Number((sumCorrGap / n).toFixed(4)),
    agcLagError: Number((sumLagErr / n).toFixed(4)),
  };
}

function sigmoid(z: number): number {
  const clamped = Math.max(-20, Math.min(20, z));
  return 1 / (1 + Math.exp(-clamped));
}

/**
 * Trains a deterministic L2-regularized logistic anomaly detector over synthetic
 * clean vs bounded-perturbation windows derived from the active dataset.
 */
export function trainBaselineModel(
  baseSeries: AgcSample[],
  datasetId = 'synthetic-neso',
  seed = 17
): DetectorModel {
  const rng = createSeededRng(seed);
  const patterns: PerturbationPattern[] = [
    'step_offset',
    'ramp_drift',
    'periodic_bias',
    'noise_burst',
  ];

  const rows: Array<{ x: FeatureVector; y: number }> = [];

  // Clean class examples (minor jitter around active base series)
  for (let i = 0; i < 42; i++) {
    const jittered =
      i === 0
        ? baseSeries
        : buildAgcSeriesFromDeltaFreq(
            generateSyntheticFrequencyHz(baseSeries.length, seed + i * 13),
            baseSeries.length > 1 ? Math.max(0.1, baseSeries[1].timeSec - baseSeries[0].timeSec) : 1.0,
            seed + i * 7
          );
    rows.push({ x: extractFeatures(jittered), y: 0 });
  }

  // Perturbed class examples across all bounded fixed patterns
  for (let i = 0; i < 42; i++) {
    const pattern = patterns[i % patterns.length];
    const freqAmp = 0.02 + rng() * 0.11;
    const tieAmp = 5.0 + rng() * 28.0;
    const sourceSeries =
      i % 3 === 0
        ? baseSeries
        : buildAgcSeriesFromDeltaFreq(
            generateSyntheticFrequencyHz(baseSeries.length, seed + 200 + i * 11),
            baseSeries.length > 1 ? Math.max(0.1, baseSeries[1].timeSec - baseSeries[0].timeSec) : 1.0,
            seed + 500 + i * 5
          );
    const { perturbed } = applyBoundedPerturbation(sourceSeries, {
      pattern,
      channel: i % 5 === 0 ? 'deltaFreq' : i % 5 === 1 ? 'tieLineMw' : 'both',
      freqAmplitudeHz: freqAmp,
      tieAmplitudeMw: tieAmp,
      startFraction: 0.15 + rng() * 0.4,
      durationFraction: 0.2 + rng() * 0.25,
      seed: seed + i * 19,
    });
    rows.push({ x: extractFeatures(perturbed), y: 1 });
  }

  const means = {} as Record<keyof FeatureVector, number>;
  const stds = {} as Record<keyof FeatureVector, number>;
  const weights = {} as Record<keyof FeatureVector, number>;

  for (const key of FEATURE_KEYS) {
    const vals = rows.map((r) => r.x[key]);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
    means[key] = mean;
    stds[key] = Math.max(1e-4, Math.sqrt(variance));
    weights[key] = 0.05;
  }

  let bias = 0;
  const lr = 0.14;
  const l2 = 0.06;

  for (let epoch = 0; epoch < 140; epoch++) {
    const gradW = {} as Record<keyof FeatureVector, number>;
    for (const key of FEATURE_KEYS) gradW[key] = 0;
    let gradB = 0;

    for (const row of rows) {
      let z = bias;
      for (const key of FEATURE_KEYS) {
        z += weights[key] * ((row.x[key] - means[key]) / stds[key]);
      }
      const err = sigmoid(z) - row.y;
      gradB += err;
      for (const key of FEATURE_KEYS) {
        gradW[key] += err * ((row.x[key] - means[key]) / stds[key]);
      }
    }

    bias -= (lr * gradB) / rows.length;
    for (const key of FEATURE_KEYS) {
      weights[key] -= lr * (gradW[key] / rows.length + l2 * weights[key]);
    }
  }

  // Evaluate metrics on training benchmark batch
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const scored: Array<{ y: number; p: number }> = [];
  const scoreThreshold = 0.52;

  for (const row of rows) {
    const p = scoreFeatures(row.x, means, stds, weights, bias);
    scored.push({ y: row.y, p });
    const pred = p >= scoreThreshold ? 1 : 0;
    if (pred === 1 && row.y === 1) tp++;
    else if (pred === 1 && row.y === 0) fp++;
    else if (pred === 0 && row.y === 0) tn++;
    else fn++;
  }

  const accuracy = (tp + tn) / rows.length;
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const rocAuc = computeRocAuc(scored);

  // Calibrate physics residual threshold from clean distribution 98th percentile
  const cleanResiduals = baseSeries.map((s) => s.physicsResidual).sort((a, b) => a - b);
  const p98 = cleanResiduals[Math.min(cleanResiduals.length - 1, Math.floor(cleanResiduals.length * 0.98))] ?? 0.45;
  const residualThreshold = Number(Math.max(0.55, Math.min(1.6, p98 * 1.45 + 0.12)).toFixed(3));

  return {
    trainedAt: new Date().toISOString(),
    datasetId,
    featureKeys: [...FEATURE_KEYS],
    means,
    stds,
    weights,
    bias: Number(bias.toFixed(5)),
    residualThreshold,
    scoreThreshold,
    metrics: {
      accuracy: Number((accuracy * 100).toFixed(1)),
      precision: Number((precision * 100).toFixed(1)),
      recall: Number((recall * 100).toFixed(1)),
      f1: Number((f1 * 100).toFixed(1)),
      rocAuc: Number(rocAuc.toFixed(3)),
      trainingSamples: rows.length,
    },
  };
}

function scoreFeatures(
  x: FeatureVector,
  means: Record<keyof FeatureVector, number>,
  stds: Record<keyof FeatureVector, number>,
  weights: Record<keyof FeatureVector, number>,
  bias: number
): number {
  let z = bias;
  for (const key of FEATURE_KEYS) {
    z += weights[key] * ((x[key] - means[key]) / stds[key]);
  }
  return sigmoid(z);
}

function computeRocAuc(scored: Array<{ y: number; p: number }>): number {
  const pos = scored.filter((s) => s.y === 1);
  const neg = scored.filter((s) => s.y === 0);
  if (pos.length === 0 || neg.length === 0) return 0.5;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p.p > n.p) wins += 1;
      else if (p.p === n.p) wins += 0.5;
    }
  }
  return wins / (pos.length * neg.length);
}

function rankByMagnitude(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v: Math.abs(v), i }));
  indexed.sort((a, b) => b.v - a.v || a.i - b.i);
  const ranks = new Array<number>(values.length).fill(1);
  indexed.forEach((item, pos) => {
    ranks[item.i] = pos + 1;
  });
  return ranks;
}

export function computeSpearmanRankCorrelation(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 2 || b.length !== n) return 1;
  const rankA = rankByMagnitude(a);
  const rankB = rankByMagnitude(b);
  let dSq = 0;
  for (let i = 0; i < n; i++) {
    const d = rankA[i] - rankB[i];
    dSq += d * d;
  }
  const rho = 1 - (6 * dSq) / (n * (n * n - 1));
  return Number(Math.max(-1, Math.min(1, rho)).toFixed(4));
}

export function computeExplanationDrift(attributions: FeatureAttribution[]): ExplanationDriftMetrics {
  const baseVec = attributions.map((a) => a.baselineContribution);
  const pertVec = attributions.map((a) => a.perturbedContribution);

  const spearmanRho = computeSpearmanRankCorrelation(baseVec, pertVec);

  const baseTop3 = new Set(
    [...attributions]
      .sort((a, b) => a.baselineRank - b.baselineRank)
      .slice(0, 3)
      .map((a) => a.key)
  );
  const pertTop3 = [...attributions]
    .sort((a, b) => a.perturbedRank - b.perturbedRank)
    .slice(0, 3)
    .map((a) => a.key);
  const top3Overlap = pertTop3.filter((k) => baseTop3.has(k)).length / 3;

  const baseAbsSum = attributions.reduce((acc, a) => acc + Math.abs(a.baselineContribution), 0) || 1;
  const pertAbsSum = attributions.reduce((acc, a) => acc + Math.abs(a.perturbedContribution), 0) || 1;

  let l1Shift = 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  let rankDeltaSum = 0;

  for (const a of attributions) {
    const pa = Math.abs(a.baselineContribution) / baseAbsSum;
    const pb = Math.abs(a.perturbedContribution) / pertAbsSum;
    l1Shift += Math.abs(pa - pb);
    dot += a.baselineContribution * a.perturbedContribution;
    normA += a.baselineContribution * a.baselineContribution;
    normB += a.perturbedContribution * a.perturbedContribution;
    rankDeltaSum += Math.abs(a.baselineRank - a.perturbedRank);
  }

  const cosineSimilarity =
    normA === 0 || normB === 0 ? 1 : dot / (Math.sqrt(normA) * Math.sqrt(normB));

  const status: ConsistencyStatus =
    spearmanRho < 0.55 || l1Shift > 0.58
      ? 'exceeded'
      : spearmanRho < 0.8 || l1Shift > 0.3
        ? 'drift'
        : 'nominal';

  return {
    spearmanRho: Number(spearmanRho.toFixed(3)),
    top3Overlap: Number((top3Overlap * 100).toFixed(0)),
    l1Shift: Number(l1Shift.toFixed(3)),
    cosineSimilarity: Number(cosineSimilarity.toFixed(3)),
    meanAbsRankChange: Number((rankDeltaSum / Math.max(1, attributions.length)).toFixed(2)),
    status,
  };
}

export function evaluateStressTest(
  baselineSeries: AgcSample[],
  model: DetectorModel,
  rawParams: Partial<StressTestParams>,
  datasetId: string,
  datasetLabel: string,
  runId = `run-${Date.now()}`
): StressTestResult {
  const { params, perturbed, windowStartIndex, windowEndIndex } = applyBoundedPerturbation(
    baselineSeries,
    rawParams
  );

  const baseFeats = extractFeatures(baselineSeries);
  const pertFeats = extractFeatures(perturbed);

  const baselineScore = Number(
    scoreFeatures(baseFeats, model.means, model.stds, model.weights, model.bias).toFixed(4)
  );
  const perturbedScore = Number(
    scoreFeatures(pertFeats, model.means, model.stds, model.weights, model.bias).toFixed(4)
  );

  // Exact additive SHAP-style linear log-odds contributions relative to training mean
  const baseContribs = FEATURE_META.map((meta) => {
    const z = (baseFeats[meta.key] - model.means[meta.key]) / model.stds[meta.key];
    return model.weights[meta.key] * z;
  });
  const pertContribs = FEATURE_META.map((meta) => {
    const z = (pertFeats[meta.key] - model.means[meta.key]) / model.stds[meta.key];
    return model.weights[meta.key] * z;
  });

  const baseRanks = rankByMagnitude(baseContribs);
  const pertRanks = rankByMagnitude(pertContribs);
  const baseAbsTotal = baseContribs.reduce((acc, v) => acc + Math.abs(v), 0) || 1;
  const pertAbsTotal = pertContribs.reduce((acc, v) => acc + Math.abs(v), 0) || 1;

  const attributions: FeatureAttribution[] = FEATURE_META.map((meta, idx) => ({
    key: meta.key,
    label: meta.label,
    unit: meta.unit,
    baselineValue: baseFeats[meta.key],
    perturbedValue: pertFeats[meta.key],
    baselineContribution: Number(baseContribs[idx].toFixed(4)),
    perturbedContribution: Number(pertContribs[idx].toFixed(4)),
    deltaContribution: Number((pertContribs[idx] - baseContribs[idx]).toFixed(4)),
    baselineSharePct: Number(((Math.abs(baseContribs[idx]) / baseAbsTotal) * 100).toFixed(1)),
    perturbedSharePct: Number(((Math.abs(pertContribs[idx]) / pertAbsTotal) * 100).toFixed(1)),
    baselineRank: baseRanks[idx],
    perturbedRank: pertRanks[idx],
  }));

  const drift = computeExplanationDrift(attributions);
  const physicsBaseline = summarizePhysicsChecks(baselineSeries, model.residualThreshold);
  const physicsPerturbed = summarizePhysicsChecks(perturbed, model.residualThreshold);

  return {
    runId,
    datasetId,
    datasetLabel,
    params,
    baselineSeries,
    perturbedSeries: perturbed,
    baselineScore,
    perturbedScore,
    baselineFlagged: baselineScore >= model.scoreThreshold,
    perturbedFlagged: perturbedScore >= model.scoreThreshold,
    scoreDelta: Number((perturbedScore - baselineScore).toFixed(4)),
    physicsBaseline,
    physicsPerturbed,
    attributions,
    drift,
    windowStartIndex,
    windowEndIndex,
  };
}

export function runBenchmarkBatch(
  baselineSeries: AgcSample[],
  model: DetectorModel,
  datasetId: string,
  datasetLabel: string,
  seed = 101
): BenchmarkBatchResult {
  const patterns: PerturbationPattern[] = [
    'step_offset',
    'ramp_drift',
    'periodic_bias',
    'noise_burst',
  ];
  const levels: Array<{
    key: 'low' | 'medium' | 'high';
    label: string;
    freqAmplitudeHz: number;
    tieAmplitudeMw: number;
  }> = [
    { key: 'low', label: 'Low (±0.02 Hz / 5 MW)', freqAmplitudeHz: 0.02, tieAmplitudeMw: 5 },
    { key: 'medium', label: 'Medium (±0.06 Hz / 16 MW)', freqAmplitudeHz: 0.06, tieAmplitudeMw: 16 },
    { key: 'high', label: 'High (±0.12 Hz / 32 MW)', freqAmplitudeHz: 0.12, tieAmplitudeMw: 32 },
  ];

  const cells: BenchmarkCell[] = [];
  for (let pIdx = 0; pIdx < patterns.length; pIdx++) {
    const pattern = patterns[pIdx];
    for (let lIdx = 0; lIdx < levels.length; lIdx++) {
      const level = levels[lIdx];
      const res = evaluateStressTest(
        baselineSeries,
        model,
        {
          datasetId,
          pattern,
          channel: 'both',
          freqAmplitudeHz: level.freqAmplitudeHz,
          tieAmplitudeMw: level.tieAmplitudeMw,
          startFraction: 0.25,
          durationFraction: 0.35,
          seed: seed + pIdx * 31 + lIdx * 17,
        },
        datasetId,
        datasetLabel,
        `bench-${pIdx}-${lIdx}`
      );

      cells.push({
        pattern,
        patternLabel: PATTERN_LABELS[pattern],
        magnitudeLevel: level.key,
        magnitudeLabel: level.label,
        freqAmplitudeHz: level.freqAmplitudeHz,
        tieAmplitudeMw: level.tieAmplitudeMw,
        perturbedScore: res.perturbedScore,
        detectionFlag: res.perturbedFlagged,
        maxResidual: res.physicsPerturbed.maxResidual,
        physicsStatus: res.physicsPerturbed.status,
        spearmanRho: res.drift.spearmanRho,
        l1Shift: res.drift.l1Shift,
        top3Overlap: res.drift.top3Overlap,
        driftStatus: res.drift.status,
      });
    }
  }

  const totalRuns = cells.length;
  const detectionRatePct = Number(
    ((cells.filter((c) => c.detectionFlag).length / totalRuns) * 100).toFixed(1)
  );
  const physicsFlagRatePct = Number(
    ((cells.filter((c) => c.physicsStatus !== 'nominal').length / totalRuns) * 100).toFixed(1)
  );
  const meanSpearmanRho = Number(
    (cells.reduce((acc, c) => acc + c.spearmanRho, 0) / totalRuns).toFixed(3)
  );
  const meanL1Shift = Number(
    (cells.reduce((acc, c) => acc + c.l1Shift, 0) / totalRuns).toFixed(3)
  );

  return {
    runId: `batch-${Date.now()}`,
    datasetId,
    datasetLabel,
    executedAt: new Date().toISOString(),
    totalRuns,
    detectionRatePct,
    physicsFlagRatePct,
    meanSpearmanRho,
    meanL1Shift,
    cells,
  };
}
