import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { resendOtp, verifyEmail } from "../api/endpoints";
import type { Token } from "../api/types";

const LENGTH = 6;
const COOLDOWN_SECONDS = 60;

interface Props {
  email: string;
  // Set when arriving from a login attempt: that sent no code, so ask for one.
  sendOnOpen: boolean;
  onVerified: (tok: Token) => Promise<void>;
}

export function OtpStep({ email, sendOnOpen, onVerified }: Props) {
  const [digits, setDigits] = useState<string[]>(() => Array<string>(LENGTH).fill(""));
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [wait, setWait] = useState(COOLDOWN_SECONDS);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const sent = useRef(false);

  useEffect(() => {
    boxes.current[0]?.focus();
    if (!sendOnOpen || sent.current) return;
    sent.current = true;
    // Silent on failure: usually a code went out moments ago and still works.
    resendOtp(email).then(() => setInfo("New code sent."), () => {});
  }, [email, sendOnOpen]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const type = (i: number, text: string) => {
    const digit = text.replace(/\D/g, "").slice(0, 1);
    setDigits((now) => now.map((d, j) => (j === i ? digit : d)));
    if (digit) boxes.current[i + 1]?.focus();
  };

  const onKeyDown = (i: number, e: KeyboardEvent) => {
    if (e.key === "Backspace" && !digits[i]) boxes.current[i - 1]?.focus();
  };

  const onPaste = (e: ClipboardEvent) => {
    const pasted = (e.clipboardData.getData("text").match(/\d/g) ?? []).slice(0, LENGTH);
    if (!pasted.length) return;
    e.preventDefault();
    setDigits((now) => now.map((d, j) => pasted[j] ?? d));
    boxes.current[Math.min(pasted.length, LENGTH - 1)]?.focus();
  };

  const submit = async () => {
    const code = digits.join("");
    setError("");
    if (code.length !== LENGTH) { setError("Enter all 6 digits."); return; }
    try {
      // Verification returns a token, so there is no extra login step.
      await onVerified(await verifyEmail(email, code));
    } catch (e) { setError(messageOf(e)); }
  };

  const resend = async () => {
    setError("");
    try {
      await resendOtp(email);
      setInfo("New code sent.");
      setWait(COOLDOWN_SECONDS);
    } catch (e) { setError(messageOf(e)); }
  };

  return (
    <div>
      <p style={{ marginTop: 18, fontSize: 15, fontWeight: 600 }}>Verify your email</p>
      <p style={{ color: "var(--muted)", fontSize: 13, marginTop: 6 }}>We sent a 6-digit code to your email. It expires in 10 minutes.</p>
      <div className="otp-row">
        {digits.map((digit, i) => (
          <input key={i} className="otp-box" maxLength={1} inputMode="numeric" aria-label={`Digit ${i + 1}`}
            ref={(el) => { boxes.current[i] = el; }} value={digit}
            onChange={(e) => type(i, e.target.value)} onKeyDown={(e) => onKeyDown(i, e)} onPaste={onPaste} />
        ))}
      </div>
      <button className="btn" onClick={() => void submit()}>Verify &amp; continue</button>
      <div className="resend-line">Didn't get it?{" "}
        <button disabled={wait > 0} onClick={() => void resend()}>{wait > 0 ? `Resend in ${wait}s` : "Resend code"}</button>
      </div>
      <div className="error-msg" role="alert">{error}</div>
      <div className="info-msg">{info}</div>
    </div>
  );
}
