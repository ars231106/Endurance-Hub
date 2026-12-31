"""Email delivery: which provider is used, what it is sent, and failing safely.

No test reaches the network; the provider call itself is replaced.
"""

import io
import urllib.error
from dataclasses import replace

import pytest

from app.services import email_service
from app.services.otp_service import OTP_POLICY
from app.services.password_reset_service import RESET_LIFETIME_MINUTES

MAIL_SETTINGS = (
    "RESEND_API_KEY", "BREVO_API_KEY", "MAIL_FROM",
    "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS",
)  # fmt: skip
SMTP = {"SMTP_HOST": "mail.test", "SMTP_USER": "me@example.test", "SMTP_PASS": "pw"}


@pytest.fixture
def mail_env(monkeypatch):
    # A developer's own .env must not decide which provider these tests use.
    for name in MAIL_SETTINGS:
        monkeypatch.delenv(name, raising=False)

    def configure(**values):
        for name, value in values.items():
            monkeypatch.setenv(name, value)

    return configure


@pytest.fixture
def posts(monkeypatch):
    sent = []
    monkeypatch.setattr(email_service, "_post_json", lambda *args: sent.append(args))
    return sent


class FakeServer:
    def __init__(self, calls):
        self.calls = calls

    def __call__(self, host, port, timeout):
        self.calls.append(("connect", host, port))
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def starttls(self):
        self.calls.append(("starttls",))

    def login(self, user, password):
        self.calls.append(("login", user, password))

    def send_message(self, msg):
        self.calls.append(("send", msg["To"]))


def test_http_providers_win_over_smtp(mail_env):
    # Render blocks SMTP ports, so SMTP must only ever be the last choice.
    mail_env(**SMTP)
    assert email_service.pick_notifier().name == "SMTP"
    mail_env(BREVO_API_KEY="b")
    assert email_service.pick_notifier().name == "Brevo"
    mail_env(RESEND_API_KEY="r")
    assert email_service.pick_notifier().name == "Resend"


def test_incomplete_smtp_settings_fall_back_to_the_console(mail_env, capsys):
    mail_env(SMTP_HOST="mail.test")
    assert email_service.send_otp_email("a@example.test", "123456") is False
    assert "123456" in capsys.readouterr().out


def test_resend_request(mail_env, posts):
    mail_env(RESEND_API_KEY="key", MAIL_FROM="hub@example.test")
    assert email_service.send_otp_email("a@example.test", "123456") is True
    [(url, payload, headers)] = posts
    assert url == "https://api.resend.com/emails"
    assert payload["from"] == "hub@example.test" and payload["to"] == ["a@example.test"]
    assert "123456" in payload["text"]
    assert headers == {"Authorization": "Bearer key"}


def test_brevo_request(mail_env, posts):
    mail_env(BREVO_API_KEY="key", MAIL_FROM="hub@example.test")
    link = "https://example.test/?reset=abc"
    assert email_service.send_password_reset_email("a@example.test", link) is True
    [(url, payload, headers)] = posts
    assert url == "https://api.brevo.com/v3/smtp/email"
    assert payload["sender"]["email"] == "hub@example.test"
    assert payload["to"] == [{"email": "a@example.test"}]
    assert link in payload["textContent"]
    assert headers == {"api-key": "key"}


@pytest.mark.parametrize("port, encrypts_by", [("465", "SMTP_SSL"), ("587", "SMTP")])
def test_smtp_is_encrypted_before_login(mail_env, monkeypatch, port, encrypts_by):
    calls = []
    monkeypatch.setattr(email_service.smtplib, encrypts_by, FakeServer(calls))
    mail_env(**SMTP, SMTP_PORT=port)
    assert email_service.send_otp_email("a@example.test", "123456") is True
    expected = [("connect", "mail.test", int(port))]
    if port == "587":
        expected.append(("starttls",))
    assert calls == expected + [("login", "me@example.test", "pw"), ("send", "a@example.test")]


@pytest.mark.parametrize(
    "error, reason",
    [
        (urllib.error.HTTPError("u", 401, "no", {}, io.BytesIO(b"bad key")), "Resend REJECTED"),
        (TimeoutError("slow"), "Resend FAILED"),
    ],
)
def test_a_provider_failure_never_raises(mail_env, monkeypatch, capsys, error, reason):
    def fail(*_):
        raise error

    monkeypatch.setattr(email_service, "_post_json", fail)
    mail_env(RESEND_API_KEY="key")
    assert email_service.send_otp_email("a@example.test", "123456") is False
    assert reason in capsys.readouterr().out


@pytest.mark.parametrize("configured", [True, False])
def test_production_never_prints_codes_or_links(mail_env, monkeypatch, capsys, configured):
    def fail(*_):
        raise TimeoutError("slow")

    monkeypatch.setattr(email_service, "_post_json", fail)
    monkeypatch.setattr(
        email_service, "settings", replace(email_service.settings, environment="production",
                                           secret_key="k" * 40)
    )
    if configured:
        mail_env(RESEND_API_KEY="key")
    email_service.send_otp_email("a@example.test", "123456")
    email_service.send_password_reset_email("a@example.test", "https://x.test/?reset=sesame")
    printed = capsys.readouterr().out
    assert "a@example.test" in printed
    assert "123456" not in printed and "sesame" not in printed


def test_a_bad_smtp_port_is_a_failed_delivery(mail_env):
    mail_env(**SMTP, SMTP_PORT="not-a-port")
    assert email_service.send_otp_email("a@example.test", "123456") is False


def test_emails_state_the_real_expiry():
    assert f"{OTP_POLICY.lifetime_minutes} minutes" in email_service._otp_body("123456")
    assert f"{RESET_LIFETIME_MINUTES} minutes" in email_service._reset_body("link")


def test_refuses_a_non_https_endpoint():
    with pytest.raises(ValueError):
        email_service._post_json("file:///etc/passwd", {}, {})
