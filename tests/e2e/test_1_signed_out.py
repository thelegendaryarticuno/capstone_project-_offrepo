"""Frontend, signed out: login screen, routing, form behaviour."""
import pytest
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC

from conftest import API, APP, ML, shot, wait

EMAIL = (By.CSS_SELECTOR, "#lc-email")


def button(text):
    return (By.XPATH, f"//button[contains(., '{text}')]")


def open_login(d):
    d.get(f"{APP}/auth")
    wait(d, EC.visibility_of_element_located(EMAIL))


def test_login_page_renders(driver):
    open_login(driver)
    assert driver.find_element(By.CSS_SELECTOR, "#lc-password").is_displayed()
    assert driver.find_element(*button("Continue with Google")).is_displayed()
    shot(driver, "01-login")


@pytest.mark.parametrize("path", ["/", "/app", "/app/portfolio", "/app/risk", "/app/insights", "/app/settings"])
def test_protected_pages_redirect_to_login(driver, path):
    driver.get(f"{APP}{path}")
    # the page stays blank until Firebase answers "signed out"; that can take over 20 s on a slow network
    wait(driver, EC.url_contains("/auth"), 90)
    wait(driver, EC.visibility_of_element_located(EMAIL))


def test_switch_to_register_and_reset(driver):
    open_login(driver)
    driver.find_element(*button("Create one")).click()
    wait(driver, EC.visibility_of_element_located((By.CSS_SELECTOR, "#lc-name")))
    driver.find_element(*button("Sign in")).click()
    wait(driver, EC.invisibility_of_element_located((By.CSS_SELECTOR, "#lc-name")))
    driver.find_element(*button("Forgot?")).click()
    wait(driver, EC.visibility_of_element_located(button("Send reset link")))
    assert not driver.find_elements(By.CSS_SELECTOR, "#lc-password")


def test_empty_form_is_not_submitted(driver):
    open_login(driver)
    driver.find_element(By.CSS_SELECTOR, "button[type=submit]").click()
    assert driver.execute_script("return document.querySelector('#lc-email').validity.valueMissing")


def test_wrong_password_shows_error(driver):
    open_login(driver)
    driver.find_element(*EMAIL).send_keys("selenium-nobody@example.com")
    driver.find_element(By.CSS_SELECTOR, "#lc-password").send_keys("not-a-real-password")
    driver.find_element(By.CSS_SELECTOR, "button[type=submit]").click()
    alert = wait(driver, EC.visibility_of_element_located((By.CSS_SELECTOR, "[role=alert]")), 30)
    assert alert.text.strip()
    assert "/auth" in driver.current_url


@pytest.mark.parametrize("url", [f"{API}/docs/", f"{ML}/docs"], ids=["backend", "ml"])
def test_swagger_docs_render(driver, url):
    driver.get(url)
    wait(driver, EC.presence_of_element_located((By.CSS_SELECTOR, ".opblock")), 30)
    assert len(driver.find_elements(By.CSS_SELECTOR, ".opblock")) > 3
