"""Frontend and API with the test account. Needs SPRPA_TEST_EMAIL / SPRPA_TEST_PASSWORD (Jenkins credential
'sprpa-test-user'); the password is never stored in the repo. Tests run top to bottom in one browser session."""
import os

import pytest
import requests
from selenium.common.exceptions import TimeoutException
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC

from conftest import APP, shot, wait

EMAIL = os.getenv("SPRPA_TEST_EMAIL")
pytestmark = pytest.mark.skipif(not (EMAIL and os.getenv("SPRPA_TEST_PASSWORD")),
                                reason="no test account: set SPRPA_TEST_EMAIL and SPRPA_TEST_PASSWORD")
LOAD_ERROR = "Couldn't load this view"


def text(t):
    return (By.XPATH, f"//*[text()[contains(., \"{t}\")]]")


def button(t):
    return (By.XPATH, f"//button[contains(., '{t}')]")


def see(d, *texts, t=45):
    for x in texts:
        wait(d, EC.visibility_of_element_located(text(x)), t)
    assert LOAD_ERROR not in d.page_source


def open_tab(d, label):
    # starts-with, not contains: the portfolio picker button reads "Demo Portfolio ..."
    wait(d, EC.element_to_be_clickable((By.XPATH, f"//button[starts-with(normalize-space(.), '{label}')]"))).click()


@pytest.fixture(scope="module")
def signed_in(driver):
    driver.get(f"{APP}/auth")
    wait(driver, EC.visibility_of_element_located((By.CSS_SELECTOR, "#lc-email"))).send_keys(EMAIL)
    try:  # never let the password reach a traceback or report
        driver.find_element(By.CSS_SELECTOR, "#lc-password").send_keys(os.environ["SPRPA_TEST_PASSWORD"])
    except Exception:
        raise AssertionError("could not type into the password field") from None
    driver.find_element(By.CSS_SELECTOR, "button[type=submit]").click()
    try:
        wait(driver, EC.url_contains("/app"), 30)
    except TimeoutException:
        alerts = [a.text for a in driver.find_elements(By.CSS_SELECTOR, "[role=alert]")]
        raise AssertionError(f"sign-in failed for the test account: {alerts}") from None
    # a new account gets the onboarding card first
    wait(driver, lambda d: d.find_elements(*button("Load demo portfolio")) or d.find_elements(*text("Portfolio value")), 45)
    for b in driver.find_elements(*button("Load demo portfolio")):
        b.click()
    wait(driver, EC.visibility_of_element_located(text("Portfolio value")), 60)
    return driver


def test_dashboard(signed_in):
    open_tab(signed_in, "Dashboard")
    see(signed_in, "Portfolio value", "Performance vs NIFTY 50", "Allocation", "Holdings")
    wait(signed_in, EC.presence_of_element_located((By.CSS_SELECTOR, ".recharts-surface")))
    shot(signed_in, "02-dashboard")


def test_portfolio_add_transaction(signed_in):
    open_tab(signed_in, "Portfolio")
    see(signed_in, "Transactions")
    open_tab(signed_in, "Add transaction")
    wait(signed_in, EC.visibility_of_element_located((By.ID, "tx-sym"))).send_keys("WIPRO")
    signed_in.find_element(By.ID, "tx-q").send_keys("3")
    signed_in.find_element(By.ID, "tx-p").send_keys("500")
    signed_in.find_element(By.XPATH, "//form//button[contains(., 'Add transaction')]").click()
    wait(signed_in, EC.invisibility_of_element_located((By.ID, "tx-sym")))
    wait(signed_in, EC.visibility_of_element_located((By.XPATH, "//td[normalize-space()='WIPRO']")))
    shot(signed_in, "03-portfolio")


def test_risk_lab(signed_in):
    open_tab(signed_in, "Risk Lab")
    see(signed_in, "Correlation matrix", "Stress test: market shock", "Efficient frontier")
    shot(signed_in, "04-risk-lab")


def test_ai_insights_shows_all_three_models(signed_in):
    open_tab(signed_in, "AI Insights")
    see(signed_in, "10-day volatility forecast", "Unusual movement detection", "News sentiment", t=90)
    see(signed_in, "Forecast · next 10 days")
    shot(signed_in, "05-ai-insights")


def test_settings_everything_connected(signed_in):
    open_tab(signed_in, "Settings")
    see(signed_in, "Everything is connected", "Firebase sign-in")
    shot(signed_in, "06-settings")


@pytest.fixture(scope="module")
def api(signed_in):
    """requests session carrying the ID token the browser obtained at sign-in."""
    token = signed_in.execute_async_script("""
        const done = arguments[arguments.length - 1];
        const open = indexedDB.open('firebaseLocalStorageDb');
        open.onerror = () => done(null);
        open.onsuccess = () => {
          const all = open.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
          all.onsuccess = () => done(all.result.map(x => x.value?.stsTokenManager?.accessToken).find(Boolean) || null);
        };""")
    assert token, "no ID token in the browser after sign-in"
    http = requests.Session()
    http.headers["Authorization"] = f"Bearer {token}"
    return http


def call(api, method, path, status=200, **kw):
    r = api.request(method, f"{APP}/api/v1{path}", timeout=60, **kw)
    assert r.status_code == status, f"{method} {path} -> {r.status_code} {r.text[:200]}"
    return None if status == 204 else r.json()


def test_api_identity_and_system(api):
    assert call(api, "GET", "/me")["email"].lower() == EMAIL.lower()
    s = call(api, "GET", "/system")
    assert all(v["connected"] for v in s["services"].values()), s["services"]
    assert [m["connected"] for m in s["models"]] == [True, True, True]


def test_api_portfolio_analytics(api):
    p = next(p for p in call(api, "GET", "/portfolios") if p["tx_count"])
    a = call(api, "GET", f"/portfolios/{p['id']}/analytics?range=1y")
    assert a["value"] > 0 and a["assets"]


def test_api_create_validate_delete(api):
    call(api, "POST", "/portfolios", 400, json={"name": ""})
    pid = call(api, "POST", "/portfolios", 201, json={"name": "API test"})["id"]
    call(api, "DELETE", f"/portfolios/{pid}", 204)
    call(api, "GET", f"/portfolios/{pid}/transactions", 404)


@pytest.mark.parametrize("model", ["volatility", "anomalies", "sentiment"])
def test_api_model_outputs(api, model):
    out = call(api, "GET", f"/ai/{model}/RELIANCE")
    assert out["dummy"] is False and out["model"]
    if model == "volatility":
        assert 0 < out["forecast_pct"] < 300
    elif model == "anomalies":
        assert isinstance(out["anomalies"], list) and out["observations"] > 60
    else:
        assert out["available"] and -1 <= out["score"] <= 1


def test_sign_out(signed_in):
    signed_in.find_element(By.CSS_SELECTOR, "[aria-label='Sign out']").click()
    wait(signed_in, EC.visibility_of_element_located((By.CSS_SELECTOR, "#lc-email")))
