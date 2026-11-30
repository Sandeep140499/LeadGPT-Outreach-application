import { useEffect, useState } from "react";
import { ApiError } from "../lib/api";
import { getDashboard, type DashboardTotals } from "../lib/inbox-api";
import "./Inbox.css";

export default function Dashboard({ onSessionExpired }: { onSessionExpired: () => void }) {
  const [totals, setTotals] = useState<DashboardTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let busy = false;
    async function load() {
      if (busy) return; busy = true;
      try { const data = await getDashboard(controller.signal); if (!controller.signal.aborted) { setTotals(data); setError(null); } }
      catch (failure: unknown) { if (controller.signal.aborted) return; if (failure instanceof ApiError && failure.status === 401) onSessionExpired(); else setError(failure instanceof Error ? failure.message : "Could not load the dashboard."); }
      finally { busy = false; }
    }
    void load(); const timer = window.setInterval(() => void load(), 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [onSessionExpired]);
  const cards = [
    ["Total prospects", totals?.prospects], ["Sent emails", totals?.sent], ["Replies", totals?.replies],
    ["Interested replies", totals?.interested], ["Failed sends", totals?.failed], ["Active campaigns", totals?.activeCampaigns],
  ] as const;
  return <section className="dashboard-section" aria-labelledby="dashboard-title"><div className="campaign-section-title"><h2 id="dashboard-title">Outreach overview</h2><span>Updates automatically</span></div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dashboard-grid">{cards.map(([label, value]) => <article key={label} aria-label={label}><span>{label}</span><strong>{value ?? "—"}</strong></article>)}</div>
    <p className="campaign-help dashboard-note">Email and reply totals show real activity. Dry-run simulations: <strong>{totals?.simulated ?? "—"}</strong>{!!totals?.unconfirmed && <> · Sends needing review: <strong>{totals.unconfirmed}</strong></>}</p>
  </section>;
}
