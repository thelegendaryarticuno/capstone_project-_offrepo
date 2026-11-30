"""The running stack's REST API, called the way a browser reaches it (no sign-in needed for these)."""
import pytest
import requests

from conftest import APP

T = 20


def get(path, **kw):
    return requests.get(f"{APP}{path}", timeout=T, **kw)


def test_health_and_readiness():
    assert get("/api/v1/health").json() == {"status": "ok"}
    assert get("/api/v1/ready").json() == {"status": "ready", "db": "ok", "ml": "ok"}


@pytest.mark.parametrize("path", ["/me", "/system", "/portfolios", "/market/search?q=itc", "/ai/volatility/ITC",
                                  "/ai/anomalies/ITC", "/ai/sentiment/ITC", "/ai/runs"])
def test_data_routes_require_sign_in(path):
    r = get(f"/api/v1{path}")
    assert r.status_code == 401 and r.json()["error"]["code"] == "UNAUTHENTICATED"


def test_forged_token_is_rejected():
    r = get("/api/v1/portfolios", headers={"Authorization": "Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0."})
    assert r.status_code == 401


def test_gateway_hides_model_endpoints():
    """Behind nginx only the ML health check is public; the dev server has no /ml route at all."""
    r = requests.get(f"{APP}/ml/health", timeout=T)
    if "json" not in r.headers.get("content-type", ""):
        pytest.skip("no nginx gateway (local dev server)")
    assert [m["connected"] for m in r.json()["models"]] == [True, True, True]
    assert requests.post(f"{APP}/ml/volatility", json={}, timeout=T).status_code == 404
