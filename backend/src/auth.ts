import { randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type CookieOptions, type Request, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import jwt from "jsonwebtoken";
import { z } from "zod";
import type { AuthConfig } from "./config.js";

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
export function trustedOrigin(frontendOrigin: string): RequestHandler {
  return (req, res, next) => {
    const origin = req.get("origin");
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && origin && origin !== frontendOrigin) {
      res.status(403).json({ error: "Origin is not allowed" });
      return;
    }
    next();
  };
}

export function createAuth(config: AuthConfig, sessions: SessionStore) {
  const router = Router();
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
    if (!sessionId) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    res.locals.sessionId = sessionId;
    res.locals.operator = { email: config.operatorEmail };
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

  router.post("/login", loginLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "A valid email and password are required" });
      return;
    }

    const { email, password } = parsed.data;
    // Always compare the hash, including for a wrong email, to reduce timing differences.
    const passwordMatches = await bcrypt.compare(password, config.operatorPasswordHash);
    if (!passwordMatches || email !== config.operatorEmail) {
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
    res.json({ user: { email: config.operatorEmail } });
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
