import { randomUUID, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type CookieOptions, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { AuthConfig } from "./config.js";
import type { OperatorCredentials, OperatorStore } from "./operator-store.js";

export interface StoredSession {
  id: string;
  expiresAt: Date;
}

export interface SessionStore {
  create(session: StoredSession): Promise<void>;
  isActive(id: string, now: Date): Promise<boolean>;
  remove(id: string): Promise<void>;
}

export const SESSION_COOKIE = "leadgpt_session";
const ISSUER = "leadgpt-outreach";
const AUDIENCE = "leadgpt-operator";
const SESSION_SECONDS = 60 * 60;

const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1).max(72).refine(
    (password) => Buffer.byteLength(password, "utf8") <= 72,
    "Password must fit within 72 UTF-8 bytes",
  ),
});

// Cross-origin browser writes are rejected; non-browser CLI requests may omit Origin.
export function trustedOrigin(origins: string | readonly string[]): RequestHandler {
  const allowed = new Set(typeof origins === "string" ? [origins] : origins);
  return (req, res, next) => {
    const origin = req.get("origin");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && !allowed.has(origin)) {
      res.status(403).json({ error: "Origin is not allowed" });
      return;
    }
    next();
  };
}

export function createAuth(config: AuthConfig, sessions: SessionStore, operators?: OperatorStore) {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
  async function currentOperator(): Promise<OperatorCredentials | null> {
    if (config.authMode === "database") return operators ? operators.find() : null;
    return config.operatorEmail && config.operatorPasswordHash ? { email: config.operatorEmail, passwordHash: config.operatorPasswordHash } : null;
  }
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "lax",
    path: "/",
  };

  async function readSession(req: Request): Promise<string | null> {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== "string" || token.length > 4096) return null;

    let payload: jwt.JwtPayload | string;
    try {
      payload = jwt.verify(token, config.jwtSecret, {
        algorithms: ["HS256"],
        issuer: ISSUER,
        audience: AUDIENCE,
        subject: "operator",
        maxAge: SESSION_SECONDS,
      });
    } catch {
      return null;
    }

    if (
      typeof payload === "string" ||
      typeof payload.jti !== "string" ||
      typeof payload.exp !== "number"
    ) return null;

    return await sessions.isActive(payload.jti, new Date()) ? payload.jti : null;
  }

  const requireAuth: RequestHandler = async (req, res, next) => {
    const sessionId = await readSession(req);
    const operator = sessionId ? await currentOperator() : null;
    if (!sessionId || !operator) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    res.locals.sessionId = sessionId;
    res.locals.operator = { email: operator.email };
    res.setHeader("Cache-Control", "no-store");
    next();
  };

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: "Too many login attempts. Try again later." },
  });

  const registrationLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "Too many registration attempts. Try again later." },
  });
  router.get("/registration", async (_req, res) => {
    const configured = !!await currentOperator();
    const enabled = !configured && config.authMode === "database" && !!config.registrationToken && !!operators;
    res.json({ singleOperator: true, configured, registrationEnabled: enabled, authMode: config.authMode ?? "environment" });
  });
  router.post("/register", registrationLimiter, async (req, res) => {
    if (await currentOperator()) { res.status(409).json({ error: "The single operator is already configured. Use login." }); return; }
    if (config.authMode !== "database" || !config.registrationToken || !operators) {
      res.status(503).json({ error: "First-operator registration is not enabled. Run npm run setup:registration on a fresh setup." }); return;
    }
    const token = req.get("X-Operator-Setup-Token") ?? "";
    if (!/^[a-fA-F0-9]{64}$/.test(token) || !timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(config.registrationToken, "hex"))) {
      res.status(403).json({ error: "A valid private operator setup token is required" }); return;
    }
    const parsed = loginSchema.extend({ password: loginSchema.shape.password.refine(value => value.length >= 12, "Use at least 12 characters") }).strict().safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: "Enter a valid email and a password of at least 12 characters, within 72 UTF-8 bytes" }); return; }
    const created = await operators.createFirst({ email: parsed.data.email, passwordHash: await bcrypt.hash(parsed.data.password, 12) });
    if (!created) { res.status(409).json({ error: "The single operator is already configured. Use login." }); return; }
    res.status(201).json({ user: { email: parsed.data.email } });
  });

  router.post("/login", loginLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "A valid email and password are required" });
      return;
    }

    const { email, password } = parsed.data;
    const operator = await currentOperator();
    if (!operator) { res.status(503).json({ error: "Register the first operator before logging in" }); return; }
    // Always compare the hash, including for a wrong email, to reduce timing differences.
    const passwordMatches = await bcrypt.compare(password, operator.passwordHash);
    if (!passwordMatches || email !== operator.email) {
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }

    const id = randomUUID();
    const issuedAt = Math.floor(Date.now() / 1000);
    const expiresAt = new Date((issuedAt + SESSION_SECONDS) * 1000);
    const token = jwt.sign({ iat: issuedAt }, config.jwtSecret, {
      algorithm: "HS256",
      issuer: ISSUER,
      audience: AUDIENCE,
      subject: "operator",
      jwtid: id,
      expiresIn: SESSION_SECONDS,
    });

    await sessions.create({ id, expiresAt });
    res.setHeader("Cache-Control", "no-store");
    res.cookie(SESSION_COOKIE, token, {
      ...cookieOptions,
      maxAge: SESSION_SECONDS * 1000,
    });
    res.json({ user: { email: operator.email } });
  });

  router.get("/me", requireAuth, (_req, res) => {
    res.json({ user: res.locals.operator });
  });

  router.post("/logout", requireAuth, async (_req, res) => {
    await sessions.remove(res.locals.sessionId as string);
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.status(204).end();
  });

  return { router, requireAuth };
}
