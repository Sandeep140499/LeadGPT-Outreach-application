export interface Operator {
  email: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiRequest(path: string, options: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  else options.signal?.addEventListener("abort", abort, { once: true });

  const timeout = window.setTimeout(abort, 12000);
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  try {
    const response = await fetch("/api" + path, {
      ...options,
      headers,
      credentials: "include",
      signal: controller.signal,
    });

    if (response.status === 204) return null;

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError(response.status, "The service is temporarily unavailable. Please try again.");
    }

    if (!response.ok) {
      const message = body !== null && typeof body === "object" &&
        "error" in body && typeof body.error === "string"
        ? body.error
        : "The request could not be completed. Please try again.";
      throw new ApiError(response.status, message);
    }
    return body;
  } catch (error: unknown) {
    if (options.signal?.aborted || error instanceof ApiError) throw error;
    throw new ApiError(
      0,
      controller.signal.aborted
        ? "This is taking longer than expected. Please try again."
        : "We could not reach the service. Please try again.",
    );
  } finally {
    window.clearTimeout(timeout);
    options.signal?.removeEventListener("abort", abort);
  }
}

function readOperator(body: unknown): Operator {
  if (
    body !== null && typeof body === "object" && "user" in body &&
    body.user !== null && typeof body.user === "object" &&
    "email" in body.user && typeof body.user.email === "string"
  ) return { email: body.user.email };

  throw new ApiError(0, "We could not load your account. Please try again.");
}

export async function getCurrentOperator(signal?: AbortSignal): Promise<Operator> {
  return readOperator(await apiRequest("/auth/me", { signal }));
}

export async function login(email: string, password: string): Promise<Operator> {
  return readOperator(await apiRequest("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  }));
}

export async function logout(): Promise<void> {
  await apiRequest("/auth/logout", { method: "POST" });
}

export interface Mailbox {
  id: string;
  email: string;
  provider: string;
  status: "connected" | "needs_reauth" | "disconnecting" | "disconnected";
  connectedAt: string;
  lastCheckedAt: string;
}

function isMailboxStatus(value: unknown): value is Mailbox["status"] {
  return typeof value === "string" &&
    ["connected", "needs_reauth", "disconnecting", "disconnected"].includes(value);
}

export function readMailbox(value: unknown): Mailbox {
  if (value !== null && typeof value === "object" &&
    "id" in value && typeof value.id === "string" &&
    "email" in value && typeof value.email === "string" &&
    "provider" in value && typeof value.provider === "string" &&
    "status" in value && isMailboxStatus(value.status) &&
    "connectedAt" in value && typeof value.connectedAt === "string" &&
    "lastCheckedAt" in value && typeof value.lastCheckedAt === "string"
  ) return {
    id: value.id, email: value.email, provider: value.provider,
    status: value.status, connectedAt: value.connectedAt, lastCheckedAt: value.lastCheckedAt,
  };
  throw new ApiError(0, "We could not load the mailbox details. Please try again.");
}

export async function getMailboxes(signal?: AbortSignal): Promise<{ configured: boolean; mailboxes: Mailbox[] }> {
  const body = await apiRequest("/mailboxes", { signal });
  if (body !== null && typeof body === "object" &&
    "configured" in body && typeof body.configured === "boolean" &&
    "mailboxes" in body && Array.isArray(body.mailboxes)
  ) return { configured: body.configured, mailboxes: body.mailboxes.map(readMailbox) };
  throw new ApiError(0, "We could not load your mailboxes. Please try again.");
}

export async function startMailboxConnection(mailboxId?: string): Promise<string> {
  const body = await apiRequest("/mailboxes/nylas/connect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(mailboxId ? { mailboxId } : {}),
  });
  if (body !== null && typeof body === "object" &&
    "authorizationUrl" in body && typeof body.authorizationUrl === "string"
  ) {
    const url = new URL(body.authorizationUrl);
    if (["https://api.us.nylas.com", "https://api.eu.nylas.com"].includes(url.origin) &&
      url.pathname === "/v3/connect/auth"
    ) return url.toString();
  }
  throw new ApiError(0, "We could not open mailbox sign-in. Please try again.");
}

export async function refreshMailbox(id: string): Promise<Mailbox> {
  const body = await apiRequest("/mailboxes/" + encodeURIComponent(id) + "/refresh", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  if (body !== null && typeof body === "object" && "mailbox" in body) return readMailbox(body.mailbox);
  throw new ApiError(0, "We could not check the mailbox. Please try again.");
}

export async function disconnectMailbox(id: string): Promise<Mailbox> {
  const body = await apiRequest("/mailboxes/" + encodeURIComponent(id) + "/disconnect", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
  });
  if (body !== null && typeof body === "object" && "mailbox" in body) return readMailbox(body.mailbox);
  throw new ApiError(0, "We could not disconnect the mailbox. Please try again.");
}
