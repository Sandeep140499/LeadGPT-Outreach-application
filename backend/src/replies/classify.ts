import { headerValue } from "./message.js";
import type { Classification, IncomingMessage } from "./types.js";

export function automated(message: IncomingMessage) {
  const submitted = headerValue(message, "auto-submitted").toLowerCase().trim();
  return (!!submitted && submitted !== "no") || /auto.?repl|vacation|out.?of.?office/i.test(headerValue(message, "x-autoreply") + " " + headerValue(message, "x-autorespond"));
}
export function classifyReply(message: IncomingMessage): Classification {
  const body = message.bodyText.toLowerCase().replace(/[’‘]/g, "'");
  if (automated(message) || /\bout of (?:the )?office\b|\bautomatic(?:al)? reply\b|\bauto.?reply\b|\bon vacation\b|\baway from (?:my|the) (?:desk|office)\b/.test(message.subject.toLowerCase() + "\n" + body)) return "OOO_AUTOMATED";
  if (/\bnot interested\b|\bno thanks\b|\bunsubscribe\b|\bremove me\b|\b(?:stop|don't|do not) (?:email|contact|send|message)\b/.test(body)) return "NOT_INTERESTED";
  if (/\binterested\b|\bsounds good\b|\b(?:can|could) we (?:do|have|book|schedule|talk|meet|chat)\b|\b(?:let's|lets) (?:talk|meet|chat|book|schedule)\b|\b(?:send|share) (?:me )?(?:more|some) (?:info|information|details)\b|\bmore info\b|\bpricing\b|\bcan we talk\b/.test(body)) return "INTERESTED";
  return "OTHER";
}
