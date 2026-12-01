import { z } from "zod";

const environmentSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  MONGODB_URI: z.string().min(1),
  FRONTEND_URL: z.string().url().default("http://localhost:5173"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AUTH_MODE: z.enum(["environment", "database"]).default("environment"),
  OPERATOR_EMAIL: z.preprocess(value => value === "" ? undefined : value, z.string().trim().email().toLowerCase().optional()),
  OPERATOR_PASSWORD_HASH: z.preprocess(value => value === "" ? undefined : value, z.string().regex(/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/).optional()),
  OPERATOR_REGISTRATION_TOKEN: z.preprocess(value => value === "" ? undefined : value, z.string().regex(/^[a-fA-F0-9]{64}$/).optional()),
  API_ORIGIN: z.string().url().optional(),
  API_DOCS_ENABLED: z.enum(["true", "false"]).optional(),
  JWT_SECRET: z.string().regex(/^[a-fA-F0-9]{64,}$/),
}).superRefine((env, context) => {
  if (env.AUTH_MODE === "environment") {
    if (!env.OPERATOR_EMAIL) context.addIssue({ code: "custom", path: ["OPERATOR_EMAIL"], message: "Configure the existing operator" });
    if (!env.OPERATOR_PASSWORD_HASH) context.addIssue({ code: "custom", path: ["OPERATOR_PASSWORD_HASH"], message: "Configure the existing operator" });
  } else if (env.OPERATOR_EMAIL || env.OPERATOR_PASSWORD_HASH) {
    context.addIssue({ code: "custom", path: ["AUTH_MODE"], message: "Database registration uses a stored operator; keep legacy credentials blank" });
  }
});

export interface AuthConfig {
  operatorEmail: string | null;
  operatorPasswordHash: string | null;
  jwtSecret: string;
  frontendOrigin: string;
  secureCookies: boolean;
  authMode?: "environment" | "database";
  registrationToken?: string | null;
  apiOrigin?: string;
  docsEnabled?: boolean;
}

export interface NylasConfig {
  apiKey: string;
  clientId: string;
  apiUri: "https://api.us.nylas.com" | "https://api.eu.nylas.com";
  redirectUri: string;
}

export interface WorkerConfig {
  dryRun: boolean;
  pollMs: number;
  maxAttempts: number;
  dailyLimit: number;
}

const workerSchema = z.object({
  DRY_RUN: z.enum(["true", "false"]).default("true"),
  WORKER_POLL_MS: z.coerce.number().int().min(250).max(60000).default(3000),
  MAX_SEND_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  DAILY_SEND_LIMIT: z.coerce.number().int().min(1).max(1000).default(20),
});

const nylasSchema = z.object({
  NYLAS_API_KEY: z.string().trim().min(1),
  NYLAS_CLIENT_ID: z.string().trim().min(1),
  NYLAS_API_URI: z.enum(["https://api.us.nylas.com", "https://api.eu.nylas.com"]).default("https://api.us.nylas.com"),
  NYLAS_REDIRECT_URI: z.string().url().default("http://localhost:4000/api/mailboxes/nylas/callback"),
});

