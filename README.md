# Crosswire

Offline research dashboard for Automatic Generation Control (AGC) telemetry, explanation robustness, CSV ingestion, and physics-consistency monitoring.

**Safety scope:** All perturbations are bounded, fixed-pattern stress tests executed inside an isolated simulator or uploaded research dataset. No SCADA, PMU, or control-network connectivity or adaptive defense-evasion optimizer is included.

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:3000` (port is configurable via `API_PORT`). Run unit tests with `npm test`.

## Datasets

Crosswire includes deterministic synthetic fallback data for both NESO-style AGC frequency telemetry and MSU/ORNL-style PMU relay measurements (`R1`–`R4`).

- **NESO CSVs:** Upload via the **Datasets** view with `kind=neso`. Files require an `f` or `frequency` column in Hz; values are converted relative to 50 Hz and resampled to a uniform grid.
- **MSU/ORNL PMU CSVs:** Upload via the **Datasets** view with `kind=pmu`. Numeric PMU columns and an optional `marker` column are parsed automatically; relay prefixes `R1`–`R4` are grouped automatically.

Do not redistribute downloaded datasets unless permitted by their license. Uploaded CSV files are stored inside `UPLOAD_DIR` (`backend/uploads/` by default) and ignored by Git.

## API

- `GET /api/health`
- `POST /api/train`
- `POST /api/attack/run`
- `POST /api/benchmark/batch`
- `GET /api/datasets`
- `GET /api/datasets/:id`
- `POST /api/datasets/upload` (multipart `kind=neso|pmu`, CSV-only, size-limited)
- `DELETE /api/datasets/:id`
- `POST /api/pmu/deceive`

## Security

`.env` and `.env.*` (except `.env.example`) are ignored by Git. Keep credentials, local configuration, and private datasets out of source control. CORS is restricted to `CORS_ORIGINS` (same-origin requests allowed). Uploads are CSV-only, size-limited by `MAX_UPLOAD_MB`, renamed safely, and confined inside `UPLOAD_DIR`. This research prototype is not certified for operational grid control.
