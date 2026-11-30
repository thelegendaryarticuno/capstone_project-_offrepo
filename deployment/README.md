# deployment/

```
                 host :8080
                     │
              ┌──────┴───────┐   sprpa-net (private Docker network)
              │ sprpa-nginx  │───────────────────────────────────────┐
              └──┬────────┬──┘                                       │
        /        │        │ /api/*                     /ml/health    │
   ┌─────────────┴┐   ┌───┴──────────────┐  REST + key  ┌───────────┴─┐
   │sprpa-frontend│   │  sprpa-backend   │─────────────▶│  sprpa-ml   │
   │ nginx + SPA  │   │ Express + SQLite │              │  FastAPI    │
   └──────────────┘   └───┬──────────────┘              └─────────────┘
                          └─ volume sprpa-data:/data (sprpa.db)
```

| File | Purpose |
|---|---|
| `Dockerfile.frontend` | Vite build → static files on nginx. Firebase web config passed as a BuildKit secret |
| `Dockerfile.backend` | Express API. `--target test` is the level 2 test image; service account is injected only at run time |
| `Dockerfile.ml` | FastAPI ML service. `--target test` is the level 1 test image; copies `models/` into the image |
| `Dockerfile.e2e` | Level 3 test runner (pytest + Selenium client) |
| `Dockerfile.nginx` | Gateway image with `nginx/gateway.conf` |
| `nginx/gateway.conf` | Routes `/` → frontend, `/api/` → backend, `/ml/health` → ML; other `/ml/*` blocked |
| `nginx/frontend.conf` | SPA fallback + long cache for hashed assets |
| `../scripts/fetch-models.ps1` | Downloads the 3 model files from the `models-v1.0.0` release and checks SHA-256 |
| `Jenkinsfile` | Preflight → models → test levels 1, 2, 3 → deploy → smoke test → automatic rollback |
| `../scripts/test.ps1` | Runs one test level in Docker (see `../tests/README.md`) |

## Jenkins

Job **`sprpa-pipeline`** (Pipeline from SCM, script path `deployment/Jenkinsfile`)
fetches **only `master`** (refspec `+refs/heads/master`) and polls it every ~2 minutes.
Pushes to `development`, `naman`, `manav`, `rishabh` and `anupam` are never fetched, so they never build.
Stages: preflight → fetch models (cached in `C:\ProgramData\Jenkins\sprpa-models-cache`) →
**Level 1** ML tests → **Level 2** backend API tests → **Level 3** Selenium frontend tests on a throwaway
copy of the stack (builds the release images) → deploy → smoke test.
JUnit results appear under *Test Result*; reports and screenshots are archived as build artifacts.
Flow: feature branch → PR to `development` → PR to `master` → Jenkins deploys.

### Credentials (Manage Jenkins → Credentials → System → Global credentials → Add)

| ID | Kind | Value |
|---|---|---|
| `sprpa-env` | Secret file | `application/.env` |
| `sprpa-firebase` | Secret file | the Firebase service-account JSON from `application/secrets/` |
| `sprpa-test-user` | Username with password | optional test account for signed-in tests (create it in Firebase first) |
| `sprpa-ml-internal-key` | Secret text | a random string, e.g. `-join ((48..57)+(97..102) \| Get-Random -Count 32 \| % {[char]$_})` |

Secrets never enter an image or the repo: `.env` and the service account are BuildKit secrets at build time,
the service account is `docker cp`'d into the running backend container, and Jenkins masks all three in logs.

### Notes
- Jenkins runs as LocalSystem while Docker Desktop is a per-user install; the Jenkinsfile points `PATH` at
  `DOCKER_HOME` (default: this machine's Docker Desktop) and uses its own `DOCKER_CONFIG` for buildx.
  Set a global env var `DOCKER_HOME` in Jenkins if Docker Desktop is installed elsewhere.
- Docker Desktop must be running (it starts with your Windows login, not as a service).
- App: <http://localhost:8080>. Add `localhost` to Firebase Authorized domains (already there for dev).
- Images are tagged with the build number; the last 3 are kept for rollback.
