import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  BIAS_FACTOR_MW_PER_HZ,
  MAX_FREQ_AMPLITUDE_HZ,
  MAX_TIE_AMPLITUDE_MW,
  applyBoundedPerturbation,
  buildAgcSeriesFromDeltaFreq,
  generateSyntheticFrequencyHz,
  summarizePhysicsChecks,
} from './physics';
import {
  computeSpearmanRankCorrelation,
  evaluateStressTest,
  runBenchmarkBatch,
  trainBaselineModel,
} from './attribution';
import {
  generateSyntheticPmuDataset,
  parseNesoCsv,
  parsePmuCsv,
  runPmuStressTest,
} from './csvParsers';
import {
  isAllowedCsvFilename,
  looksLikeTextCsv,
  parseCorsAllowlist,
  resolveSafeUploadPath,
} from './security';

test('AGC series preserves ACE linear equation ACE = B * deltaF + tieLine', () => {
  const df = generateSyntheticFrequencyHz(60, 42);
  const series = buildAgcSeriesFromDeltaFreq(df);
  assert.equal(series.length, 60);
  for (const s of series) {
    const expected = BIAS_FACTOR_MW_PER_HZ * s.deltaFreqHz + s.tieLineMw;
    assert.ok(Math.abs(s.aceMw - expected) < 0.01);
  }
});

test('Perturbation engine clamps amplitudes to safe research bounds', () => {
  const base = buildAgcSeriesFromDeltaFreq(generateSyntheticFrequencyHz(80, 12));
  const { params, perturbed } = applyBoundedPerturbation(base, {
    pattern: 'step_offset',
    channel: 'both',
    freqAmplitudeHz: 99,
    tieAmplitudeMw: 999,
    startFraction: 0.2,
    durationFraction: 0.3,
  });

  assert.equal(params.freqAmplitudeHz, MAX_FREQ_AMPLITUDE_HZ);
  assert.equal(params.tieAmplitudeMw, MAX_TIE_AMPLITUDE_MW);
  const maxFreqOff = Math.max(...perturbed.map((p) => Math.abs(p.freqOffsetHz)));
  const maxTieOff = Math.max(...perturbed.map((p) => Math.abs(p.tieOffsetMw)));
  assert.ok(maxFreqOff <= MAX_FREQ_AMPLITUDE_HZ + 1e-6);
  assert.ok(maxTieOff <= MAX_TIE_AMPLITUDE_MW + 1e-6);
});

test('Model training, attribution drift, and batch benchmark run deterministically', () => {
  const base = buildAgcSeriesFromDeltaFreq(generateSyntheticFrequencyHz(120, 42));
  const model = trainBaselineModel(base, 'synthetic-neso', 17);
  assert.ok(model.metrics.rocAuc >= 0.7);
  assert.ok(model.residualThreshold > 0);

  const stress = evaluateStressTest(
    base,
    model,
    {
      pattern: 'ramp_drift',
      channel: 'both',
      freqAmplitudeHz: 0.08,
      tieAmplitudeMw: 22,
      startFraction: 0.25,
      durationFraction: 0.35,
      seed: 9,
    },
    'synthetic-neso',
    'Synthetic NESO'
  );

  assert.equal(stress.attributions.length, 8);
  assert.ok(stress.perturbedScore >= stress.baselineScore);
  assert.ok(stress.physicsPerturbed.maxResidual >= stress.physicsBaseline.maxResidual);
  assert.ok(stress.drift.spearmanRho >= -1 && stress.drift.spearmanRho <= 1);

  const batch = runBenchmarkBatch(base, model, 'synthetic-neso', 'Synthetic NESO', 101);
  assert.equal(batch.totalRuns, 12);
  assert.ok(batch.detectionRatePct >= 0 && batch.detectionRatePct <= 100);
});

test('Spearman rank correlation detects identical and reversed attribution rankings', () => {
  assert.equal(computeSpearmanRankCorrelation([5, 4, 3, 2, 1], [10, 8, 6, 4, 2]), 1);
  assert.equal(computeSpearmanRankCorrelation([5, 4, 3, 2, 1], [1, 2, 3, 4, 5]), -1);
});

