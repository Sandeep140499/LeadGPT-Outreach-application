import { automated } from "./classify.js";
import { canonicalEmail, referenceIds } from "./message.js";
import type { IncomingMessage, MatchJob, ReplyMatch } from "./types.js";

function choose(jobs: MatchJob[]): ReplyMatch | null {
  const groups = new Map<string, MatchJob>();
  for (const job of jobs) groups.set(job.campaignId + ":" + job.prospectId, job);
  if (!groups.size) return null;
  return groups.size === 1 ? { kind: "matched", job: [...groups.values()][0]! } : { kind: "ambiguous", reason: "This reply has more than one possible campaign recipient" };
}
export function matchReply(message: IncomingMessage, jobs: MatchJob[], inFlight = false): ReplyMatch {
  if (jobs.some(job => job.messageId === message.messageId)) return { kind: "none", reason: "Outgoing message notification" };
  const from = new Set(message.from.map(address => canonicalEmail(address.email)));
  const auto = automated(message);
  const candidates = jobs.filter(job => from.has(canonicalEmail(job.recipient)) || auto);
  if (message.replyToMessageId) {
    const direct = choose(candidates.filter(job => job.messageId === message.replyToMessageId));
    if (direct) return direct;
  }
  const refs = referenceIds(message);
  for (const id of [...refs.direct, ...refs.references]) {
    const exact = choose(candidates.filter(job => job.rfcMessageId?.replace(/^<|>$/g, "") === id));
    if (exact) return exact;
  }
  if (inFlight) return { kind: "wait", reason: "Waiting for an in-flight send to record its message identifiers" };
  // Own-address notifications can be outgoing copies. Self/alias test replies
  // need an explicit parent-message association, rather than thread alone.
  const threaded = candidates.filter(job => message.threadId && job.threadId === message.threadId &&
    !from.has(canonicalEmail(job.mailboxEmail)) && (!job.completedAt || job.completedAt.getTime() <= message.receivedAt.getTime() + 300000));
  return choose(threaded) ?? { kind: "none", reason: "No campaign message/thread association for this sender" };
}
