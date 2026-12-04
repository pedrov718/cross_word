import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Mail, ShieldCheck } from "lucide-react";
import { api } from "../lib/api";
import type { AuthConfig, AuthUser } from "../../../shared/types";

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export function useOwnerAuth() {
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getAuthConfig(), api.getMe()])
      .then(([cfg, me]) => {
        if (cancelled) return;
        setAuthConfig(cfg);
        setUser(me.user);
      })
      .catch((err) => {
        if (cancelled) return;
        setInitError(err instanceof Error ? err.message : "Failed to initialize auth.");
      })
      .finally(() => {
        if (!cancelled) setLoadingAuth(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
  }, []);

  return { authConfig, user, setUser, loadingAuth, initError, logout };
}

interface OwnerSignInCardProps {
  authConfig: AuthConfig | null;
  initialError?: string | null;
  title: string;
  subtitle: string;
  backTo?: string;
  backLabel?: string;
  onAuthenticated: (user: AuthUser) => void;
}

export const OwnerSignInCard: React.FC<OwnerSignInCardProps> = ({
  authConfig,
  initialError = null,
  title,
  subtitle,
  backTo = "/",
  backLabel = "Back to Crossword",
  onAuthenticated,
}) => {
  const [loginEmail, setLoginEmail] = useState("pedrov718@gmail.com");
  const [loginCode, setLoginCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [authError, setAuthError] = useState<string | null>(initialError);
  const [authInfo, setAuthInfo] = useState<string | null>(null);
  const googleBtnRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialError) setAuthError(initialError);
  }, [initialError]);

  useEffect(() => {
    if (!authConfig?.googleClientId || !googleBtnRef.current) return;
    let cancelled = false;

    const tryRenderGoogleButton = () => {
      if (cancelled || !googleBtnRef.current) return false;
      const gsi = window.google?.accounts?.id;
      if (!gsi) return false;

      gsi.initialize({
        client_id: authConfig.googleClientId!,
        callback: async (resp) => {
          if (!resp.credential) return;
          setAuthError(null);
          try {
            const res = await api.loginWithGoogle(resp.credential);
            onAuthenticated(res.user);
          } catch (err) {
            setAuthError(err instanceof Error ? err.message : "Google Sign-In failed.");
          }
        },
      });

      googleBtnRef.current.innerHTML = "";
      gsi.renderButton(googleBtnRef.current, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        width: 320,
      });
      return true;
    };

    if (tryRenderGoogleButton()) return;

    // Wait briefly for the async GSI script tag if the user navigated straight to a protected route
    const timer = window.setInterval(() => {
      if (tryRenderGoogleButton()) {
        window.clearInterval(timer);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authConfig, onAuthenticated]);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthInfo(null);
    try {
      const res = await api.requestLoginCode(loginEmail);
      setCodeRequested(true);
      setAuthInfo(res.message);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not request code.");
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.verifyLoginCode(loginEmail, loginCode);
      onAuthenticated(res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Invalid code.");
    }
  };

  return (
    <div className="portal-wrap">
      <div style={{ marginBottom: 12 }}>
        <Link className="btn" to={backTo}>
          <ArrowLeft size={15} /> {backLabel}
        </Link>
      </div>

      <div className="card auth-card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <ShieldCheck size={20} />
          <h2 style={{ margin: 0 }}>{title}</h2>
        </div>
        <p className="portal-subtitle" style={{ marginBottom: 16 }}>
          {subtitle}
        </p>

        {authConfig?.googleClientId && (
          <>
            <div ref={googleBtnRef} style={{ display: "flex", justifyContent: "center", marginBottom: 10 }} />
            {authConfig.allowDevCodeLogin && <div className="divider">or local verification code</div>}
          </>
        )}

        {authConfig?.allowDevCodeLogin && (
          <form onSubmit={codeRequested ? handleVerifyCode : handleRequestCode}>
            <div className="field">
              <label htmlFor="ownerEmail">Owner Gmail address</label>
              <input
                id="ownerEmail"
                type="email"
                className="input"
                required
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="pedrov718@gmail.com"
              />
            </div>

            {codeRequested && (
              <div className="field">
                <label htmlFor="ownerCode">6-digit verification code (from server terminal)</label>
                <input
                  id="ownerCode"
                  type="text"
                  className="input"
                  required
                  inputMode="numeric"
                  value={loginCode}
                  onChange={(e) => setLoginCode(e.target.value)}
                  placeholder="123456"
                />
              </div>
            )}

            {authError && <p className="msg-err">{authError}</p>}
            {authInfo && <p className="msg-ok">{authInfo}</p>}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
              <button className="btn primary" type="submit">
                <Mail size={15} />
                {codeRequested ? "Verify & Sign in" : "Send Verification Code"}
              </button>
              {codeRequested && (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setCodeRequested(false);
                    setLoginCode("");
                  }}
                >
                  Change email
                </button>
              )}
            </div>
          </form>
        )}

        {!authConfig?.googleClientId && !authConfig?.allowDevCodeLogin && (
          <p className="msg-err">
            Neither GOOGLE_CLIENT_ID nor dev code login is enabled on the server.
          </p>
        )}
        {!authConfig?.allowDevCodeLogin && authError && <p className="msg-err">{authError}</p>}
      </div>
    </div>
  );
};