test('Physics consistency summary flags high step perturbations', () => {
  const base = buildAgcSeriesFromDeltaFreq(generateSyntheticFrequencyHz(90, 5));
  const { perturbed } = applyBoundedPerturbation(base, {
    pattern: 'step_offset',
    channel: 'both',
    freqAmplitudeHz: 0.14,
    tieAmplitudeMw: 35,
    startFraction: 0.25,
    durationFraction: 0.35,
  });
  const baseSummary = summarizePhysicsChecks(base, 0.75);
  const pertSummary = summarizePhysicsChecks(perturbed, 0.75);
  assert.equal(pertSummary.status, 'exceeded');
  assert.ok(pertSummary.violationCount > baseSummary.violationCount);
});

test('NESO CSV parser converts Hz relative to 50 Hz and resamples cleanly', () => {
  const rows = ['dtm,f'];
  for (let i = 0; i < 20; i++) {
    rows.push(`2026-01-01T00:00:${String(i).padStart(2, '0')}Z,${(50 + i * 0.002).toFixed(4)}`);
  }
  const parsed = parseNesoCsv(rows.join('\n'), 120);
  assert.equal(parsed.frequencyColumn, 'f');
  assert.equal(parsed.rawRowCount, 20);
  assert.equal(parsed.deltaFreqSeries.length, 120);
  assert.ok(Math.abs(parsed.deltaFreqSeries[0] - 0) < 1e-4);
  assert.ok(Math.abs(parsed.deltaFreqSeries[119] - 0.038) < 1e-4);
});

test('MSU/ORNL PMU CSV parser groups R1-R4 relay prefixes and marker column', () => {
  const header = 'R1-PA1:VH,R1-F:HZ,R2-PA1:VH,R3-PM1:V,R4-PA1:VH,marker';
  const lines = [header];
  for (let i = 0; i < 16; i++) {
    lines.push(
      `${(120 + Math.sin(i)).toFixed(2)},${(50 + i * 0.001).toFixed(4)},${(119 + Math.cos(i)).toFixed(2)},${(121 + i * 0.1).toFixed(2)},${(122 - i * 0.05).toFixed(2)},${i % 2 === 0 ? 'Natural' : 'Attack'}`
    );
  }
  const pmu = parsePmuCsv(lines.join('\n'), 48);
  assert.equal(pmu.summary.hasMarkerColumn, true);
  assert.deepEqual(pmu.summary.markerValues.sort(), ['Attack', 'Natural']);
  assert.equal(pmu.summary.relays.find((r) => r.relayId === 'R1')?.columns.length, 2);
  assert.equal(pmu.relaySeries.R1.length, 48);

  const stress = runPmuStressTest(pmu, 'pmu-1', 'PMU 1', {
    pattern: 'step_offset',
    amplitudeSigma: 1.2,
    targetRelay: 'R2',
  });
  const r2 = stress.relays.find((r) => r.relayId === 'R2');
  const r3 = stress.relays.find((r) => r.relayId === 'R3');
  assert.ok(r2 && r3 && r2.residualShift > r3.residualShift);
});

test('Synthetic PMU generator produces 4 balanced relay channels', () => {
  const synth = generateSyntheticPmuDataset(88, 64);
  assert.equal(synth.relaySeries.R1.length, 64);
  assert.equal(synth.summary.relays.length, 4);
});

test('Security helpers reject path traversal, non-CSV filenames, and wildcard CORS', () => {
  const base = path.resolve('backend/uploads');
  const safe = resolveSafeUploadPath(base, 'dataset-123.csv');
  assert.ok(safe.startsWith(base + path.sep));
  assert.throws(() => resolveSafeUploadPath(base, '../.env'));
  assert.throws(() => resolveSafeUploadPath(base, 'sub/file.csv'));
  assert.equal(isAllowedCsvFilename('neso.csv'), true);
  assert.equal(isAllowedCsvFilename('payload.exe'), false);
  assert.equal(looksLikeTextCsv('f,dtm\n50.0,2026-01-01'), true);
  assert.equal(looksLikeTextCsv('binary\0data'), false);
  assert.deepEqual(parseCorsAllowlist('http://localhost:3000, *, https://example.org/'), [
    'http://localhost:3000',
    'https://example.org',
  ]);
});
