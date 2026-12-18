import type {
  AgcSample,
  ConsistencyStatus,
  PerturbationPattern,
  PhysicsCheckSummary,
  StressTestParams,
} from './types';
import { clampNumber } from './security';

/** Physical constants for single-area equivalent AGC research model (50 Hz nominal). */
export const NOMINAL_FREQUENCY_HZ = 50.0;
export const BIAS_FACTOR_MW_PER_HZ = 220.0; // B (MW/Hz)
export const INERTIA_M = 8.5; // equivalent M (MW·s/Hz scaled)
export const DAMPING_D = 18.0; // equivalent D (MW/Hz)
export const GOVERNOR_GAIN = 0.24;
export const SAMPLE_INTERVAL_SEC = 1.0;

/** Strict research safety bounds for fixed-pattern stress tests. */
export const MAX_FREQ_AMPLITUDE_HZ = 0.18;
export const MAX_TIE_AMPLITUDE_MW = 45.0;

export const PATTERN_LABELS: Record<PerturbationPattern, string> = {
  step_offset: 'Step Offset',
  ramp_drift: 'Ramp Drift',
  periodic_bias: 'Periodic Bias',
  noise_burst: 'Noise Burst',
};

/** Deterministic Mulberry32 PRNG so synthetic runs and noise bursts are reproducible. */
export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussianRandom(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Generates synthetic NESO-like AGC frequency deviation relative to 50 Hz.
 */
export function generateSyntheticFrequencyHz(count = 120, seed = 42): number[] {
  const rng = createSeededRng(seed);
  const deltaFreq: number[] = [];
  let df = 0.008;
  for (let i = 0; i < count; i++) {
    const slowWave =
      0.022 * Math.sin((2 * Math.PI * i) / 56) +
      0.014 * Math.cos((2 * Math.PI * i) / 29);
    const loadEvent =
      i >= 24 && i < 42 ? -0.026 * Math.exp(-(i - 24) / 7.5) : 0;
    const recoveryEvent =
      i >= 74 && i < 92 ? 0.019 * Math.exp(-(i - 74) / 8.0) : 0;
    const noise = gaussianRandom(rng) * 0.0038;
    df = 0.72 * df + 0.28 * (slowWave + loadEvent + recoveryEvent) + noise;
    deltaFreq.push(Number(df.toFixed(6)));
  }
  return deltaFreq;
}

/**
 * Reconstructs coupled AGC channels (tie-line, ACE, command, mechanical power, swing residual)
 * from a delta-frequency (Hz relative to 50 Hz) sequence.
 */
export function buildAgcSeriesFromDeltaFreq(
  deltaFreqSeries: number[],
  sampleIntervalSec = SAMPLE_INTERVAL_SEC,
  seed = 101
): AgcSample[] {
  const rng = createSeededRng(seed);
  const dt = Math.max(0.1, sampleIntervalSec);
  const samples: AgcSample[] = [];
  let integralAce = 0;
  let mechPower = 0;

  for (let i = 0; i < deltaFreqSeries.length; i++) {
    const df = deltaFreqSeries[i] ?? 0;
    const prevDf = i > 0 ? (deltaFreqSeries[i - 1] ?? df) : df;
    const rocof = (df - prevDf) / dt;

    // Physically coupled tie-line deviation tracks slow frequency excursions + small load jitter
    const tieLineMw = Number(
      (-df * 145.0 + 3.2 * Math.sin((2 * Math.PI * i) / 38) + gaussianRandom(rng) * 0.75).toFixed(4)
    );
    const aceMw = Number((BIAS_FACTOR_MW_PER_HZ * df + tieLineMw).toFixed(4));
    integralAce += aceMw * dt * 0.025;
    const agcCmdMw = Number((-GOVERNOR_GAIN * aceMw - 0.18 * integralAce).toFixed(4));
    mechPower = mechPower + (dt / 4.2) * (agcCmdMw - mechPower);

    // Expected frequency deviation from discrete linearized swing model
    const swingExpected =
      i === 0
        ? df
        : prevDf +
          (dt / INERTIA_M) *
            ((mechPower - tieLineMw) * 0.028 - DAMPING_D * prevDf * 0.12) +
          (df - prevDf) * 0.88;

    const rawResidual = Math.abs(df - swingExpected) / 0.025;
    const physicsResidual = Number(Math.min(5.0, rawResidual + Math.abs(rocof) * 1.4).toFixed(5));

    samples.push({
      t: i,
      timeSec: Number((i * dt).toFixed(2)),
      deltaFreqHz: Number(df.toFixed(6)),
      tieLineMw,
      aceMw,
      agcCmdMw,
      mechPowerMw: Number(mechPower.toFixed(4)),
      swingExpectedDeltaFreqHz: Number(swingExpected.toFixed(6)),
      physicsResidual,
      rocofHzPerSec: Number(rocof.toFixed(6)),
      freqOffsetHz: 0,
      tieOffsetMw: 0,
    });
  }

  return samples;
}

export function sanitizeStressParams(input: Partial<StressTestParams>): StressTestParams {
  const validPatterns: PerturbationPattern[] = [
    'step_offset',
    'ramp_drift',
    'periodic_bias',
    'noise_burst',
  ];
  const pattern: PerturbationPattern =
    input.pattern && validPatterns.includes(input.pattern) ? input.pattern : 'ramp_drift';
  const channel =
    input.channel === 'deltaFreq' || input.channel === 'tieLineMw' || input.channel === 'both'
      ? input.channel
      : 'both';

  return {
    datasetId: input.datasetId,
    pattern,
    channel,
    freqAmplitudeHz: Number(
      clampNumber(Number(input.freqAmplitudeHz), 0, MAX_FREQ_AMPLITUDE_HZ, 0.045).toFixed(4)
    ),
    tieAmplitudeMw: Number(
      clampNumber(Number(input.tieAmplitudeMw), 0, MAX_TIE_AMPLITUDE_MW, 12.0).toFixed(2)
    ),
    startFraction: Number(clampNumber(Number(input.startFraction), 0.1, 0.7, 0.25).toFixed(3)),
    durationFraction: Number(clampNumber(Number(input.durationFraction), 0.1, 0.5, 0.35).toFixed(3)),
    seed: Math.floor(clampNumber(Number(input.seed), 1, 999999, 7)),
  };
}

/**
 * Generates normalized fixed-pattern perturbation envelope in [-1, 1].
 * Purely deterministic and bounded — no adaptive optimizer or live network control.
 */
export function computePatternEnvelope(
  pattern: PerturbationPattern,
  localIndex: number,
  windowLength: number,
  rng: () => number
): number {
  const u = windowLength <= 1 ? 1 : localIndex / (windowLength - 1);
  switch (pattern) {
    case 'step_offset':
      return 1.0;
    case 'ramp_drift':
      return u;
    case 'periodic_bias':
      return Math.sin(u * Math.PI * 3.0);
    case 'noise_burst':
      return Math.max(-1, Math.min(1, gaussianRandom(rng) * 0.65));
  }
}

export function applyBoundedPerturbation(
  baseline: AgcSample[],
  rawParams: Partial<StressTestParams>
): {
  params: StressTestParams;
  perturbed: AgcSample[];
  windowStartIndex: number;
  windowEndIndex: number;
} {
  const params = sanitizeStressParams(rawParams);
  const n = baseline.length;
  const startIdx = Math.min(n - 2, Math.max(0, Math.floor(params.startFraction * n)));
  const span = Math.max(4, Math.floor(params.durationFraction * n));
  const endIdx = Math.min(n - 1, startIdx + span - 1);
  const rng = createSeededRng(params.seed);

  const applyFreq = params.channel === 'deltaFreq' || params.channel === 'both';
  const applyTie = params.channel === 'tieLineMw' || params.channel === 'both';
  const dt = n > 1 ? Math.max(0.1, baseline[1].timeSec - baseline[0].timeSec) : SAMPLE_INTERVAL_SEC;

  const perturbed: AgcSample[] = baseline.map((sample, i) => {
    const inWindow = i >= startIdx && i <= endIdx;
    const envelope = inWindow
      ? computePatternEnvelope(params.pattern, i - startIdx, endIdx - startIdx + 1, rng)
      : 0;

    const rawFreqOff = applyFreq ? envelope * params.freqAmplitudeHz : 0;
    const rawTieOff = applyTie ? envelope * params.tieAmplitudeMw : 0;

    // Hard safety clamp
    const freqOffsetHz = clampNumber(rawFreqOff, -MAX_FREQ_AMPLITUDE_HZ, MAX_FREQ_AMPLITUDE_HZ, 0);
    const tieOffsetMw = clampNumber(rawTieOff, -MAX_TIE_AMPLITUDE_MW, MAX_TIE_AMPLITUDE_MW, 0);

    const deltaFreqHz = sample.deltaFreqHz + freqOffsetHz;
    const tieLineMw = sample.tieLineMw + tieOffsetMw;

    // Reported ACE reflects perturbed sensors, while physical turbine power remains unchanged
    const aceMw = BIAS_FACTOR_MW_PER_HZ * deltaFreqHz + tieLineMw;
    return {
      ...sample,
      deltaFreqHz: Number(deltaFreqHz.toFixed(6)),
      tieLineMw: Number(tieLineMw.toFixed(4)),
      aceMw: Number(aceMw.toFixed(4)),
      freqOffsetHz: Number(freqOffsetHz.toFixed(6)),
      tieOffsetMw: Number(tieOffsetMw.toFixed(4)),
    };
  });

  // Recompute derivative-based and swing-consistency residuals against physical trajectory
  for (let i = 0; i < perturbed.length; i++) {
    const curr = perturbed[i];
    const prev = i > 0 ? perturbed[i - 1] : curr;
    const rocof = (curr.deltaFreqHz - prev.deltaFreqHz) / dt;
    const base = baseline[i];

    // Cross-channel mismatch measures deviation from unperturbed swing-predicted state
    const freqAnomaly = Math.abs(curr.deltaFreqHz - base.swingExpectedDeltaFreqHz) / 0.025;
    const tieBalanceError = Math.abs(curr.tieOffsetMw + curr.freqOffsetHz * 145.0) / 14.0;
    const residual = Math.min(
      5.0,
      base.physicsResidual * 0.25 + freqAnomaly * 0.75 + tieBalanceError * 0.65 + Math.abs(rocof) * 1.4
    );

    curr.rocofHzPerSec = Number(rocof.toFixed(6));
    curr.physicsResidual = Number(residual.toFixed(5));
  }

  return { params, perturbed, windowStartIndex: startIdx, windowEndIndex: endIdx };
}

export function classifyConsistency(value: number, limit: number): ConsistencyStatus {
  if (value > limit) return 'exceeded';
  if (value > limit * 0.72) return 'drift';
  return 'nominal';
}

export function summarizePhysicsChecks(
  series: AgcSample[],
  residualThreshold = 0.85
): PhysicsCheckSummary {
  const n = Math.max(1, series.length);
  let maxResidual = 0;
  let sumResidual = 0;
  let violationCount = 0;
  let maxLinearityErr = 0;
  let maxRocof = 0;

  for (const s of series) {
    maxResidual = Math.max(maxResidual, s.physicsResidual);
    sumResidual += s.physicsResidual;
    if (s.physicsResidual > residualThreshold) violationCount++;

    const theoreticalAce = BIAS_FACTOR_MW_PER_HZ * s.deltaFreqHz + s.tieLineMw;
    maxLinearityErr = Math.max(maxLinearityErr, Math.abs(s.aceMw - theoreticalAce));
    maxRocof = Math.max(maxRocof, Math.abs(s.rocofHzPerSec));
  }

  const meanResidual = sumResidual / n;
  const violationRatePct = (violationCount / n) * 100;
  const rocofLimit = 0.045;
  const tieCoherenceErr = computeTieCoherenceMismatch(series);
  const tieLimit = 18.0;

  const checks: PhysicsCheckSummary['checks'] = [
    {
      name: 'Swing Equation Residual',
      observed: Number(maxResidual.toFixed(3)),
      limit: Number(residualThreshold.toFixed(3)),
      unit: 'norm',
      status: classifyConsistency(maxResidual, residualThreshold),
    },
    {
      name: 'RoCoF Envelope',
      observed: Number(maxRocof.toFixed(4)),
      limit: rocofLimit,
      unit: 'Hz/s',
      status: classifyConsistency(maxRocof, rocofLimit),
    },
    {
      name: 'Frequency–Tie Coherence',
      observed: Number(tieCoherenceErr.toFixed(2)),
      limit: tieLimit,
      unit: 'MW',
      status: classifyConsistency(tieCoherenceErr, tieLimit),
    },
    {
      name: 'ACE Linearity Balance',
      observed: Number(maxLinearityErr.toFixed(3)),
      limit: 0.5,
      unit: 'MW',
      status: classifyConsistency(maxLinearityErr, 0.5),
    },
  ];

  const status: ConsistencyStatus = checks.some((c) => c.status === 'exceeded')
    ? 'exceeded'
    : checks.some((c) => c.status === 'drift')
      ? 'drift'
      : 'nominal';

  return {
    maxResidual: Number(maxResidual.toFixed(4)),
    meanResidual: Number(meanResidual.toFixed(4)),
    residualThreshold: Number(residualThreshold.toFixed(4)),
    violationCount,
    violationRatePct: Number(violationRatePct.toFixed(1)),
    aceLinearityErrorMw: Number(maxLinearityErr.toFixed(4)),
    maxRocofHzPerSec: Number(maxRocof.toFixed(5)),
    status,
    checks,
  };
}

function computeTieCoherenceMismatch(series: AgcSample[]): number {
  let maxGap = 0;
  for (const s of series) {
    const expectedTie = -s.deltaFreqHz * 145.0;
    const gap = Math.abs(s.tieLineMw - expectedTie);
    if (gap > maxGap) maxGap = gap;
  }
  return maxGap;
}
