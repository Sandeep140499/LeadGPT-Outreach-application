import { randomUUID } from "node:crypto";
import { isIP } from "node:net";

export function publicOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || isIP(url.hostname) || !url.hostname.includes(".") || /\.(?:local|internal)$/i.test(url.hostname) ||
    !["/", "", "/api/webhooks/nylas", "/api/webhooks/nylas/"].includes(url.pathname)) throw new Error("Enter a public HTTPS API origin such as https://your-tunnel.trycloudflare.com");
  return url.origin;
}
export async function registerWebhook(config, origin, fetcher = fetch, rotate = false) {
  const apiUri = config.NYLAS_API_URI || "https://api.us.nylas.com";
  if (!["https://api.us.nylas.com", "https://api.eu.nylas.com"].includes(apiUri) || !config.NYLAS_API_KEY) throw new Error("Configure the Nylas API key and region in backend/.env first");
  const endpoint = new URL("/api/webhooks/nylas", origin);
  const challenge = randomUUID(); const probe = new URL(endpoint); probe.searchParams.set("challenge", challenge);
  const checked = await fetcher(probe, { signal: AbortSignal.timeout(8000) });
  if (!checked.ok || await checked.text() !== challenge) throw new Error("The public webhook challenge failed. Keep the API and HTTPS tunnel running, then retry.");
  async function api(path, method, body) {
    const response = await fetcher(apiUri + path, { method, headers: { Authorization: "Bearer " + config.NYLAS_API_KEY, "Content-Type": "application/json", Accept: "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    if (!response.ok) { const error = new Error("Nylas webhook setup failed (HTTP " + response.status + "). Check the public URL, app region and webhook permissions."); error.status = response.status; throw error; }
    const result = await response.json(); if (!result?.data || typeof result.data !== "object") throw new Error("Nylas returned an invalid webhook setup response"); return result.data;
  }
  const input = { webhook_url: endpoint.toString(), trigger_types: ["message.created", "message.updated"], description: "LeadGPT campaign replies", compressed_delivery: false };
  let result;
  if (config.NYLAS_WEBHOOK_ID) {
    try {
      await api("/v3/webhooks/" + encodeURIComponent(config.NYLAS_WEBHOOK_ID), "PUT", { ...input, status: "active" });
      if (config.NYLAS_WEBHOOK_SECRET && !rotate) return { id: config.NYLAS_WEBHOOK_ID, secret: config.NYLAS_WEBHOOK_SECRET, reused: true };
      result = await api("/v3/webhooks/rotate-secret/" + encodeURIComponent(config.NYLAS_WEBHOOK_ID), "POST");
    } catch (error) { if (error.status !== 404) throw error; result = await api("/v3/webhooks", "POST", input); }
  } else result = await api("/v3/webhooks", "POST", input);
  if (typeof result.id !== "string" || !result.id || typeof result.webhook_secret !== "string" || result.webhook_secret.length < 16 || /[\r\n\x00]/.test(result.id + result.webhook_secret)) throw new Error("Nylas returned no usable webhook secret. Review the destination in the Nylas Dashboard.");
  return { id: result.id, secret: result.webhook_secret, reused: false };
}
export function setEnvValue(contents, name, value) {
  if (/[\r\n\x00]/.test(value)) throw new Error("Environment values must be single-line strings");
  const line = name + "=" + JSON.stringify(value);
  const pattern = new RegExp("^[\\t ]*(?:export[\\t ]+)?" + name + "[\\t ]*=.*$", "gm");
  return pattern.test(contents) ? contents.replace(pattern, () => line) : contents.trimEnd() + "\n" + line + "\n";
}
export function rawDockerEnv(values) {
  return "# Generated from backend/.env; keep this file private.\n" + Object.entries(values).map(([key, value]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /[\r\n\x00]/.test(value)) throw new Error("Docker environment contains an unsupported multi-line value");
    return key + "=" + value;
  }).join("\n") + "\n";
}