export function loadConfig() {
  const parsed = environmentSchema.safeParse(process.env);

  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
    throw new Error("Check these environment variables: " + fields.join(", ") + ". Run npm run setup:auth for authentication.");
  }

  const env = parsed.data;
  const frontendUrl = new URL(env.FRONTEND_URL);
  if (!["http:", "https:"].includes(frontendUrl.protocol)) {
    throw new Error("FRONTEND_URL must use http or https");
  }

  const auth: AuthConfig = {
    operatorEmail: env.OPERATOR_EMAIL ?? null,
    operatorPasswordHash: env.OPERATOR_PASSWORD_HASH ?? null,
    jwtSecret: env.JWT_SECRET,
    frontendOrigin: frontendUrl.origin,
    secureCookies: env.NODE_ENV === "production",
    authMode: env.AUTH_MODE,
    registrationToken: env.OPERATOR_REGISTRATION_TOKEN ?? null,
    docsEnabled: env.API_DOCS_ENABLED ? env.API_DOCS_ENABLED === "true" : env.NODE_ENV !== "production",
  };
  if (env.API_ORIGIN) {
    const api = new URL(env.API_ORIGIN);
    if (api.username || api.password || api.search || api.hash || api.pathname !== "/" || !["http:", "https:"].includes(api.protocol) ||
      (env.NODE_ENV === "production" && api.protocol !== "https:")) throw new Error("API_ORIGIN must be an origin; production requires HTTPS");
    auth.apiOrigin = api.origin;
  } else if (env.NODE_ENV !== "production") auth.apiOrigin = "http://localhost:" + env.PORT;

  let nylas: NylasConfig | null = null;
  if (process.env.NYLAS_API_KEY || process.env.NYLAS_CLIENT_ID) {
    const result = nylasSchema.safeParse(process.env);
    if (!result.success) {
      const fields = [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
      throw new Error("Check Nylas environment variables: " + fields.join(", "));
    }
    const values = result.data;
    const callback = new URL(values.NYLAS_REDIRECT_URI);
    if (
      callback.hostname !== frontendUrl.hostname ||
      callback.pathname !== "/api/mailboxes/nylas/callback" ||
      callback.search || callback.hash || callback.username || callback.password ||
      (callback.protocol !== "https:" && !(callback.protocol === "http:" && callback.hostname === "localhost"))
    ) {
      throw new Error("NYLAS_REDIRECT_URI must use the mailbox callback path and the same hostname as FRONTEND_URL; use HTTPS except for localhost.");
    }
    nylas = {
      apiKey: values.NYLAS_API_KEY,
      clientId: values.NYLAS_CLIENT_ID,
      apiUri: values.NYLAS_API_URI,
      redirectUri: values.NYLAS_REDIRECT_URI,
    };
  }
  const workerEnv = workerSchema.safeParse(process.env);
  if (!workerEnv.success) {
    throw new Error("Check worker environment variables: " + [...new Set(workerEnv.error.issues.map(issue => issue.path.join(".")))].join(", "));
  }
  const worker: WorkerConfig = {
    dryRun: workerEnv.data.DRY_RUN === "true", pollMs: workerEnv.data.WORKER_POLL_MS,
    maxAttempts: workerEnv.data.MAX_SEND_ATTEMPTS, dailyLimit: workerEnv.data.DAILY_SEND_LIMIT,
  };
  const webhookSecret = process.env.NYLAS_WEBHOOK_SECRET?.trim() || null;
  if (webhookSecret && (webhookSecret.length < 16 || /[\r\n\x00]/.test(webhookSecret))) throw new Error("Check NYLAS_WEBHOOK_SECRET");
  let publicApiUrl: string | null = null;
  if (process.env.APP_URL?.trim()) {
    let url: URL;
    try { url = new URL(process.env.APP_URL.trim()); } catch { throw new Error("APP_URL must be an absolute public API URL"); }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "") ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "localhost"))) throw new Error("APP_URL must use HTTPS and contain only the API origin");
    publicApiUrl = url.origin;
  }
  let mongoUri = env.MONGODB_URI;
  if (process.env.MONGODB_HOST_OVERRIDE) {
    if (!/^[a-z0-9][a-z0-9.-]{0,252}$/i.test(process.env.MONGODB_HOST_OVERRIDE)) throw new Error("Check MONGODB_HOST_OVERRIDE");
    try {
      const uri = new URL(mongoUri);
      if (["localhost", "127.0.0.1", "[::1]"].includes(uri.hostname)) { uri.hostname = process.env.MONGODB_HOST_OVERRIDE; mongoUri = uri.toString(); }
    } catch { throw new Error("MONGODB_URI cannot be adapted to the container service host"); }
  }
  return { port: env.PORT, mongoUri, auth, nylas, worker, replies: { webhookSecret, publicApiUrl } };
}
