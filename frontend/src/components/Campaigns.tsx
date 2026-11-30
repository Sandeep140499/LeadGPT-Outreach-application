import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ApiError, getMailboxes, type Mailbox } from "../lib/api";
import {
  getCampaign, getCampaigns, getDefaultSteps, getEmailPreview, getProspects, importProspects, saveCampaign,
  type Campaign, type CampaignInput, type CampaignStep, type CampaignSummary,
  type EmailPreview, type ImportReport, type ProspectPage,
} from "../lib/campaigns-api";
import "./Campaigns.css";
import SendingPanel from "./SendingPanel";

function summary(campaign: Campaign): CampaignSummary {
  const { steps, ...rest } = campaign;
  return { ...rest, stepCount: steps.length };
}
function fields(campaign: Campaign): CampaignInput {
  return { name: campaign.name, mailboxId: campaign.mailboxId, steps: campaign.steps };
}
function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : "The request failed. Please try again.";
}

interface EditorProps {
  initial: Campaign | null;
  defaultSteps: CampaignStep[];
  mailboxes: Mailbox[];
  onSaved: (campaign: Campaign) => void;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onSessionExpired: () => void;
}

function CampaignEditor({ initial, defaultSteps, mailboxes, onSaved, onDirty, onBusy, onSessionExpired }: EditorProps) {
  const [record, setRecord] = useState(initial);
  const [input, setInput] = useState<CampaignInput>(() => initial ? fields(initial) : {
    name: "", mailboxId: mailboxes.find(row => row.status === "connected")?.id ?? "",
    steps: defaultSteps.map(step => ({ ...step })),
  });
  const [busy, setBusy] = useState<"save" | "import" | "preview" | "activate" | "stop" | "mailbox" | null>(null);
  const [mailboxOverride, setMailboxOverride] = useState<Mailbox | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [prospects, setProspects] = useState<ProspectPage | null>(null);
  const [loadingProspects, setLoadingProspects] = useState(false);
  const [prospectError, setProspectError] = useState<string | null>(null);
  const [prospectId, setProspectId] = useState("");
  const [stepNumber, setStepNumber] = useState(1);
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const dirty = !record || JSON.stringify(input) !== JSON.stringify(fields(record));
  const editable = !record || record.status === "draft";
  const campaignId = record?.id;
  const campaignStatus = record?.status;
  const mailboxOptions = mailboxOverride ? [...mailboxes.filter(value => value.id !== mailboxOverride.id), mailboxOverride] : mailboxes;
  const mailboxSaved = useCallback((fresh: Campaign, mailbox: Mailbox) => {
    setRecord(fresh); setInput(current => ({ ...current, mailboxId: mailbox.id })); setMailboxOverride(mailbox); onSaved(fresh);
    setNotice("Sending mailbox saved. Save any remaining draft changes, then start the dry run below.");
  }, [onSaved]);
  const runtimeUpdated = useCallback((fresh: Campaign) => {
    setRecord(fresh);
    if (fresh.status !== "draft") setInput(fields(fresh));
    onSaved(fresh);
  }, [onSaved]);

  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);
  useEffect(() => { onBusy(busy !== null); return () => onBusy(false); }, [busy, onBusy]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!campaignId) return;
    const controller = new AbortController();
    let inFlight = false;
    setLoadingProspects(true);
    setProspectError(null);
    async function load() {
      if (inFlight) return;
      inFlight = true;
      try {
        const result = await getProspects(campaignId!, page, controller.signal);
        if (controller.signal.aborted) return;
        setProspects(result);
        setProspectId(value => result.prospects.some(row => row.id === value) ? value : result.prospects[0]?.id ?? "");
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) onSessionExpired();
        else setProspectError(failureMessage(error));
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoadingProspects(false);
      }
    }
    setPreview(null);
    void load();
    const timer = campaignStatus === "active" || campaignStatus === "activating" ? window.setInterval(() => void load(), 3000) : null;
    return () => { controller.abort(); if (timer !== null) window.clearInterval(timer); };
  }, [campaignId, campaignStatus, page, reload, onSessionExpired]);

  function failed(error: unknown) {
    if (error instanceof ApiError && error.status === 401) onSessionExpired();
    else setError(failureMessage(error));
  }
  function editStep(index: number, change: Partial<CampaignStep>) {
    setPreview(null);
    setNotice(null);
    setInput(value => ({ ...value, steps: value.steps.map((step, position) => position === index ? { ...step, ...change } : step) }));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !editable) return;
    setBusy("save"); setError(null); setNotice(null); setPreview(null);
    try {
      const saved = await saveCampaign(input, record);
      setRecord(saved); setInput(fields(saved)); onSaved(saved);
      setStepNumber(value => Math.min(value, saved.steps.length));
      setNotice("Draft saved. You can import contacts and preview the sequence below.");
    } catch (error: unknown) { failed(error); }
    finally { setBusy(null); }
  }
  async function upload() {
    if (!record || !file || !confirmed || dirty || busy || !editable) return;
    setBusy("import"); setError(null); setNotice(null);
    try {
      if (file.size > 256 * 1024) throw new Error("Choose a CSV file that is 256 KB or smaller.");
      const result = await importProspects(record.id, await file.text());
      const updated = { ...record, prospectCount: result.prospectCount };
      setRecord(updated); onSaved(updated); setReport(result.report);
      setPage(1); setReload(value => value + 1);
    } catch (error: unknown) { failed(error); }
    finally { setBusy(null); }
  }
  async function showPreview() {
    if (!record || !prospectId || dirty || busy) return;
    setBusy("preview"); setError(null); setPreview(null);
    try { setPreview(await getEmailPreview(record.id, prospectId, stepNumber)); }
    catch (error: unknown) { failed(error); }
    finally { setBusy(null); }
  }

  return (
    <div className="campaign-editor" aria-busy={busy !== null}>
      <div className="campaign-editor-heading">
        <div><p className="eyebrow">{record ? "CAMPAIGN DETAILS" : "NEW CAMPAIGN"}</p><h3>{record?.name ?? "Start with a draft"}</h3></div>
        <span className="campaign-badge">{record?.status ?? "Unsaved"}</span>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {notice && <p className="campaign-notice" role="status">{notice}</p>}
      <form onSubmit={save}>
        <fieldset disabled={busy !== null || !editable} className="campaign-fields">
          <div className="campaign-fields-grid">
            <label>Campaign name<input required maxLength={120} placeholder="My first outreach campaign" value={input.name} onChange={event => { setInput(value => ({ ...value, name: event.target.value })); setNotice(null); }} /></label>
            <label>Sending mailbox<select aria-label="Sending mailbox" required value={input.mailboxId} onChange={event => { setInput(value => ({ ...value, mailboxId: event.target.value })); setNotice(null); }}>
              <option value="">Choose a connected mailbox</option>
              {mailboxOptions.filter(row => row.status === "connected" || row.id === input.mailboxId).map(row => <option key={row.id} value={row.id} disabled={row.status !== "connected"}>{row.email}{row.status === "connected" ? "" : " (not connected)"}</option>)}
            </select></label>
          </div>
          <div className="campaign-section-title"><h4>Email sequence</h4><span>{input.steps.length} steps</span></div>
          <p className="campaign-help">Personalize with <code>{"{{firstName}}"}</code>, <code>{"{{lastName}}"}</code>, <code>{"{{email}}"}</code>, <code>{"{{company}}"}</code> or <code>{"{{title}}"}</code>.</p>
          {input.steps.map((step, index) => (
            <div className="sequence-step" key={step.stepNumber}>
              <div className="sequence-step-heading"><h5><span>{step.stepNumber}</span>{index === 0 ? "First email" : "Follow-up " + index}</h5>
                {index > 0 && input.steps.length > 2 && <button type="button" className="text-button" onClick={() => { setPreview(null); setInput(value => ({ ...value, steps: value.steps.filter((_, position) => position !== index).map((item, position) => ({ ...item, stepNumber: position + 1 })) })); }}>Remove step {step.stepNumber}</button>}
              </div>
              {index === 0 ? <p className="step-delay-note">Ready when the campaign starts.</p> : <label className="step-delay">Wait after the previous successful send<div><input aria-label={"Step " + step.stepNumber + " delay in minutes"} type="number" min={0} max={43200} step={1} required value={Number.isNaN(step.delayMinutes) ? "" : step.delayMinutes} onChange={event => editStep(index, { delayMinutes: event.target.valueAsNumber })} /><span>minutes</span></div></label>}
              <label>Subject<input aria-label={"Step " + step.stepNumber + " subject"} required maxLength={255} value={step.subject} onChange={event => editStep(index, { subject: event.target.value })} /></label>
              <label>Email body<textarea aria-label={"Step " + step.stepNumber + " body"} required maxLength={20000} rows={7} value={step.body} onChange={event => editStep(index, { body: event.target.value })} /></label>
            </div>
          ))}
          {input.steps.length < 5 && <button type="button" className="text-button add-step" onClick={() => setInput(value => ({ ...value, steps: [...value.steps, { stepNumber: value.steps.length + 1, delayMinutes: 5, subject: "", body: "" }] }))}>+ Add email step</button>}
        </fieldset>
        {editable && <div className="campaign-save"><p>{dirty ? "You have unsaved changes." : "All changes saved."}</p><button className="button button-primary" type="submit" disabled={busy !== null || !dirty}>{busy === "save" ? "Saving..." : "Save draft"}</button></div>}
      </form>

      {!record ? <p className="campaign-save-first">Save your draft to import prospects and preview emails.</p> : (
        <>
          <section className="campaign-subsection" aria-labelledby="csv-title">
            <div className="campaign-section-title"><h4 id="csv-title">Import prospects</h4><span>{record.prospectCount} total</span></div>
            {editable ? <>
              <p className="campaign-help">Use a CSV with these headers: <code>firstName,lastName,email,company,title</code>. Up to 500 rows, 256 KB. Replace the sample email addresses with addresses you control.</p>
              <label className="csv-file-label" htmlFor="prospect-csv">Choose CSV file</label>
              <input id="prospect-csv" className="csv-file" type="file" accept=".csv,text/csv" disabled={busy !== null} onChange={event => { setFile(event.target.files?.[0] ?? null); setConfirmed(false); setReport(null); setError(null); }} />
              <label className="csv-confirm"><input type="checkbox" checked={confirmed} disabled={busy !== null} onChange={event => setConfirmed(event.target.checked)} /><span>I control all email addresses in this CSV.</span></label>
              <div className="csv-import-action"><button className="button button-secondary" type="button" onClick={() => void upload()} disabled={!file || !confirmed || dirty || busy !== null}>{busy === "import" ? "Importing..." : "Import CSV"}</button><p>{dirty ? "Save your changes before importing." : "Repeated addresses are skipped; existing contacts keep their details."}</p></div>
            </> : <p className="campaign-help">Prospects can be imported while the campaign is a draft.</p>}
            {report && <div className="import-report">
              <p className="import-counts" role="status"><strong>{report.importedCount} imported</strong><span>{report.duplicateCount} duplicate{report.duplicateCount === 1 ? "" : "s"} skipped</span><span>{report.invalidCount} invalid</span></p>
              <details><summary>View results for all {report.totalRows} rows</summary><div className="campaign-table-wrap"><table><thead><tr><th>CSV line</th><th>Email</th><th>Result</th><th>Details</th></tr></thead><tbody>{report.rows.map(row => <tr key={row.row}><td>{row.row}</td><td>{row.email ?? "—"}</td><td>{row.status}</td><td>{row.message}</td></tr>)}</tbody></table></div></details>
            </div>}
          </section>
          <section className="campaign-subsection" aria-labelledby="prospects-title">
            <div className="campaign-section-title"><h4 id="prospects-title">Prospects</h4><button type="button" className="text-button" disabled={loadingProspects || busy !== null} onClick={() => setReload(value => value + 1)}>Reload prospects</button></div>
            {prospectError && <p className="form-error" role="alert">{prospectError}</p>}
            {loadingProspects ? <p className="campaign-help" role="status">Loading prospects...</p> : prospects?.prospects.length ? <>
              <div className="campaign-table-wrap" tabIndex={0} role="region" aria-label="Prospect list"><table><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>{record.mode === "dry_run" ? "Simulated steps" : "Sent steps"}</th><th>Status</th></tr></thead><tbody>{prospects.prospects.map(row => <tr key={row.id}><td>{row.firstName} {row.lastName}</td><td>{row.email}</td><td>{row.company || "—"}</td><td>{record.mode === "dry_run" ? row.simulatedStep : row.currentStep} / {record.steps.length}</td><td><span className="campaign-badge">{row.status === "pending" ? "Not started" : row.status}</span></td></tr>)}</tbody></table></div>
              <div className="prospect-pagination"><span>{(page - 1) * prospects.limit + 1}–{Math.min(page * prospects.limit, prospects.total)} of {prospects.total}</span><div><button type="button" className="text-button" disabled={page <= 1 || busy !== null} onClick={() => setPage(value => value - 1)}>Previous</button><button type="button" className="text-button" disabled={page * prospects.limit >= prospects.total || busy !== null} onClick={() => setPage(value => value + 1)}>Next</button></div></div>
            </> : <p className="campaign-empty-small">No prospects yet. Import a CSV above to add your contacts.</p>}
          </section>
          <section className="campaign-subsection" aria-labelledby="preview-title">
            <div className="campaign-section-title"><h4 id="preview-title">Personalized preview</h4><span>Saved sequence</span></div>
            <p className="campaign-help">Choose a contact from the current page and review the email they will receive.</p>
            <div className="preview-controls">
              <label>Prospect<select aria-label="Prospect" value={prospectId} disabled={busy !== null || loadingProspects || !prospects?.prospects.length} onChange={event => { setProspectId(event.target.value); setPreview(null); }}><option value="">Choose a prospect</option>{prospects?.prospects.map(row => <option key={row.id} value={row.id}>{row.firstName} — {row.email}</option>)}</select></label>
              <label>Email step<select aria-label="Email step" value={stepNumber} disabled={busy !== null} onChange={event => { setStepNumber(Number(event.target.value)); setPreview(null); }}>{record.steps.map(step => <option key={step.stepNumber} value={step.stepNumber}>Step {step.stepNumber}</option>)}</select></label>
              <button type="button" className="button button-secondary" disabled={!prospectId || dirty || busy !== null || loadingProspects} onClick={() => void showPreview()}>{busy === "preview" ? "Loading..." : "Preview email"}</button>
            </div>
            {dirty && <p className="campaign-help">Save your changes to preview the updated sequence.</p>}
            {preview && <article className="email-preview" aria-label="Email preview"><dl><div><dt>To</dt><dd>{preview.recipient}</dd></div><div><dt>Subject</dt><dd>{preview.subject}</dd></div></dl><pre>{preview.body}</pre></article>}
          </section>
          <SendingPanel campaign={record} dirty={dirty} busy={busy !== null} onUpdated={runtimeUpdated} onMailboxSaved={mailboxSaved} onPending={setBusy} onSessionExpired={onSessionExpired} />
        </>
      )}
    </div>
  );
}

