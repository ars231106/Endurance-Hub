import { useEffect, useRef, useState } from "react";
import { ApiError, messageOf } from "../api/client";
import { forgotPassword, resetPassword } from "../api/endpoints";
import type { Token } from "../api/types";
import { missingRules } from "../lib/password";
import { PasswordField } from "./PasswordField";

const heading = { marginTop: 18, fontSize: 15, fontWeight: 600 };

export function ForgotStep({ initialEmail, onBack }: { initialEmail: string; onBack: () => void }) {
  const [email, setEmail] = useState(initialEmail);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const submit = async () => {
    setError(""); setInfo("");
    if (!email.trim()) { setError("Enter your email address."); return; }
    try {
      // The same message for a known and an unknown address: the server
      // won't say which, and neither will we.
      setInfo((await forgotPassword(email.trim())).message);
    } catch (e) { setError(messageOf(e)); }
  };

  return (
    <div>
      <p style={heading}>Reset your password</p>
      <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 6 }}>We'll email you a link. It works once and expires in 30 minutes.</p>
      <label htmlFor="forgot-email">Email</label>
      <input id="forgot-email" ref={input} type="email" autoComplete="username" placeholder="you@example.com"
        value={email} onChange={(e) => setEmail(e.target.value)} />
      <button className="btn" onClick={() => void submit()}>Send reset link</button>
      <div className="resend-line"><button type="button" onClick={onBack}>Back to log in</button></div>
      <div className="error-msg" role="alert">{error}</div>
      <div className="info-msg">{info}</div>
    </div>
  );
}

interface ResetProps {
  token: string;
  onReset: (tok: Token) => Promise<void>;
  onDeadLink: () => void;
}

export function ResetStep({ token, onReset, onDeadLink }: ResetProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const submit = async () => {
    setError("");
    const missing = missingRules(password);
    if (missing.length) { setError("Password still needs: " + missing.join(", ")); return; }
    try {
      await onReset(await resetPassword(token, password));
    } catch (e) {
      setError(messageOf(e));
      // An expired or spent link is a dead end, so send them back to ask for
      // a fresh one rather than leaving them on a form that can't work.
      if (e instanceof ApiError && e.status === 400) setTimeout(onDeadLink, 2500);
    }
  };

  return (
    <div>
      <p style={heading}>Choose a new password</p>
      <form autoComplete="on" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <PasswordField id="reset-password" label="New password" placeholder="new password" choosing
          value={password} onChange={setPassword} inputRef={input} />
        <button className="btn" type="submit">Set new password</button>
      </form>
      <div className="error-msg" role="alert">{error}</div>
    </div>
  );
}
