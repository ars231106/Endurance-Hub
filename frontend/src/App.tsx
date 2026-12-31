import { useCallback, useEffect, useRef, useState } from "react";
import { accessToken, setSessionExpiredHandler } from "./api/client";
import { getMe, logout } from "./api/endpoints";
import type { User } from "./api/types";
import { Auth, type AuthHandle } from "./auth/Auth";
import { Backdrop, Toasts } from "./components/chrome";
import { Dashboard } from "./dashboard/Dashboard";
import { Landing } from "./landing/Landing";
import { rememberedEmail } from "./lib/session";
import { toastError } from "./lib/toast";

export function App({ resetToken }: { resetToken: string | null }) {
  const [me, setMe] = useState<User | null>(null);
  const [screen, setScreen] = useState<"landing" | "auth">(resetToken ? "auth" : "landing");
  const auth = useRef<AuthHandle>(null);
  const booted = useRef(false);

  const enter = useCallback(() => getMe().then((user) => {
    setMe(user);
    window.scrollTo(0, 0);
  }), []);

  const showLanding = useCallback(() => {
    setMe(null);
    setScreen("landing");
    window.scrollTo(0, 0);
  }, []);

  const openAuth = (mode: "login" | "register") => {
    setScreen("auth");
    auth.current?.open(mode);
    window.scrollTo(0, 0);
  };

  useEffect(() => {
    setSessionExpiredHandler(showLanding);
    // StrictMode runs effects twice in development; signing in twice would
    // show the browser's account chooser twice.
    if (booted.current) return;
    booted.current = true;
    // A reset link wins over an existing session: whoever clicked it may be
    // recovering an account while someone else is logged in on this device.
    if (resetToken) return;
    // A refused session has already been cleared and sent home by the client.
    // Any other failure is the server's, so the login is kept for next time.
    if (accessToken()) enter().catch(toastError);
    else if (rememberedEmail()) void auth.current?.trySavedCredentials();
  }, [enter, resetToken, showLanding]);

  return (
    <>
      <Backdrop />
      {me ? (
        <Dashboard me={me} onMeChange={setMe} onLogout={() => { logout(); showLanding(); }} />
      ) : (
        // Both stay mounted so a half-typed email survives "Back to home".
        <>
          <Landing hidden={screen !== "landing"} onOpenAuth={openAuth} />
          <Auth ref={auth} hidden={screen !== "auth"} resetToken={resetToken}
            onShow={() => setScreen("auth")} onBack={showLanding} onSignedIn={enter} />
        </>
      )}
      <Toasts />
    </>
  );
}
