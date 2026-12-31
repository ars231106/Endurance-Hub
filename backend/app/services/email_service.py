"""Transactional email delivery.

Each transport is a Notifier, picked automatically from whichever credentials are
present. HTTP providers come first because most cloud hosts (Render
included) block outbound SMTP ports entirely as an anti-spam measure -
port 465 there fails with "Network is unreachable" no matter how correct
the Gmail credentials are. HTTPS on 443 is never blocked.

Nothing here raises. Email is a SUPPORTING service: the account row is
committed before the message is sent, so a delivery failure must not turn
a successful registration into a 500. When every transport is unavailable
the content goes to the console, which keeps a development setup usable while
mail is being configured. In production the code or link is withheld: anyone
able to read the logs could otherwise take over the account.
"""
import json
import logging
import os
import smtplib
import urllib.error
import urllib.request
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Protocol

from app.config import settings
from app.services.otp_service import OTP_POLICY
from app.services.password_reset_service import RESET_LIFETIME_MINUTES

log = logging.getLogger(__name__)

OTP_SUBJECT = "Your EnduranceHub verification code"
RESET_SUBJECT = "Reset your EnduranceHub password"


def _otp_body(code: str) -> str:
    return (
        f"Your EnduranceHub verification code is: {code}\n\n"
        f"It expires in {OTP_POLICY.lifetime_minutes} minutes. If you didn't request this, ignore this email."
    )


def _reset_body(link: str) -> str:
    return (
        "Someone asked to reset the password on your EnduranceHub account.\n\n"
        f"Reset it here: {link}\n\n"
        f"The link works once and expires in {RESET_LIFETIME_MINUTES} minutes.\n"
        "If this wasn't you, ignore this email - your password has not changed."
    )


@dataclass(frozen=True)
class Message:
    to: str
    subject: str
    body: str
    # The code or link on its own, for when the message can't be emailed.
    essence: str


class Notifier(Protocol):
    name: str

    def send(self, message: Message) -> None:
        """Hands the message to the provider. Raises if it isn't accepted."""
        ...


class ConsoleNotifier:
    name = "console"

    def __init__(self, reason: str):
        self._reason = reason

    def send(self, message: Message) -> None:
        # Printed rather than logged so it survives any log-level
        # configuration; this is the escape hatch that keeps a
        # half-configured development setup usable.
        content = message.essence
        if settings.is_production:
            # A reset link in the logs is a working key to the account.
            content = "Content withheld in production. Fix the mail settings, then resend."
        rule = "=" * 60
        print(
            f"\n{rule}\n  [{self._reason}] for {message.to}:\n  {content}\n{rule}\n",
            flush=True,
        )


def _post_json(url: str, payload: dict, headers: dict) -> None:
    # urlopen will happily follow file:// and custom schemes, which turns a
    # tainted URL into local file disclosure. These URLs are constants in
    # this module, but the check is cheap and keeps that true if they ever
    # become configurable.
    if not url.startswith("https://"):
        raise ValueError(f"refusing non-HTTPS mail endpoint: {url!r}")

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:  # nosec B310 - scheme checked above
        if resp.status >= 300:
            raise RuntimeError(f"HTTP {resp.status}")


class ResendNotifier:
    name = "Resend"

    def __init__(self, api_key: str, sender: str):
        self._api_key = api_key
        self._sender = sender

    def send(self, message: Message) -> None:
        _post_json(
            "https://api.resend.com/emails",
            {
                "from": self._sender,
                "to": [message.to],
                "subject": message.subject,
                "text": message.body,
            },
            {"Authorization": f"Bearer {self._api_key}"},
        )


class BrevoNotifier:
    name = "Brevo"

    def __init__(self, api_key: str, sender: str):
        self._api_key = api_key
        self._sender = sender

    def send(self, message: Message) -> None:
        _post_json(
            "https://api.brevo.com/v3/smtp/email",
            {
                "sender": {"email": self._sender, "name": "EnduranceHub"},
                "to": [{"email": message.to}],
                "subject": message.subject,
                "textContent": message.body,
            },
            {"api-key": self._api_key},
        )


class SmtpNotifier:
    name = "SMTP"

    def __init__(self, host: str, port: str, user: str, password: str):
        self._host = host
        self._port = port
        self._user = user
        self._password = password

    def send(self, message: Message) -> None:
        # Parsed here, not in __init__, so a bad SMTP_PORT is a failed
        # delivery rather than a 500 on sign-up.
        port = int(self._port)

        msg = EmailMessage()
        msg["Subject"] = message.subject
        msg["From"] = self._user
        msg["To"] = message.to
        msg.set_content(message.body)

        # 465 is implicit TLS; 587 upgrades with STARTTLS after connecting.
        if port == 465:
            with smtplib.SMTP_SSL(self._host, port, timeout=15) as server:
                server.login(self._user, self._password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(self._host, port, timeout=15) as server:
                server.starttls()
                server.login(self._user, self._password)
                server.send_message(msg)


def pick_notifier() -> Notifier:
    env = os.environ
    if env.get("RESEND_API_KEY"):
        sender = env.get("MAIL_FROM", "EnduranceHub <onboarding@resend.dev>")
        return ResendNotifier(env["RESEND_API_KEY"], sender)
    if env.get("BREVO_API_KEY"):
        return BrevoNotifier(env["BREVO_API_KEY"], env.get("MAIL_FROM", ""))
    if env.get("SMTP_HOST") and env.get("SMTP_USER") and env.get("SMTP_PASS"):
        return SmtpNotifier(
            env["SMTP_HOST"], env.get("SMTP_PORT", "465"), env["SMTP_USER"], env["SMTP_PASS"]
        )
    return ConsoleNotifier("NO MAIL TRANSPORT CONFIGURED")


def _deliver(message: Message) -> bool:
    """Best-effort send. Returns True only if a provider accepted it."""
    notifier = pick_notifier()
    try:
        notifier.send(message)
    except urllib.error.HTTPError as exc:
        # The provider's body usually says exactly why: unverified sender,
        # quota exhausted, bad key.
        detail = exc.read().decode(errors="replace")[:300]
        log.error(
            "mail rejected",
            extra={"transport": notifier.name, "status": exc.code, "detail": detail},
        )
        ConsoleNotifier(f"{notifier.name} REJECTED").send(message)
        return False
    except Exception as exc:  # noqa: BLE001 - delivery must never 500 a request
        log.error(
            "mail delivery failed", extra={"transport": notifier.name, "error": str(exc)}
        )
        ConsoleNotifier(f"{notifier.name} FAILED").send(message)
        return False

    if isinstance(notifier, ConsoleNotifier):
        return False
    log.info(
        "email sent",
        extra={"to": message.to, "transport": notifier.name, "subject": message.subject},
    )
    return True


def send_otp_email(to_email: str, code: str) -> bool:
    return _deliver(Message(to_email, OTP_SUBJECT, _otp_body(code), f"OTP: {code}"))


def send_password_reset_email(to_email: str, link: str) -> bool:
    return _deliver(Message(to_email, RESET_SUBJECT, _reset_body(link), f"Reset link: {link}"))
