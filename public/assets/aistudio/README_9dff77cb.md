# ShapShift (ED-FDIA)

Offline research dashboard for AGC telemetry, explanation robustness, CSV ingestion and physics-consistency monitoring.

**Safety scope:** all perturbations are bounded, fixed-pattern stress tests in an isolated simulator or uploaded research dataset. No SCADA/PMU/control-network connectivity or adaptive defense-evasion optimizer is included.

## Run locally

Backend (Python 3.11+):
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r backend/requirements.txt
cp .env.example .env
uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```
Frontend (Node 20+), in another terminal:
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173; API docs at http://127.0.0.1:8000/docs.

## Datasets
The app has synthetic fallback data. Put NESO CSVs in `backend/data/neso/` or upload via the UI. NESO files need an `f`/`frequency` column in Hz; values are converted relative to 50 Hz and resampled. Upload MSU/ORNL CSVs with numeric PMU columns and optional `marker`; relay prefixes `R1`–`R4` are grouped automatically. PNNL GridSTAGE schemas vary; adapt `backend/data/loaders.py` for the specific export.

Do not redistribute downloaded datasets unless permitted by their license. Uploads are stored in `backend/uploads/`.

## API
`GET /api/health`, `POST /api/train`, `POST /api/attack/run`, `POST /api/benchmark/batch`, `POST /api/datasets/upload` (multipart `kind=neso|pmu`), `POST /api/pmu/deceive`.

## Security
`.env` is ignored by Git; `.env.example` contains placeholders only. Keep credentials and private data out of source control. CORS is configurable. Uploads are CSV-only and size-limited. Before multi-user deployment add authentication, TLS, rate limits, audit logging and hardened storage. This prototype is not certified for operational grid control.

## Tests
Run `pytest -q` from the repository root.
