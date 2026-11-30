import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, getCurrentOperator, login, logout, type Operator } from "./lib/api";
import Mailboxes from "./components/Mailboxes";
import Campaigns from "./components/Campaigns";
import Dashboard from "./components/Dashboard";
import Inbox from "./components/Inbox";
import "./App.css";

type SessionState =
  | { status: "checking" }
  | { status: "anonymous" }
  | { status: "authenticated"; operator: Operator }
  | { status: "unavailable"; message: string };

function Brand() {
  return (
    <div className="brand" aria-label="LeadGPT">
      <span className="brand-mark" aria-hidden="true">L<span /></span>
      <span>Lead<span className="brand-light">GPT</span></span>
    </div>
  );
}

function LoginForm({ onLogin }: { onLogin: (operator: Operator) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);

    try {
      const operator = await login(email.trim(), password);
      setPassword("");
      onLogin(operator);
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "Sign-in failed. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="form-content">
      <p className="eyebrow">WELCOME BACK</p>
      <h1>Sign in to your<br className="desktop-break" /> workspace.</h1>
      <p className="form-intro">A good conversation starts with a connection.</p>

      <form onSubmit={submit} aria-busy={pending}>
        <label htmlFor="login-email">Email address</label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="you@company.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          disabled={pending}
        />

        <label htmlFor="login-password">Password</label>
        <div className="password-field">
          <input
            id="login-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            maxLength={72}
            disabled={pending}
          />
          <button
            type="button"
            className="password-toggle"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((visible) => !visible)}
            disabled={pending}
          >
            {showPassword ? "Hide" : "Show"}
          </button>
        </div>

        {error && <div className="form-error" role="alert">{error}</div>}

        <button className="button button-primary" type="submit" disabled={pending}>
          {pending ? "Signing in..." : "Sign in"}
          {!pending && (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M5 19 19 5M5 5h14v14" />
            </svg>
          )}
        </button>
      </form>
      <p className="form-note">Your workspace. Your next conversation.</p>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState<SessionState>({ status: "checking" });
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const handleSessionExpired = useCallback(() => setSession({ status: "anonymous" }), []);

  useEffect(() => {
    const controller = new AbortController();
    async function restoreSession() {
      try {
        const operator = await getCurrentOperator(controller.signal);
        if (!controller.signal.aborted) setSession({ status: "authenticated", operator });
      } catch (failure: unknown) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) {
          setSession({ status: "anonymous" });
        } else {
          setSession({
            status: "unavailable",
            message: failure instanceof Error ? failure.message : "Please try again.",
          });
        }
      }
    }
    void restoreSession();
    return () => controller.abort();
  }, [retry]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setLogoutError(null);
    try {
      await logout();
      setSession({ status: "anonymous" });
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) {
        setSession({ status: "anonymous" });
      } else {
        setLogoutError(failure instanceof Error ? failure.message : "Could not sign out. Please try again.");
      }
    } finally {
      setSigningOut(false);
    }
  }

  if (session.status === "authenticated") {
    const { operator } = session;
    return (
      <div className="account-page">
        <header className="workspace-header">
          <Brand />
          <span className="workspace-label">YOUR WORKSPACE</span>
        </header>
        <main className="account-main">
          <p className="eyebrow">YOUR ACCOUNT</p>
          <h1>Good to have you here.</h1>
          <p className="account-intro">You are signed in to LeadGPT.</p>
          <section className="account-card" aria-labelledby="account-title">
            <div className="account-card-heading">
              <div className="avatar" aria-hidden="true">{operator.email.charAt(0).toUpperCase()}</div>
              <div>
                <h2 id="account-title">Signed-in account</h2>
                <p className="account-email">{operator.email}</p>
              </div>
              <span className="status-badge"><span /> Signed in</span>
            </div>
            {logoutError && <div className="form-error" role="alert">{logoutError}</div>}
            <div className="account-card-footer">
              <p>You can sign out whenever you are finished.</p>
              <button className="button button-secondary" onClick={signOut} disabled={signingOut}>
                {signingOut ? "Signing out..." : "Sign out"}
              </button>
            </div>
          </section>
          <Dashboard onSessionExpired={handleSessionExpired} />
          <Mailboxes onSessionExpired={handleSessionExpired} />
          <Campaigns onSessionExpired={handleSessionExpired} />
          <Inbox onSessionExpired={handleSessionExpired} />
        </main>
        <footer className="workspace-footer">LeadGPT · Outreach workspace</footer>
      </div>
    );
  }

  return (
    <main className="auth-page">
      <section className="story-panel" aria-label="LeadGPT workspace">
        <Brand />
        <div className="story-content">
          <span className="story-kicker">MAKE THE FIRST CONNECTION.</span>
          <h2>Better outreach.<br />Better conversations.</h2>
          <p>A little less follow-up.<br />A little more possibility.</p>
        </div>
        <p className="story-footer">Your next conversation starts here.</p>
      </section>

      <section className="form-panel" aria-label="Account access">
        <div className="access-label"><span /> WORKSPACE ACCESS</div>
        {session.status === "checking" && (
          <div className="state-content" role="status">
            <span className="loading-dot" aria-hidden="true" />
            <h1>Opening your workspace...</h1>
            <p>One moment while we check your session.</p>
          </div>
        )}
        {session.status === "anonymous" && (
          <LoginForm onLogin={(operator) => setSession({ status: "authenticated", operator })} />
        )}
        {session.status === "unavailable" && (
          <div className="state-content">
            <p className="eyebrow">LET'S TRY THAT AGAIN</p>
            <h1>We could not open your workspace.</h1>
            <p role="alert">{session.message}</p>
            <button
              className="button button-primary"
              onClick={() => {
                setSession({ status: "checking" });
                setRetry((value) => value + 1);
              }}
            >
              Try again
            </button>
          </div>
        )}
        <footer className="access-footer">LeadGPT · Outreach workspace</footer>
      </section>
    </main>
  );
}
