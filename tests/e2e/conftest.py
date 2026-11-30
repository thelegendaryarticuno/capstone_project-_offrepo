"""Shared setup for Level 3 (Selenium). Runs in the pipeline's test network or against local dev servers."""
import os
import pathlib
import time

import pytest
import requests
from selenium import webdriver
from selenium.webdriver.support.ui import WebDriverWait

APP = os.getenv("SPRPA_URL", "http://localhost:5173")
API = os.getenv("SPRPA_API", "http://localhost:4000")
ML = os.getenv("SPRPA_ML", "http://localhost:8000")
REMOTE = os.getenv("SELENIUM_URL")  # set in the pipeline; unset = local Chrome
SHOTS = pathlib.Path(os.getenv("REPORT_DIR", "reports")) / "screenshots"


def until(check, seconds, what):
    end, last = time.time() + seconds, None
    while time.time() < end:
        try:
            if check():
                return
        except Exception as e:  # service still starting
            last = e
        time.sleep(2)
    pytest.exit(f"{what} not ready after {seconds}s: {last}", returncode=1)


@pytest.fixture(scope="session", autouse=True)
def stack_ready():
    def app_ready():
        j = requests.get(f"{APP}/api/v1/ready", timeout=5).json()
        return j.get("db") == "ok" and j.get("ml") == "ok"

    until(app_ready, 240, "App, backend, database and ML")
    if REMOTE:
        until(lambda: requests.get(f"{REMOTE}/status", timeout=5).json()["value"]["ready"], 90, "Selenium")


def new_driver():
    opts = webdriver.ChromeOptions()
    opts.add_argument("--window-size=1440,1200")
    if REMOTE:
        return webdriver.Remote(command_executor=REMOTE, options=opts)
    if os.getenv("HEADED") != "1":
        opts.add_argument("--headless=new")
    return webdriver.Chrome(options=opts)  # Selenium Manager fetches the matching chromedriver


@pytest.fixture(scope="module")
def driver():
    """A fresh browser per test file, so signed-out tests never see a session."""
    d = new_driver()
    yield d
    d.quit()


def wait(d, cond, t=20):
    return WebDriverWait(d, t).until(cond)


def shot(d, name):
    SHOTS.mkdir(parents=True, exist_ok=True)
    d.save_screenshot(str(SHOTS / f"{name}.png"))


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item):
    outcome = yield
    report = outcome.get_result()
    d = item.funcargs.get("driver") or item.funcargs.get("signed_in")
    if d and report.when == "call" and report.failed:
        shot(d, f"FAILED-{item.name}".replace("/", "_").replace(":", "_"))
