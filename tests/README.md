# SPRPA tests: three levels

| Level | What | Where the tests live | Runs against |
|---|---|---|---|
| 1 ML service | model endpoints, key checks, input validation, real-model outputs | `application/ml-service/test_main.py` | the ML image with the real models |
| 2 Backend | REST API: sign-in checks, validation, portfolios, CSV, analytics, AI routes, docs | `application/backend/src/*.test.js` | the backend image next to a live ML container |
| 3 Frontend | Selenium: login screens, redirects, every app tab, plus API calls through nginx | `tests/e2e/` | a throwaway copy of the whole stack (fresh database, synthetic prices) |

Jenkins runs them in this order and deploys only if all pass. Run them yourself (Docker Desktop running):

```powershell
.\scripts\test.ps1 -Level 1
```

Reports are written to `reports/` (JUnit XML; level 3 also saves screenshots).

## Test account (signed-in tests in level 3)

1. Firebase console > Authentication > Users > Add user.
2. Jenkins > Manage Jenkins > Credentials > Global > Add: **Username with password**, ID `sprpa-test-user`.

Locally, set `SPRPA_TEST_EMAIL` and `SPRPA_TEST_PASSWORD` in your shell. Without them those tests are skipped
and the Jenkins build is marked unstable. Never commit the password.

## Level 3 against local dev servers

With the three dev servers running: `pip install -r tests/e2e/requirements.txt` then `pytest tests/e2e`
(set `HEADED=1` to watch Chrome).
