export type PerturbationPattern =
  | 'step_offset'
  | 'ramp_drift'
  | 'periodic_bias'
  | 'noise_burst';

export type TargetChannel = 'deltaFreq' | 'tieLineMw' | 'both';

export type DatasetKind = 'neso' | 'pmu';

export type ConsistencyStatus = 'nominal' | 'drift' | 'exceeded';

export interface AgcSample {
  /** Sample index (0..N-1) */
  t: number;
  /** Seconds elapsed */
  timeSec: number;
  /** Frequency deviation relative to 50.000 Hz (in Hz) */
  deltaFreqHz: number;
  /** Tie-line power flow deviation (in MW) */
  tieLineMw: number;
  /** Area Control Error = B * deltaFreqHz + tieLineMw (in MW) */
  aceMw: number;
  /** AGC governor control command (in MW) */
  agcCmdMw: number;
  /** Turbine mechanical power response (in MW) */
  mechPowerMw: number;
  /** Expected frequency deviation from discrete swing model (in Hz) */
  swingExpectedDeltaFreqHz: number;
  /** Physics consistency residual (normalized dimensionless magnitude) */
  physicsResidual: number;
  /** Rate of change of frequency (Hz/s) */
  rocofHzPerSec: number;
  /** True perturbation magnitude injected on frequency channel (Hz) */
  freqOffsetHz: number;
  /** True perturbation magnitude injected on tie-line channel (MW) */
  tieOffsetMw: number;
}

export interface StressTestParams {
  datasetId?: string;
  pattern: PerturbationPattern;
  channel: TargetChannel;
  /** Bounded frequency offset amplitude in Hz (0..0.18) */
  freqAmplitudeHz: number;
  /** Bounded tie-line offset amplitude in MW (0..45) */
  tieAmplitudeMw: number;
  /** Normalized window start index fraction (0.1..0.7) */
  startFraction: number;
  /** Normalized window duration fraction (0.1..0.5) */
  durationFraction: number;
  /** Deterministic seed for reproducible noise bursts */
  seed: number;
}

export interface FeatureVector {
  meanAbsAce: number;
  maxAbsDeltaFreq: number;
  aceSlopeRms: number;
  swingResidualMean: number;
  swingResidualMax: number;
  rocofPeak: number;
  freqTieCorrGap: number;
  agcLagError: number;
}

export interface FeatureAttribution {
  key: keyof FeatureVector;
  label: string;
  unit: string;
  baselineValue: number;
  perturbedValue: number;
  baselineContribution: number;
  perturbedContribution: number;
  deltaContribution: number;
  baselineSharePct: number;
  perturbedSharePct: number;
  baselineRank: number;
  perturbedRank: number;
}

export interface ExplanationDriftMetrics {
  spearmanRho: number;
  top3Overlap: number;
  l1Shift: number;
  cosineSimilarity: number;
  meanAbsRankChange: number;
  status: ConsistencyStatus;
}

export interface PhysicsCheckSummary {
  maxResidual: number;
  meanResidual: number;
  residualThreshold: number;
  violationCount: number;
  violationRatePct: number;
  aceLinearityErrorMw: number;
  maxRocofHzPerSec: number;
  status: ConsistencyStatus;
  checks: Array<{
    name: string;
    observed: number;
    limit: number;
    unit: string;
    status: ConsistencyStatus;
  }>;
}

export interface DetectorModel {
  trainedAt: string;
  datasetId: string;
  featureKeys: Array<keyof FeatureVector>;
  means: Record<keyof FeatureVector, number>;
  stds: Record<keyof FeatureVector, number>;
  weights: Record<keyof FeatureVector, number>;
  bias: number;
  residualThreshold: number;
  scoreThreshold: number;
  metrics: {
    accuracy: number;
    precision: number;
    recall: number;
    f1: number;
    rocAuc: number;
    trainingSamples: number;
  };
}

export interface StressTestResult {
  runId: string;
  datasetId: string;
  datasetLabel: string;
  params: StressTestParams;
  baselineSeries: AgcSample[];
  perturbedSeries: AgcSample[];
  baselineScore: number;
  perturbedScore: number;
  baselineFlagged: boolean;
  perturbedFlagged: boolean;
  scoreDelta: number;
  physicsBaseline: PhysicsCheckSummary;
  physicsPerturbed: PhysicsCheckSummary;
  attributions: FeatureAttribution[];
  drift: ExplanationDriftMetrics;
  windowStartIndex: number;
  windowEndIndex: number;
}

export interface BenchmarkCell {
  pattern: PerturbationPattern;
  patternLabel: string;
  magnitudeLevel: 'low' | 'medium' | 'high';
  magnitudeLabel: string;
  freqAmplitudeHz: number;
  tieAmplitudeMw: number;
  perturbedScore: number;
  detectionFlag: boolean;
  maxResidual: number;
  physicsStatus: ConsistencyStatus;
  spearmanRho: number;
  l1Shift: number;
  top3Overlap: number;
  driftStatus: ConsistencyStatus;
}

export interface BenchmarkBatchResult {
  runId: string;
  datasetId: string;
  datasetLabel: string;
  executedAt: string;
  totalRuns: number;
  detectionRatePct: number;
  physicsFlagRatePct: number;
  meanSpearmanRho: number;
  meanL1Shift: number;
  cells: BenchmarkCell[];
}

export interface PmuRelayStats {
  relayId: 'R1' | 'R2' | 'R3' | 'R4';
  columnCount: number;
  columns: string[];
  baselineMean: number;
  baselineStd: number;
  perturbedMean: number;
  residualShift: number;
  correlationDrop: number;
  status: ConsistencyStatus;
}

export interface PmuDatasetSummary {
  rowCount: number;
  numericColumnCount: number;
  hasMarkerColumn: boolean;
  markerValues: string[];
  relays: Array<{
    relayId: 'R1' | 'R2' | 'R3' | 'R4';
    columns: string[];
    sampleMean: number;
    sampleStd: number;
  }>;
  unassignedColumns: string[];
  previewRows: Array<Record<string, number | string>>;
}

export interface PmuStressResult {
  runId: string;
  datasetId: string;
  datasetLabel: string;
  pattern: PerturbationPattern;
  amplitudeSigma: number;
  targetRelay: 'R1' | 'R2' | 'R3' | 'R4' | 'all';
  baselineAnomalyScore: number;
  perturbedAnomalyScore: number;
  consistencyStatus: ConsistencyStatus;
  relays: PmuRelayStats[];
  timeSeries: Array<{
    idx: number;
    r1: number;
    r2: number;
    r3: number;
    r4: number;
    r1Perturbed: number;
    r2Perturbed: number;
    r3Perturbed: number;
    r4Perturbed: number;
  }>;
}

export interface DatasetMetadata {
  id: string;
  name: string;
  kind: DatasetKind;
  source: 'synthetic' | 'upload';
  uploadedAt: string;
  rowCount: number;
  resampledCount: number;
  sampleIntervalSec: number;
  notes: string;
  sizeBytes?: number;
  pmuSummary?: PmuDatasetSummary;
}
