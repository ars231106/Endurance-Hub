import { type FormEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ApiError, messageOf, storeTokens } from "../api/client";
import { login, register } from "../api/endpoints";
import type { Token } from "../api/types";
import { Icon } from "../components/Icon";
import { initialOf } from "../lib/format";
import { forgetEmail, rememberCredentials, rememberedEmail, savedCredentials } from "../lib/session";
import { toast } from "../lib/toast";
import { OtpStep } from "./OtpStep";
import { PasswordField } from "./PasswordField";
import { ForgotStep, ResetStep } from "./ResetSteps";

type Mode = "login" | "register";
// The card shows exactly one of these at a time.
type Step =
  | { name: "credentials" }
  | { name: "forgot" }
  | { name: "reset"; token: string }
  | { name: "otp"; email: string; sendOnOpen: boolean };

export interface AuthHandle {
  open: (mode: Mode) => void;
  trySavedCredentials: () => Promise<void>;
}

interface Props {
  ref: Ref<AuthHandle>;
  hidden: boolean;
  resetToken: string | null;
  onShow: () => void;
  onBack: () => void;
  onSignedIn: () => Promise<void>;
}

const needsVerification = (e: unknown) => e instanceof ApiError && e.status === 403;

export function Auth({ ref, hidden, resetToken, onShow, onBack, onSignedIn }: Props) {
  const [mode, setMode] = useState<Mode>("login");
  const [step, setStep] = useState<Step>(
    resetToken ? { name: "reset", token: resetToken } : { name: "credentials" },
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState(() => rememberedEmail() ?? "");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [saved, setSaved] = useState(rememberedEmail);
  const [error, setError] = useState("");
  const [noteVisible, setNoteVisible] = useState(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!noteVisible) return;
    const timer = setTimeout(() => setNoteVisible(false), 6000);
    return () => clearTimeout(timer);
  }, [noteVisible]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError("");
    const known = rememberedEmail();
    setSaved(known);
    if (next !== "login" || !known) return;
    setEmail(known);
    setRemember(true);
    // Focused once visible, so the browser can auto-fill it.
    setTimeout(() => passwordInput.current?.focus(), 60);
  };

  const forgetSaved = () => {
    forgetEmail();
    setSaved(null);
    setEmail("");
    setPassword("");
    emailInput.current?.focus();
    toast("Saved email removed from this device");
  };

  const finish = async (tok: Token) => {
    storeTokens(tok);
    await onSignedIn();
  };

  const finishAndRemember = async (tok: Token, who: { email: string; password: string; name?: string }) => {
    storeTokens(tok);
    if (remember) await rememberCredentials(who.email, who.password, who.name);
    else forgetEmail();
    await onSignedIn();
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Read from the form, not state: some password managers fill the boxes
    // without firing the events React listens for.
    const form = new FormData(e.currentTarget);
    const field = (key: string) => { const v = form.get(key); return typeof v === "string" ? v : ""; };
    const typed = { email: field("username").trim(), password: field("password"), name: field("name").trim() };
    setEmail(typed.email);
    setPassword(typed.password);
    setError("");
    try {
      if (mode === "register") {
        await register(typed);
        setStep({ name: "otp", email: typed.email, sendOnOpen: false });
        return;
      }
      await finishAndRemember(await login(typed.email, typed.password), { email: typed.email, password: typed.password });
    } catch (err) {
      // 403 = right password, unverified email.
      if (needsVerification(err)) setStep({ name: "otp", email: typed.email, sendOnOpen: true });
      else setError(messageOf(err));
    }
  };

  useImperativeHandle(ref, () => ({
    open: (next) => { setStep({ name: "credentials" }); switchMode(next); },
    trySavedCredentials: async () => {
      const found = await savedCredentials();
      if (!found) return;
      try {
        await finish(await login(found.email, found.password));
      } catch (err) {
        // Anything but "unverified" falls back to the normal login form.
        if (!needsVerification(err)) return;
        onShow();
        setStep({ name: "otp", email: found.email, sendOnOpen: false });
      }
    },
  }));

  const loggingIn = mode === "login";
  return (
    <main id="auth-view" className={hidden ? "band hidden" : "band"} hidden={hidden}>
      <div className="auth-card">
        <div className="pins"><span className="bib-title">EnduranceHub</span></div>
        <div className="auth-body">
        <button className="back-link" onClick={onBack}><Icon name="arrow-left" /> Back to home</button>

        {step.name === "credentials" && (
          <div>
            <h1>{loggingIn ? "Log in" : "Create your account"}</h1>
            <div className="tabs">
              <button className={`tab ${loggingIn ? "active" : ""}`} onClick={() => switchMode("login")}>Log in</button>
              <button className={`tab ${loggingIn ? "" : "active"}`} onClick={() => switchMode("register")}>Register</button>
            </div>
            {loggingIn && saved && (
              <div className="saved-user">
                <div className="su-av">{initialOf(saved)}</div>
                <div className="su-txt"><b>Welcome back</b><span>{saved}</span></div>
                <button type="button" title="Forget this email" onClick={forgetSaved}><Icon name="x" /></button>
              </div>
            )}
            {/* A real <form> with autocomplete hints is what makes the
                browser's password manager offer to save and fill. */}
            <form aria-label={loggingIn ? "Log in" : "Register"} autoComplete="on" onSubmit={(e) => void submit(e)}>
              {!loggingIn && (
                <div>
                  <label htmlFor="in-name">Name</label>
                  <input id="in-name" name="name" autoComplete="name" placeholder="Your name"
                    value={name} onChange={(e) => setName(e.target.value)} />
                </div>
              )}
              <label htmlFor="in-email">Email</label>
              <input id="in-email" ref={emailInput} name="username" type="email" autoComplete="username"
                placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <PasswordField id="in-password" label="Password" choosing={!loggingIn} inputRef={passwordInput}
                placeholder={loggingIn ? "your password" : "at least 8 characters"}
                value={password} onChange={setPassword} onSuggested={() => setNoteVisible(true)} />
              {noteVisible && !loggingIn && (
                <div className="pw-note"><Icon name="lock" />Your browser will offer to save this when you finish signing up.</div>
              )}
              <label className="check-row">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span>Remember me on this device</span>
              </label>
              <button className="btn" type="submit">{loggingIn ? "Log in" : "Create account"}</button>
            </form>
            <div className="resend-line">Forgotten your password?{" "}
              <button type="button" onClick={() => setStep({ name: "forgot" })}>Reset it</button>
            </div>
            <div className="error-msg" role="alert">{error}</div>
          </div>
        )}

        {step.name === "forgot" && (
          <ForgotStep initialEmail={email.trim()} onBack={() => setStep({ name: "credentials" })} />
        )}

        {step.name === "reset" && (
          <ResetStep token={step.token} onDeadLink={() => setStep({ name: "forgot" })}
            onReset={async (tok) => { toast("Password updated - you're signed in"); await finish(tok); }} />
        )}

        {step.name === "otp" && (
          <OtpStep email={step.email} sendOnOpen={step.sendOnOpen}
            onVerified={(tok) => finishAndRemember(tok, { email: step.email, password, name })} />
        )}
        </div>
        <div className="pins" />
      </div>
    </main>
  );
}
