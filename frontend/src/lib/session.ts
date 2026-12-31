/* The reset token arrives as ?reset=... and is stripped from the address bar
   at once, so it isn't left in history, in a bookmark, or in whatever the
   user pastes to a colleague. */
export function takeResetToken(): string | null {
  const token = new URLSearchParams(location.search).get("reset");
  if (token) history.replaceState({}, "", location.pathname);
  return token;
}

/* ---------- remember me ----------
   Only the email address is stored. The password is left to the browser's
   password manager, which encrypts it with the OS keychain; in localStorage
   any XSS on the page could read it. */
const KEY = "rememberedEmail";
export const rememberedEmail = () => localStorage.getItem(KEY);
export const forgetEmail = () => localStorage.removeItem(KEY);

interface PasswordCredentialData { id: string; password: string; name: string }
declare global {
  // Chromium only, so TypeScript's DOM library leaves these out.
  interface Window {
    PasswordCredential?: new (data: PasswordCredentialData) => Credential;
  }
  interface CredentialRequestOptions { password?: boolean }
}

/* Hands the credential to the browser, which shows its own "Save password?"
   bubble. Needs a secure context: https, or http://localhost. */
export async function rememberCredentials(email: string, password: string, name?: string) {
  localStorage.setItem(KEY, email);
  if (!window.PasswordCredential || !("credentials" in navigator)) return;
  try {
    await navigator.credentials.store(
      new window.PasswordCredential({ id: email, password, name: name || email }),
    );
  } catch { /* the user dismissed the prompt - nothing to do */ }
}

/* Silent return: a credential the browser already holds for this site.
   "optional" lets it show an account chooser but never blocks the page. */
export async function savedCredentials(): Promise<{ email: string; password: string } | null> {
  if (!window.PasswordCredential || !("credentials" in navigator)) return null;
  try {
    const found = await navigator.credentials.get({ password: true, mediation: "optional" });
    if (!found || !("password" in found) || typeof found.password !== "string") return null;
    return found.password ? { email: found.id, password: found.password } : null;
  } catch {
    return null;
  }
}