export default function Campaigns({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [defaultSteps, setDefaultSteps] = useState<CampaignStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [newVersion, setNewVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [editorBusy, setEditorBusy] = useState(false);
  const onDirty = useCallback((value: boolean) => setDirty(value), []);
  const onBusy = useCallback((value: boolean) => setEditorBusy(value), []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const [list, connections, steps] = await Promise.all([getCampaigns(controller.signal), getMailboxes(controller.signal), getDefaultSteps(controller.signal)]);
        if (controller.signal.aborted) return;
        setCampaigns(list); setMailboxes(connections.mailboxes); setDefaultSteps(steps);
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) onSessionExpired();
        else setError(failureMessage(error));
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load();
    return () => controller.abort();
  }, [reload, onSessionExpired]);

  function canSwitch() { return !dirty || window.confirm("Discard the unsaved changes in this draft?"); }
  function startNew() {
    if (editorBusy || !canSwitch()) return;
    setEditing(null); setShowEditor(true); setNewVersion(value => value + 1); setDirty(false); setError(null);
  }
  async function open(id: string) {
    if (opening || editorBusy || !canSwitch()) return;
    setOpening(true); setError(null);
    try {
      const [campaign, connections] = await Promise.all([getCampaign(id), getMailboxes()]);
      setMailboxes(connections.mailboxes); setEditing(campaign); setNewVersion(value => value + 1); setShowEditor(true); setDirty(false);
    }
    catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) onSessionExpired();
      else setError(failureMessage(error));
    } finally { setOpening(false); }
  }
  const saved = useCallback((campaign: Campaign) => {
    setEditing(campaign);
    setCampaigns(rows => [summary(campaign), ...rows.filter(row => row.id !== campaign.id)]);
  }, []);

  return (
    <section className="campaign-section" aria-labelledby="campaigns-title">
      <div className="campaign-heading"><div><p className="eyebrow">PLAN YOUR OUTREACH</p><h2 id="campaigns-title">Campaigns</h2><p>Build your sequence, add contacts, and make every email personal.</p></div><button className="button button-primary" type="button" onClick={startNew} disabled={loading || opening || editorBusy || !defaultSteps.length}>+ New campaign</button></div>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="campaign-list">
        {loading ? <p className="campaign-empty-small" role="status">Loading campaigns...</p> : campaigns.length ? campaigns.map(row => <article className={"campaign-list-row" + (editing?.id === row.id ? " selected" : "")} key={row.id}><div><h3>{row.name}</h3><p>{row.stepCount} email steps · {row.prospectCount} prospect{row.prospectCount === 1 ? "" : "s"}</p></div><span className="campaign-badge">{row.status}</span><button type="button" className="button button-secondary" aria-label={"Open campaign " + row.name} disabled={opening || editorBusy} onClick={() => void open(row.id)}>Open</button></article>) : <div className="campaign-empty"><span aria-hidden="true">↗</span><h3>Your next conversation starts here.</h3><p>Create a campaign to prepare your email sequence.</p></div>}
      </div>
      <div className="campaign-list-footer"><p>Drafts let you review everything before sending.</p><button type="button" className="text-button" disabled={loading || opening || editorBusy} onClick={() => { setLoading(true); setError(null); setReload(value => value + 1); }}>Reload campaigns</button></div>
      {showEditor && <div inert={opening} aria-busy={opening}><CampaignEditor key={(editing?.id ?? "new") + "-" + newVersion} initial={editing} defaultSteps={defaultSteps} mailboxes={mailboxes} onSaved={saved} onDirty={onDirty} onBusy={onBusy} onSessionExpired={onSessionExpired} /></div>}
    </section>
  );
}
