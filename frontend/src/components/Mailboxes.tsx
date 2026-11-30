import { useEffect, useState } from "react";
import {
  ApiError, disconnectMailbox, getMailboxes, refreshMailbox, startMailboxConnection,
  type Mailbox,
} from "../lib/api";

interface Notice { tone: "success" | "error" | "neutral"; message: string; }

function readNotice(): Notice | null {
  switch (new URLSearchParams(window.location.search).get("mailbox")) {
    case "connected": return { tone: "success", message: "Your mailbox is connected." };
    case "cancelled": return { tone: "neutral", message: "Mailbox connection was cancelled. You can try again." };
    case "invalid_state": return { tone: "error", message: "This connection attempt expired or belongs to another session. Please try again." };
    case "failed": return { tone: "error", message: "We could not connect your mailbox. Please try again." };
    default: return null;
  }
}

function providerName(provider: string) {
  const names: Record<string, string> = {
    google: "Google", microsoft: "Microsoft", imap: "IMAP", ews: "Exchange",
    icloud: "iCloud", yahoo: "Yahoo",
  };
  return names[provider] ?? provider;
}

const labels: Record<Mailbox["status"], string> = {
  connected: "Connected", needs_reauth: "Connection needs attention",
  disconnecting: "Disconnect pending", disconnected: "Disconnected",
};

export default function Mailboxes({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(readNotice);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("mailbox")) {
      url.searchParams.delete("mailbox");
      window.history.replaceState(window.history.state, "", url);
    }
    const pageShown = () => setConnecting(false);
    window.addEventListener("pageshow", pageShown);
    return () => window.removeEventListener("pageshow", pageShown);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await getMailboxes(controller.signal);
        if (controller.signal.aborted) return;
        setConfigured(result.configured);
        setMailboxes(result.mailboxes);
      } catch (failure: unknown) {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
        else setError(failure instanceof Error ? failure.message : "Could not load mailboxes.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [reload, onSessionExpired]);

  async function connect(mailboxId?: string) {
    if (connecting || pending) return;
    setConnecting(true);
    setError(null);
    setNotice(null);
    try {
      const url = await startMailboxConnection(mailboxId);
      window.location.assign(url);
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
      else setError(failure instanceof Error ? failure.message : "Could not start mailbox sign-in.");
      setConnecting(false);
    }
  }

  async function perform(mailbox: Mailbox, action: "refresh" | "disconnect") {
    if (pending || connecting) return;
    if (action === "disconnect" && !window.confirm("Disconnect " + mailbox.email + " from LeadGPT?")) return;
    setPending(mailbox.id);
    setError(null);
    setNotice(null);
    try {
      if (action === "disconnect") {
        await disconnectMailbox(mailbox.id);
        setNotice({ tone: "success", message: "Mailbox disconnected." });
      } else {
        await refreshMailbox(mailbox.id);
      }
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
      else setError(failure instanceof Error ? failure.message : "The mailbox could not be updated.");
    } finally {
      setPending(null);
      setReload(value => value + 1);
    }
  }

  function reloadList() {
    setError(null);
    setLoading(true);
    setReload(value => value + 1);
  }

  return (
    <section className="mailbox-section" aria-labelledby="mailboxes-title">
      <div className="mailbox-heading">
        <div>
          <p className="eyebrow">EMAIL CONNECTIONS</p>
          <h2 id="mailboxes-title">Mailboxes</h2>
          <p>Connect an email account to send your outreach.</p>
        </div>
        <button className="button button-primary mailbox-connect" onClick={() => void connect()} disabled={loading || !configured || connecting || pending !== null}>
          {connecting ? "Opening sign-in..." : "Connect mailbox"}
        </button>
      </div>

      {notice && (
        <div className={"mailbox-notice " + notice.tone} role={notice.tone === "error" ? "alert" : "status"}>
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notification">Dismiss</button>
        </div>
      )}
      {error && <div className="form-error" role="alert">{error}</div>}

      <div className="mailbox-list">
        {loading ? <p className="mailbox-empty" role="status">Loading mailboxes...</p> : (
          <>
            {!configured && (
              <p className="mailbox-empty">Mailbox connection is not configured on the server.</p>
            )}
            {configured && mailboxes.length === 0 && (
              <div className="mailbox-empty">
                <div className="mailbox-empty-icon" aria-hidden="true">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <path d="m4 7 8 6 8-6" />
                  </svg>
                </div>
                <h3>No mailbox connected yet</h3>
                <p>Choose Connect mailbox to sign in to your email account.</p>
              </div>
            )}
            {mailboxes.map(mailbox => (
              <article className="mailbox-row" key={mailbox.id}>
                <div className="mailbox-row-top">
                  <div className="mailbox-details">
                    <h3>{mailbox.email}</h3>
                    <p>{providerName(mailbox.provider)} · Updated {new Date(mailbox.lastCheckedAt).toLocaleString()}</p>
                  </div>
                  <span className={"mailbox-status " + mailbox.status}>{labels[mailbox.status]}</span>
                </div>
                <div className="mailbox-actions">
                  {mailbox.status === "needs_reauth" && (
                    <button className="button button-secondary" onClick={() => void connect(mailbox.id)} disabled={!configured || connecting || pending !== null}>Reconnect</button>
                  )}
                  {mailbox.status !== "disconnecting" && (
                    <button className="button button-secondary" onClick={() => void perform(mailbox, "refresh")} disabled={!configured || connecting || pending !== null}>Check status</button>
                  )}
                  <button className="button button-secondary disconnect-button" onClick={() => void perform(mailbox, "disconnect")} disabled={!configured || connecting || pending !== null}>
                    {pending === mailbox.id ? "Updating..." : mailbox.status === "disconnecting" ? "Retry disconnect" : "Disconnect"}
                  </button>
                </div>
              </article>
            ))}
          </>
        )}
      </div>
      <div className="mailbox-footer">
        <p>You will choose your email account on the sign-in screen.</p>
        <button className="text-button" type="button" onClick={reloadList} disabled={loading || pending !== null || connecting}>Reload mailboxes</button>
      </div>
    </section>
  );
}
