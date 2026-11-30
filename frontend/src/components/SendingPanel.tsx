import { useEffect, useRef, useState } from "react";
import { ApiError, type Mailbox } from "../lib/api";
import type { Campaign } from "../lib/campaigns-api";
import { activateCampaign, getSendingConfig, getSendingReport, saveSendingMailbox, stopCampaign, type SendingConfig, type SendingReport, type SendMode } from "../lib/sending-api";
import "./SendingPanel.css";

interface Props {
  campaign: Campaign; dirty: boolean; busy: boolean;
  onUpdated: (campaign: Campaign) => void;
  onMailboxSaved: (campaign: Campaign, mailbox: Mailbox) => void;
  onPending: (value: "activate" | "stop" | "mailbox" | null) => void;
  onSessionExpired: () => void;
}
const dateLabel = (value: string) => new Date(value).toLocaleString();

export default function SendingPanel({ campaign, dirty, busy, onUpdated, onMailboxSaved, onPending, onSessionExpired }: Props) {
  const [config, setConfig] = useState<SendingConfig | null>(null);
  const [report, setReport] = useState<SendingReport | null>(null);
  const [mailbox, setMailbox] = useState<Mailbox | null>(null);
  const [selectedMailbox, setSelectedMailbox] = useState("");
  const [mode, setMode] = useState<SendMode>("dry_run");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const requestSequence = useRef(0);
  const mutationPending = useRef(false);
  const id = campaign.id;

  useEffect(() => {
    const controller = new AbortController(); let inFlight = false;
    async function load() {
      if (mutationPending.current || inFlight) return;
      inFlight = true; const sequence = ++requestSequence.current;
      try {
        const [settings, result] = await Promise.all([getSendingConfig(controller.signal), getSendingReport(id, controller.signal)]);
        if (controller.signal.aborted || sequence !== requestSequence.current || mutationPending.current) return;
        setConfig(settings); setReport(result.report); setMailbox(result.mailbox); setLoadError(null);
        if (result.campaign.status !== "draft") onUpdated(result.campaign);
      } catch (failure: unknown) {
        if (controller.signal.aborted || sequence !== requestSequence.current) return;
        if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
        else setLoadError(failure instanceof Error ? failure.message : "Could not load sending status.");
      } finally { inFlight = false; }
    }
    void load(); const timer = window.setInterval(() => void load(), 3000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [id, reload, onUpdated, onSessionExpired]);
  useEffect(() => { setError(null); }, [campaign.revision]);

  const mailboxReady = mailbox?.id === campaign.mailboxId && mailbox.status === "connected";
  const availableMailboxes = config?.connectedMailboxes ?? [];
  const mailboxChoice = availableMailboxes.some(value => value.id === selectedMailbox) ? selectedMailbox
    : availableMailboxes.length === 1 ? availableMailboxes[0]!.id : "";
  async function perform(action: "activate" | "stop" | "mailbox") {
    if (busy || pending) return;
    if (action === "activate" && (!confirmed || dirty || campaign.prospectCount < 5 || !mailboxReady)) return;
    if (action === "mailbox" && (!mailboxChoice || campaign.status !== "draft")) return;
    if (action === "activate" && mode === "live" && !window.confirm("Send real emails to the " + campaign.prospectCount + " controlled recipients in this campaign?")) return;
    if (action === "stop" && !window.confirm("Stop this campaign and cancel its queued follow-ups?")) return;
    mutationPending.current = true; requestSequence.current++; setPending(true); onPending(action); setError(null);
    try {
      if (action === "mailbox") {
        const result = await saveSendingMailbox(campaign, mailboxChoice);
        setMailbox(result.mailbox); setSelectedMailbox(""); onMailboxSaved(result.campaign, result.mailbox);
      } else {
        const updated = action === "activate" ? await activateCampaign(campaign, mode) : await stopCampaign(campaign.id);
        onUpdated(updated);
      }
      setConfirmed(false); setReload(value => value + 1);
    } catch (failure: unknown) {
      if (failure instanceof ApiError && failure.status === 401) onSessionExpired();
      else setError(failure instanceof Error ? failure.message : "The campaign could not be updated.");
    } finally { mutationPending.current = false; setPending(false); onPending(null); }
  }

  const active = campaign.status === "active" || campaign.status === "activating";
  const workerOnline = campaign.mode === "live" || mode === "live" ? config?.workers.liveOnline : config?.workers.online;
  return <section className="campaign-subsection sending-panel" aria-labelledby="sending-title">
    <div className="campaign-section-title"><h4 id="sending-title">Sending</h4><span className={"worker-indicator " + (workerOnline ? "online" : "")}><i />{config ? workerOnline ? "Worker online" : "Worker offline" : "Checking worker..."}</span></div>
    {(error || loadError) && <p className="form-error" role="alert">{error ?? loadError}</p>}
    {campaign.status === "draft" ? <>
      <div className={"sending-mailbox-card " + (mailboxReady ? "ready" : "")} role="group" aria-label="Campaign sending mailbox">
        <div className="sending-mailbox-card-heading"><h5>Campaign sending mailbox</h5><button type="button" className="text-button" disabled={busy || pending} onClick={() => setReload(value => value + 1)}>Refresh connection status</button></div>
        {!report || !config ? <p className="campaign-help">Checking the saved mailbox connection...</p> : mailboxReady ? <p className="sending-mailbox-ready"><strong>{mailbox.email}</strong><span>Connected</span></p> : <>
          <p className="campaign-help">The mailbox connection saved on this draft is unavailable. Choose your connected account and click Use this mailbox.</p>
          {availableMailboxes.length ? <div className="sending-mailbox-choice"><label>Connected account<select aria-label="Connected account for this campaign" value={mailboxChoice} disabled={busy || pending} onChange={event => setSelectedMailbox(event.target.value)}><option value="">Choose a connected account</option>{availableMailboxes.map(value => <option key={value.id} value={value.id}>{value.email}</option>)}</select></label><button type="button" className="button button-secondary" disabled={!mailboxChoice || busy || pending} onClick={() => void perform("mailbox")}>{pending ? "Saving..." : "Use this mailbox"}</button></div> : <p className="sending-hint">Connect your email account under Mailboxes at the top of this page, then refresh the connection status here.</p>}
        </>}
      </div>
      <p className="campaign-help">Start a dry run to simulate this sequence and check the job results. Use a new campaign for a later live send.</p>
      <fieldset className="send-mode-options" disabled={busy || pending || !config}>
        <legend>Sending mode</legend>
        <label><input type="radio" name={"send-mode-" + id} value="dry_run" checked={mode === "dry_run"} onChange={() => setMode("dry_run")} /><span>Dry run<small>Simulates emails without sending them</small></span></label>
        {config?.liveEnabled && <label><input type="radio" name={"send-mode-" + id} value="live" checked={mode === "live"} onChange={() => setMode("live")} /><span>Live sending<small>Sends real emails from your connected mailbox</small></span></label>}
      </fieldset>
      {campaign.prospectCount < 5 && <p className="sending-hint">Import at least 5 unique controlled addresses. This draft has {campaign.prospectCount}.</p>}
      <label className="csv-confirm"><input type="checkbox" checked={confirmed} disabled={busy || pending} onChange={event => setConfirmed(event.target.checked)} /><span>I control every recipient address and have reviewed all email steps.</span></label>
      <div className="sending-activate"><button type="button" className="button button-primary" disabled={!config || !mailboxReady || dirty || !confirmed || busy || pending || campaign.prospectCount < 5 || (mode === "live" && !config.liveEnabled)} onClick={() => void perform("activate")}>{pending ? "Starting..." : mode === "dry_run" ? "Start dry run" : "Activate live sending"}</button><p>{dirty ? "Save your draft before activation." : "The mode and sequence are fixed after activation."}</p></div>
    </> : <div className="sending-mode-summary"><div><span className={"sending-mode-badge " + campaign.mode}>{campaign.mode === "dry_run" ? "DRY RUN" : "LIVE"}</span><p>{campaign.mode === "dry_run" ? "These jobs are simulated. Your real sent count stays separate." : "This campaign sends real emails to your controlled test recipients."}</p></div>{active && <button type="button" className="button button-secondary stop-campaign" disabled={busy || pending} onClick={() => void perform("stop")}>{pending ? "Stopping..." : "Stop campaign"}</button>}</div>}
    {config && !workerOnline && <p className="sending-hint">Start the separate worker to process queued emails.</p>}
    {report && campaign.mode && <>
      <div className="sending-stats" aria-label="Sending counts">
        {[['Sent', report.counts.sent], ['Simulated', report.counts.simulated], ['Queued', report.counts.queued], ['Processing', report.counts.claimed + report.counts.sending], ['Failed', report.counts.failed], ['Needs review', report.counts.unknown]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
      </div>
      {report.quota && <p className="campaign-help sending-quota">{campaign.mode === "dry_run" ? "Simulated" : "Live"} mailbox quota used or reserved today: <strong>{report.quota.used} / {report.quota.limit}</strong>. Resets at 00:00 UTC.</p>}
      {report.nextDueAt && <p className="campaign-help">Next queued job: {dateLabel(report.nextDueAt)}. Follow-up delays start after the previous successful {campaign.mode === "dry_run" ? "simulation" : "send"}.</p>}
      {report.counts.unknown > 0 && <p className="sending-hint">Some sends have an unconfirmed outcome. Check the mailbox’s Sent Items before considering a manual retry.</p>}
      <div className="campaign-section-title"><h4>Recent jobs</h4><span>Updates every 3 seconds</span></div>
      {report.jobs.length ? <div className="campaign-table-wrap" tabIndex={0} role="region" aria-label="Sending jobs"><table><thead><tr><th>Recipient</th><th>Step</th><th>Status</th><th>Attempts</th><th>Scheduled for</th></tr></thead><tbody>{report.jobs.map(job => <tr key={job.id}><td>{job.recipient}{job.lastError && <small className="job-reason">{job.lastError}</small>}</td><td>{job.stepNumber}</td><td><span className={"job-badge " + job.status}>{job.status === "unknown" ? "Needs review" : job.status}</span></td><td>{job.attempts}</td><td>{dateLabel(job.dueAt)}</td></tr>)}</tbody></table></div> : <p className="campaign-empty-small">Jobs will appear after activation.</p>}
    </>}
  </section>;
}
