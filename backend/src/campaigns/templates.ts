import { PROSPECT_FIELDS, type CampaignStep, type ProspectFields } from "./types.js";

const allowed = new Set<string>(PROSPECT_FIELDS);

export function templateErrors(text: string): string[] {
  const problems = new Set<string>();
  for (const match of text.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const name = match[1]!.trim();
    if (!allowed.has(name)) problems.add("Unsupported template variable: " + name);
  }
  const remainder = text.replace(/\{\{[^{}]*\}\}/g, "");
  if (remainder.includes("{{") || remainder.includes("}}")) problems.add("Template braces must be balanced");
  return [...problems];
}

function renderText(text: string, fields: ProspectFields): string {
  const problems = templateErrors(text);
  if (problems.length) throw new Error(problems.join("; "));
  return text.replace(/\{\{([^{}]*)\}\}/g, (_match, name: string) => {
    return fields[name.trim() as keyof ProspectFields];
  });
}

export function renderStep(step: CampaignStep, fields: ProspectFields) {
  const subject = renderText(step.subject, fields);
  const body = renderText(step.body, fields);
  if (/[\r\n]/.test(subject) || Buffer.byteLength(subject, "utf8") > 998) {
    throw new Error("The personalized subject contains a line break or is too long");
  }
  if (Buffer.byteLength(body, "utf8") > 100000) throw new Error("The personalized email body is too long");
  return { subject, body };
}
