# Backend Intelligence

A React/Vite and Tailwind dashboard for backend analysis and migration, backed by Express, FastAPI, MongoDB, Redis and BullMQ.

## Features

- Analyze ZIP archives containing up to 5,000 files. Reports include quality and security scores, potential bugs, function and file complexity, duplicate-block samples, module relationships, dependency checks, language and severity charts, recommendations, and downloadable PDF and JSON.
- Tree-sitter parses Python and JavaScript/TypeScript. ESLint, Pylint, Bandit and Semgrep run with trusted configurations. Reports show unavailable or timed-out tools.
- Convert up to 100 files per ZIP to Express, FastAPI and additional supported stacks. Download the generated project, report and logs. Endpoint parity and syntax checks are indicators and do not establish behavioral equivalence.
- The primary AI pool has 12 configurable slots: five Groq, three Gemini, three DeepSeek and one Ollama Qwen 2.5. OpenRouter is an optional additional slot. Analysis requests complementary reviews from available slots. Conversion distributes files across the pool with bounded concurrency and failover.
- BullMQ provides background jobs and Redis coordination. MongoDB stores job records. Local JSON and in-process queues are available for development when infrastructure is offline.
- The optional Docker sandbox checks Python and JavaScript syntax in a resource-limited container. Uploaded code is never executed.

## Select a project

After an analysis completes, use **Download PDF** for the formatted report or **JSON** for machine-readable data. The report includes the evaluation mode, tool coverage, file metrics, findings and recommendations. Static findings require review. AI code signals are low-confidence marker checks and cannot establish authorship. Dependency checks use local version rules and should be verified against current advisories. Duplicate detection samples normalized five-line blocks up to a fixed limit. Reports retain up to 2,000 findings and 1,000 resolved module relationships, with truncation indicated.

On **Analyzer** or **Converter**, choose **Browse folders** to select a local project folder in your browser’s file manager. You can also choose or drop a ZIP. The browser packages the selected folder in a background worker when you start the job. Common dependency folders, environment files, private keys and files larger than 2 MB are skipped. The selection summary shows the included file count and detected stack.

The converter uses target cards and shows configured AI slots. Starting conversion can send source code to the configured cloud providers. Set `AI_CLOUD_ENABLED=false` for local-only processing. Browsers without folder-picker support can use ZIP uploads.

## Timing and limits

The default processing budget is 40 seconds, configurable with `PROCESSING_BUDGET_SECONDS` up to 40 seconds. Upload time, queue wait, extraction and packaging can add time. Large files, slow storage, provider latency and tool startup can exceed the 30–45 second goal. The analyzer reports partial coverage when its scanning budget runs out. Unconverted files are preserved under `_migration_sources` for manual review. A successful syntax check does not verify functionality. Run project-specific tests before deployment.

## Run the project on Windows

Choose **Option A** for the easiest full setup, or **Option B** for separate development terminals. Run commands in PowerShell. The project folder is `C:\Laxman\R-Mini-Project\backend-intelligence`.

### Option A — Docker (recommended)

Open one terminal in the project root.

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence
# Only if .env does not already exist
if (!(Test-Path .env)) { Copy-Item .env.example .env }
docker compose up --build -d
docker compose exec ollama ollama pull qwen2.5:3b
docker compose ps
```

Open http://localhost:3000. The API is at http://localhost:3101/health. Configure keys in **Settings** and select **Test Provider Pool**. The first model download can take several minutes and uses several GB of disk space.

`docker compose logs -f` follows logs. Use Ctrl+C to stop following logs. To stop the stack, run `docker compose down` from the project root. Data volumes remain intact.

Host ports can be changed in `.env` with `API_HOST_PORT`, `FRONTEND_HOST_PORT`, `MONGO_HOST_PORT`, `REDIS_HOST_PORT` and `OLLAMA_HOST_PORT`. Rebuild the frontend after changing API or frontend ports.

### Option B — Separate terminals

Install Node.js 22+, Python 3.12 and Docker Desktop. Use the existing `.env`, or copy `.env.example` to `.env` if it is missing. Run this one-time installation from the project root.

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm ci
cd ai-service
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
cd ..\frontend
npm ci
```

Then open the following terminals. Keep each running.

**Terminal 1 — Infrastructure**  
Folder `backend-intelligence` · file `docker-compose.yml`

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence
docker compose up -d mongodb redis ollama
docker compose exec ollama ollama pull qwen2.5:3b
```

**Terminal 2 — FastAPI**  
Folder `ai-service` · file `app/main.py`

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence\ai-service
$env:OLLAMA_BASE_URL = "http://127.0.0.1:11436"
.\venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Terminal 3 — Express API**  
Folder `backend-intelligence` · file `backend/src/server.js`

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence
$env:MONGODB_URI = "mongodb://127.0.0.1:27019/backend_intelligence"
$env:REDIS_HOST = "127.0.0.1"
$env:REDIS_PORT = "6380"
$env:OLLAMA_BASE_URL = "http://127.0.0.1:11436"
npm run dev
```

**Terminal 4 — React frontend**  
Folder `frontend` · file `src/main.jsx`

```powershell
cd C:\Laxman\R-Mini-Project\backend-intelligence\frontend
npm run dev
```

Open http://localhost:3000. Check http://localhost:3100/health and http://localhost:8000/health if needed. Press Ctrl+C in terminals 2–4 to stop development servers. Run `docker compose stop mongodb redis ollama` from the project root to stop infrastructure.

The separate-terminal setup uses the default host ports above. If you change them in `.env`, update the matching terminal variables. Semgrep and the isolated syntax sandbox are included in Option A. Local Semgrep can be installed on a supported platform with `pip install -r ai-service/requirements-tools.txt`. Local sandbox validation requires a reachable `SANDBOX_URL`.

## Verification

```powershell
cd ai-service
.\venv\Scripts\python.exe -m unittest discover -s tests -v
.\venv\Scripts\python.exe -m tests.benchmark
cd ..
.\ai-service\venv\Scripts\python.exe scripts/smoke.py
npm --prefix frontend run lint
npm --prefix frontend run build
```

The smoke test starts temporary local services with AI disabled. The benchmark uses 5,000 small synthetic files with AI mocked. Neither proves production latency. Provider connectivity can be checked from Settings. Cloud calls can incur charges.

## Security and deployment

ZIP extraction rejects traversal, duplicate paths, symlinks and oversized archives. Environment files and common private-key files are excluded. Conversion can send source code to configured cloud providers. Set `AI_CLOUD_ENABLED=false` for local-only processing, and `AI_LOCAL_ENABLED=false` to disable Ollama. Check uploads for embedded secrets before using cloud models. Settings files contain credentials and must be protected.

The application is intended for trusted local use. It has no user authentication or tenant isolation. Add authentication, authorization, TLS, rate limits, isolated workers and private service networking before exposing it to other users. Keep the FastAPI and sandbox endpoints private. Never run generated code without reviewing it.
