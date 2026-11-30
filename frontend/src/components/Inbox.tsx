import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { getInbox, getInboxStatus, reviewInboxEvent, type Classification, type InboxPage, type InboxStatus } from "../lib/inbox-api";
import "./Inbox.css";

const labels: Record<Classification, string> = { INTERESTED: "Interested", NOT_INTERESTED: "Not interested", OOO_AUTOMATED: "Out of office / automated", OTHER: "Other" };
export default function Inbox({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [inbox, setInbox] = useState<InboxPage | null>(null);
  const [status, setStatus] = useState<InboxStatus | null>(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let busy = false;
    async function load() {
      if (busy) return; busy = true;
      try { const [data, health] = await Promise.all([getInbox(page, controller.signal), getInboxStatus(controller.signal)]); if (!controller.signal.aborted) { setInbox(data); setStatus(health); setError(null); } }
      catch (failure: unknown) { if (controller.signal.aborted) return; if (failure instanceof ApiError && failure.status === 401) onSessionExpired(); else setError(failure instanceof Error ? failure.message : "Could not load replies."); }
      finally { busy = false; }
    }
    void load(); const timer = window.setInterval(() => void load(), 3000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [page, reload, onSessionExpired]);

  async function review(id: string, action: "retry" | "dismiss") {
    if (pending) return;
    if (action === "dismiss" && !window.confirm("Mark this notification as unrelated? Queued emails for this mailbox may resume.")) return;
    setPending(id); setActionError(null);
    try { await reviewInboxEvent(id, action); setReload(value => value + 1); }
    catch (failure: unknown) { if (failure instanceof ApiError && failure.status === 401) onSessionExpired(); else setActionError(failure instanceof Error ? failure.message : "Could not update the notification."); }
    finally { setPending(null); }
  }
  return <section className="inbox-section" aria-labelledby="inbox-title">
    <div className="campaign-heading"><div><p className="eyebrow">KEEP THE CONVERSATION GOING</p><h2 id="inbox-title">Replies</h2><p>Matched campaign replies stop future follow-ups automatically.</p></div><button type="button" className="button button-secondary" disabled={pending !== null} onClick={() => setReload(value => value + 1)}>Reload replies</button></div>
    {(error || actionError) && <p className="form-error" role="alert">{actionError ?? error}</p>}
    <div className="inbox-connection"><span className={"inbox-connection-dot " + (status?.configured ? "ready" : "")} /><div><strong>{status ? status.configured ? "Signed reply webhook configured" : "Reply webhook awaiting setup" : "Checking reply connection..."}</strong><p>{status?.lastReceivedAt ? "Last notification: " + new Date(status.lastReceivedAt).toLocaleString() : "Replies will appear after a real campaign email receives a response."}</p></div></div>
    {status?.endpoint && <p className="inbox-endpoint">Webhook endpoint: <code>{status.endpoint}</code></p>}
    {!!status?.blocked && <p className="sending-hint">Incoming messages need checking. New sends from the affected mailbox wait until processing or review finishes.</p>}
    {!!status?.pending && <p className="campaign-help">Processing {status.pending} incoming notification{status.pending === 1 ? "" : "s"}...</p>}
    <div className="inbox-list">
      {!inbox ? <p className="campaign-empty-small" role="status">Loading replies...</p> : inbox.replies.length ? inbox.replies.map(reply => <article className="inbox-reply" key={reply.id}>
        <div className="inbox-reply-top"><div><h3>{reply.senderName || reply.sender}</h3><p>{reply.sender}</p></div><span className={"reply-classification " + reply.classification}>{labels[reply.classification]}</span></div>
        <h4>{reply.subject || "No subject"}</h4><p className="inbox-reply-meta">{reply.campaignName} · {new Date(reply.receivedAt).toLocaleString()}</p>
        <details><summary>Read reply</summary><pre>{reply.bodyText || "This reply has no readable message body."}</pre><p className="inbox-reply-meta">Received by {reply.mailboxEmail}</p></details>
      </article>) : <div className="campaign-empty"><h3>No matched replies yet</h3><p>Send a live campaign email, then reply from one of your controlled recipient inboxes. Dry runs do not send emails.</p></div>}
    </div>
    {inbox && inbox.total > 0 && <div className="prospect-pagination"><span>{(page - 1) * inbox.limit + 1}–{Math.min(page * inbox.limit, inbox.total)} of {inbox.total}</span><div><button type="button" className="text-button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="text-button" disabled={page * inbox.limit >= inbox.total} onClick={() => setPage(value => value + 1)}>Next</button></div></div>}
    {!!status?.events.length && <div className="inbox-review"><h3>Notifications needing attention</h3>{status.events.map(event => <article key={event.id}><div><strong>{event.subject || "Incoming notification"}</strong><span>{event.status}</span></div><p>{event.lastError}</p><div className="inbox-review-actions"><button type="button" className="button button-secondary" disabled={pending !== null} onClick={() => void review(event.id, "retry")}>{pending === event.id ? "Updating..." : "Retry processing"}</button>{!event.matched && <button type="button" className="text-button" disabled={pending !== null} onClick={() => void review(event.id, "dismiss")}>Mark unrelated</button>}</div></article>)}</div>}
  </section>;
}
