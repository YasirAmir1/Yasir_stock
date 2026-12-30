import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import compression from "compression";
import zlib from "zlib";
import * as webPush from "web-push";
import { initializeApp as initFirebaseApp, getApps as getFirebaseApps } from "firebase/app";
import {
  getFirestore as getServerFirestore,
  collection as fsCollection,
  doc as fsDoc,
  getDoc as fsGetDoc,
  getDocs as fsGetDocs,
  setDoc as fsSetDoc,
  updateDoc as fsUpdateDoc,
  deleteDoc as fsDeleteDoc,
  query as fsQuery,
  where as fsWhere,
  limit as fsLimit,
  Firestore as ServerFirestore,
} from "firebase/firestore";
import { createServer as createViteServer } from "vite";
import {
  createFirestoreInvoiceLocationStore,
  handleGetAdminInvoiceLocationHistory,
  handleGetAdminInvoiceLocationSettings,
  handleInvoiceLocationCheckIn,
  handleReviewAdminInvoiceLocation,
  handleSaveAdminInvoiceLocationSettings,
  InvoiceLocationStore,
} from "./src/server/invoiceLocationHandlers";

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

// Trust reverse proxy headers (Cloud Run / TLS terminator) so req.secure & req.ip are accurate
app.set("trust proxy", 1);
app.disable("x-powered-by");

const SESSION_SECRET =
  typeof process.env.SESSION_SECRET === "string" && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString("hex");

const isSessionSecretConfigured = (): boolean => true;

const SESSION_COOKIE_NAME = "tikrit_sid";
const CSRF_COOKIE_NAME = "tikrit_csrf";
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const RESET_TOKEN_TTL_MS = 1000 * 60 * 15; // 15 minutes

// Structured server-side security event logger (never logs secrets, passwords, or raw tokens)
const logServerSecurityEvent = (
  event: string,
  meta: Record<string, string | number | boolean | undefined>
) => {
  try {
    console.info(
      JSON.stringify({
        type: "security_event",
        event,
        ts: new Date().toISOString(),
        ...meta,
      })
    );
  } catch {
    // ignore logging failure
  }
};

// Enable Brotli and Gzip compression middleware in both dev and production
app.use(
  compression({
    level: isProduction ? 6 : 4,
    threshold: 512,
    filter: (req, res) => {
      if (req.headers["x-no-compression"]) {
        return false;
      }
      return compression.filter(req, res);
    },
    brotli: {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: isProduction ? 5 : 2,
      },
    },
  })
);

// Force HTTPS redirect in production behind proxy & apply safe security headers
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-DNS-Prefetch-Control", "off");
  res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "geolocation=(self), camera=(self), microphone=()");

  // Safe CSP compatible with preview iframe, Vite dev preamble, Firebase, Supabase, Leaflet & Google Fonts
  // (Intentionally omits frame-ancestors 'none' and X-Frame-Options so iframe embedding works)
  const scriptSrc = isProduction
    ? "'self' 'unsafe-inline'"
    : "'self' 'unsafe-inline' 'unsafe-eval'";
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      `script-src ${scriptSrc}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: wss:",
    ].join("; ")
  );

  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const host = String(req.headers["host"] || "").toLowerCase();
  const isLocalhost = host.startsWith("localhost") || host.startsWith("127.0.0.1");

  if (isProduction && !isLocalhost && req.path !== "/api/health") {
    if (forwardedProto === "http") {
      const safeHost = host.replace(/[^\w.:-]/g, "");
      return res.redirect(301, `https://${safeHost}${req.originalUrl}`);
    }
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

const getRequestHost = (req: Request): string =>
  String(req.headers["x-forwarded-host"] || req.headers.host || "")
    .split(",")[0]
    .trim()
    .toLowerCase();

const isSameOriginRequest = (req: Request): boolean => {
  const fetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return false;
  }

  const reqHost = getRequestHost(req);
  if (!reqHost) return false;

  const forwardedProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();

  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.host.toLowerCase() !== reqHost) {
        return false;
      }
      if (forwardedProto && parsedOrigin.protocol !== `${forwardedProto}:`) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const parsedReferer = new URL(referer);
      return parsedReferer.host.toLowerCase() === reqHost;
    } catch {
      return false;
    }
  }

  // No Origin/Referer header (same-origin navigation or non-browser client); CSRF token still enforced on mutations
  return true;
};

// Strictly allow same-origin requests only (never use wildcard "*")
app.use(
  cors((req, callback) => {
    const baseOpts = {
      methods: ["GET", "POST", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-CSRF-Token", "Authorization"],
      maxAge: 600,
    };
    const origin = req.headers.origin;
    if (origin && isSameOriginRequest(req)) {
      return callback(null, { ...baseOpts, origin: true, credentials: true });
    }
    return callback(null, { ...baseOpts, origin: false });
  })
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// --- Simple in-memory rate limiter for security-sensitive endpoints ---
interface RateBucket {
  count: number;
  resetAt: number;
}
const loginAttempts = new Map<string, RateBucket>();
const mapsResolveBuckets = new Map<string, RateBucket>();
const apiGeneralBuckets = new Map<string, RateBucket>();
const pushSendBuckets = new Map<string, RateBucket>();
const consumedResetTokens = new Map<string, number>();

const checkRateLimit = (
  store: Map<string, RateBucket>,
  key: string,
  maxHits: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } => {
  const now = Date.now();
  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= maxHits) {
    return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
};

// Apply baseline rate limit across all /api/* endpoints (except lightweight health checks)
app.use("/api", (req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/health") return next();
  const clientIp = req.ip || "unknown";
  const rl = checkRateLimit(apiGeneralBuckets, clientIp, 120, 60 * 1000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    logServerSecurityEvent("api_rate_limited", { ip: clientIp, path: req.path });
    return res.status(429).json({
      success: false,
      retryAfterSec: rl.retryAfterSec,
      error: "تم تجاوز الحد المسموح للطلبات. يرجى الانتظار والمحاولة لاحقاً.",
    });
  }
  return next();
});

// Periodically prune expired rate-limit entries and consumed reset tokens
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginAttempts) {
    if (v.resetAt <= now) loginAttempts.delete(k);
  }
  for (const [k, v] of mapsResolveBuckets) {
    if (v.resetAt <= now) mapsResolveBuckets.delete(k);
  }
  for (const [k, v] of apiGeneralBuckets) {
    if (v.resetAt <= now) apiGeneralBuckets.delete(k);
  }
  for (const [k, v] of pushSendBuckets) {
    if (v.resetAt <= now) pushSendBuckets.delete(k);
  }
  for (const [jti, exp] of consumedResetTokens) {
    if (exp <= now) consumedResetTokens.delete(jti);
  }
}, 5 * 60 * 1000).unref();

// --- Signed HttpOnly session token helpers ---
interface ServerSessionPayload {
  username: string;
  name: string;
  role: string;
  isAdmin: boolean;
  delegateCode?: string;
  iat: number;
  exp: number;
}

const signPayload = (dataB64: string): string => {
  if (!isSessionSecretConfigured()) {
    throw new Error("SESSION_SECRET is not configured");
  }
  return crypto.createHmac("sha256", SESSION_SECRET).update(dataB64).digest("base64url");
};

const createSessionToken = (payload: ServerSessionPayload): string => {
  const dataB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(dataB64);
  return `${dataB64}.${sig}`;
};

const verifySessionToken = (token: string | undefined): ServerSessionPayload | null => {
  if (!isSessionSecretConfigured()) return null;
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [dataB64, sig] = parts;
  if (!dataB64 || !sig) return null;
  try {
    const expected = signPayload(dataB64);
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(dataB64, "base64url").toString("utf8")) as ServerSessionPayload;
    if (!parsed?.username || !parsed?.exp || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const parseCookies = (cookieHeader: string | undefined): Record<string, string> => {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
};

const setSessionCookie = (req: Request, res: Response, token: string) => {
  const isHttps =
    isProduction ||
    req.secure ||
    String(req.headers["x-forwarded-proto"] || "").includes("https");
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${maxAgeSec}`,
    isHttps ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax",
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
};

const clearSessionCookie = (req: Request, res: Response) => {
  const isHttps =
    isProduction ||
    req.secure ||
    String(req.headers["x-forwarded-proto"] || "").includes("https");
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "Max-Age=0",
    isHttps ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax",
  ];
  res.setHeader("Set-Cookie", attrs.join("; "));
};

const setCsrfCookie = (req: Request, res: Response, token: string) => {
  const isHttps =
    isProduction ||
    req.secure ||
    String(req.headers["x-forwarded-proto"] || "").includes("https");
  const attrs = [
    `${CSRF_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    isHttps ? "Secure; SameSite=None; Partitioned" : "SameSite=Lax",
  ];
  res.append("Set-Cookie", attrs.join("; "));
};

const timingSafeStringEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

// Double-submit CSRF enforcement middleware for state-changing /api/* routes
const requireCsrf = (req: Request, res: Response, next: NextFunction) => {
  if (!isSameOriginRequest(req)) {
    logServerSecurityEvent("csrf_origin_blocked", { ip: req.ip || "unknown", path: req.path });
    return res.status(403).json({ success: false, error: "Forbidden origin" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = String(req.headers["x-csrf-token"] || "").trim();
  if (!cookieToken || !headerToken || !timingSafeStringEqual(cookieToken, headerToken)) {
    logServerSecurityEvent("csrf_token_invalid", { ip: req.ip || "unknown", path: req.path });
    return res.status(403).json({ success: false, error: "Invalid or missing CSRF token" });
  }
  return next();
};

// --- Expiring single-use password reset token helpers (Item #17) ---
interface ResetTokenPayload {
  username: string;
  jti: string;
  purpose: "password_reset";
  iat: number;
  exp: number;
}

const createResetToken = (username: string): { token: string; exp: number } => {
  const now = Date.now();
  const payload: ResetTokenPayload = {
    username: username.trim().toLowerCase(),
    jti: crypto.randomBytes(16).toString("hex"),
    purpose: "password_reset",
    iat: now,
    exp: now + RESET_TOKEN_TTL_MS,
  };
  const dataB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(dataB64);
  return { token: `${dataB64}.${sig}`, exp: payload.exp };
};

const verifyAndConsumeResetToken = (token: string): ResetTokenPayload | null => {
  if (!isSessionSecretConfigured()) return null;
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [dataB64, sig] = parts;
  if (!dataB64 || !sig) return null;
  try {
    const expected = signPayload(dataB64);
    if (!timingSafeStringEqual(sig, expected)) return null;
    const parsed = JSON.parse(
      Buffer.from(dataB64, "base64url").toString("utf8")
    ) as ResetTokenPayload;
    if (
      parsed?.purpose !== "password_reset" ||
      !parsed?.username ||
      !parsed?.jti ||
      !parsed?.exp ||
      Date.now() > parsed.exp
    ) {
      return null;
    }
    if (consumedResetTokens.has(parsed.jti)) {
      return null;
    }
    consumedResetTokens.set(parsed.jti, parsed.exp);
    return parsed;
  } catch {
    return null;
  }
};

// --- Health Check ---
app.get("/api/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

// --- CSRF token endpoint (Item #16) ---
app.get("/api/auth/csrf", (req: Request, res: Response) => {
  const cookies = parseCookies(req.headers.cookie);
  const existing = cookies[CSRF_COOKIE_NAME];
  const token = existing && existing.length >= 32 ? existing : crypto.randomBytes(24).toString("hex");
  if (!existing || existing.length < 32) {
    setCsrfCookie(req, res, token);
  }
  res.setHeader("Cache-Control", "no-store");
  return res.json({ csrfToken: token });
});

// --- Auth rate-limit, CSRF & signed session endpoints ---
app.post("/api/auth/login-check", requireCsrf, (req: Request, res: Response) => {
  const rawUser = String(req.body?.username || "").trim().toLowerCase().slice(0, 64);
  const clientIp = req.ip || "unknown";
  const key = `${clientIp}:${rawUser}`;
  const result = checkRateLimit(loginAttempts, key, 10, 15 * 60 * 1000);
  if (!result.allowed) {
    res.setHeader("Retry-After", String(result.retryAfterSec));
    logServerSecurityEvent("login_rate_limited", { ip: clientIp, username: rawUser });
    return res.status(429).json({
      allowed: false,
      retryAfterSec: result.retryAfterSec,
      error: "محاولات تسجيل دخول كثيرة جداً. يرجى الانتظار والمحاولة لاحقاً.",
    });
  }
  return res.json({ allowed: true });
});

app.post("/api/auth/login-failed", requireCsrf, (req: Request, res: Response) => {
  const rawUser = String(req.body?.username || "").trim().toLowerCase().slice(0, 64);
  const clientIp = req.ip || "unknown";
  if (rawUser) {
    checkRateLimit(loginAttempts, `${clientIp}:${rawUser}`, 20, 15 * 60 * 1000);
  }
  res.json({ ok: true });
});

app.post("/api/auth/session", requireCsrf, (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({
      success: false,
      configured: false,
      error: "SESSION_SECRET is not configured on the server.",
    });
  }
  const username = String(req.body?.username || "").trim().slice(0, 64);
  const name = String(req.body?.name || "").trim().slice(0, 120);
  const role = String(req.body?.role || "delegate").trim().slice(0, 32);
  const isAdmin = Boolean(req.body?.isAdmin);
  const delegateCode = req.body?.delegateCode
    ? String(req.body.delegateCode).trim().slice(0, 32)
    : undefined;

  if (!username || !name) {
    return res.status(400).json({ success: false, error: "Invalid session payload" });
  }

  // Clear failed attempt bucket on successful login
  const clientIp = req.ip || "unknown";
  loginAttempts.delete(`${clientIp}:${username.toLowerCase()}`);

  const now = Date.now();
  const payload: ServerSessionPayload = {
    username,
    name,
    role,
    isAdmin,
    ...(delegateCode ? { delegateCode } : {}),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const token = createSessionToken(payload);
  setSessionCookie(req, res, token);
  // Rotate CSRF token on session establishment
  setCsrfCookie(req, res, crypto.randomBytes(24).toString("hex"));
  logServerSecurityEvent("session_created", {
    ip: clientIp,
    username: username.toLowerCase(),
    role,
    isAdmin,
  });
  return res.json({ success: true, session: payload });
});

app.get("/api/auth/session", (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.json({ authenticated: false, session: null, configured: false });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session) {
    return res.json({ authenticated: false, session: null, configured: true });
  }
  return res.json({ authenticated: true, session, configured: true });
});

app.post("/api/auth/logout", requireCsrf, (req: Request, res: Response) => {
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  clearSessionCookie(req, res);
  if (session) {
    logServerSecurityEvent("session_closed", {
      ip: req.ip || "unknown",
      username: session.username.toLowerCase(),
    });
  }
  return res.json({ success: true });
});

// --- Expiring single-use password reset token endpoints (Item #17) ---
app.post("/api/auth/reset-token", requireCsrf, (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({
      success: false,
      error: "SESSION_SECRET is not configured on the server.",
    });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({ success: false, error: "Admin session required" });
  }
  const targetUsername = String(req.body?.username || "").trim().toLowerCase().slice(0, 64);
  if (!targetUsername) {
    return res.status(400).json({ success: false, error: "Username is required" });
  }
  const { token, exp } = createResetToken(targetUsername);
  logServerSecurityEvent("reset_token_issued", {
    ip: req.ip || "unknown",
    actor: session.username.toLowerCase(),
    target: targetUsername,
  });
  return res.json({
    success: true,
    token,
    expiresAt: new Date(exp).toISOString(),
    ttlSeconds: Math.floor(RESET_TOKEN_TTL_MS / 1000),
  });
});

app.post("/api/auth/reset-token/verify", requireCsrf, (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({
      success: false,
      error: "SESSION_SECRET is not configured on the server.",
    });
  }
  const token = String(req.body?.token || "").trim();
  const verified = verifyAndConsumeResetToken(token);
  if (!verified) {
    logServerSecurityEvent("reset_token_invalid", { ip: req.ip || "unknown" });
    return res.status(400).json({ success: false, error: "Invalid, expired, or already used reset token" });
  }
  logServerSecurityEvent("reset_token_consumed", {
    ip: req.ip || "unknown",
    target: verified.username,
  });
  return res.json({ success: true, username: verified.username });
});

// --- Server-side invoice price & discount verification endpoint (Item #19) ---
interface VerifyPricingItem {
  quantity: number;
  unitPrice: number;
}
interface VerifyDiscountTier {
  minAmount: number;
  maxAmount: number;
  discountPercent: number;
}

app.post("/api/pricing/verify", requireCsrf, (req: Request, res: Response) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
    return res.status(400).json({ valid: false, error: "Invalid items array" });
  }

  let computedSubtotal = 0;
  for (const rawItem of items as VerifyPricingItem[]) {
    const qty = Number(rawItem?.quantity);
    const unitPrice = Number(rawItem?.unitPrice);
    if (!Number.isFinite(qty) || !Number.isFinite(unitPrice) || qty < 0 || unitPrice < 0 || qty > 1000000 || unitPrice > 1000000000) {
      return res.status(400).json({ valid: false, error: "Invalid quantity or unit price" });
    }
    computedSubtotal += qty * unitPrice;
  }

  const discountPercent = Number(req.body?.discountPercent ?? 0);
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    return res.status(400).json({ valid: false, error: "Invalid discount percentage" });
  }

  const tiers = Array.isArray(req.body?.tiers) ? (req.body.tiers as VerifyDiscountTier[]) : null;
  if (tiers && tiers.length > 0 && discountPercent > 0) {
    const allowedTier = tiers.find(
      (t) =>
        Number.isFinite(Number(t?.minAmount)) &&
        Number.isFinite(Number(t?.maxAmount)) &&
        computedSubtotal >= Number(t.minAmount) &&
        computedSubtotal <= Number(t.maxAmount)
    );
    const maxAllowedPct = allowedTier ? Number(allowedTier.discountPercent) : 0;
    if (!Number.isFinite(maxAllowedPct) || discountPercent > maxAllowedPct + 0.001) {
      logServerSecurityEvent("pricing_discount_rejected", {
        ip: req.ip || "unknown",
        requestedPct: discountPercent,
        maxAllowedPct,
      });
      return res.status(400).json({
        valid: false,
        error: "Discount exceeds allowed ceiling for invoice total",
        maxAllowedPercent: maxAllowedPct,
      });
    }
  }

  const computedDiscountAmount = Math.round(computedSubtotal * (discountPercent / 100));
  const computedNetTotal = Math.round(computedSubtotal - computedDiscountAmount);

  if (req.body?.claimedTotal !== undefined) {
    const claimed = Number(req.body.claimedTotal);
    if (!Number.isFinite(claimed) || Math.abs(claimed - computedNetTotal) > 1) {
      logServerSecurityEvent("pricing_total_mismatch", {
        ip: req.ip || "unknown",
        claimed,
        computed: computedNetTotal,
      });
      return res.status(400).json({
        valid: false,
        error: "Claimed total does not match server-calculated total",
        subtotal: Math.round(computedSubtotal),
        discountAmount: computedDiscountAmount,
        netTotal: computedNetTotal,
      });
    }
  }

  return res.json({
    valid: true,
    subtotal: Math.round(computedSubtotal),
    discountPercent,
    discountAmount: computedDiscountAmount,
    netTotal: computedNetTotal,
  });
});

// --- SSRF-hardened Maps URL resolution ---
const isPrivateOrReservedIp = (ip: string): boolean => {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === "::1" || norm === "::") return true;
    if (norm.startsWith("fc") || norm.startsWith("fd")) return true; // ULA
    if (norm.startsWith("fe80")) return true; // link-local
    if (norm.startsWith("::ffff:")) {
      const mapped = norm.slice(7);
      if (net.isIPv4(mapped)) return isPrivateOrReservedIp(mapped);
    }
    return false;
  }
  return true;
};

const isAllowedMapsHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (
    host === "maps.app.goo.gl" ||
    host === "goo.gl" ||
    host === "g.co" ||
    host === "maps.apple.com"
  ) {
    return true;
  }
  return /^(?:www\.|maps\.)?google\.[a-z.]{2,10}$/i.test(host);
};

const validateExternalMapsUrl = async (rawUrl: string): Promise<URL | null> => {
  if (!rawUrl || rawUrl.length > 2048) return null;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }
  if (parsedUrl.username || parsedUrl.password) {
    return null;
  }
  if (!isAllowedMapsHost(parsedUrl.hostname)) {
    return null;
  }
  try {
    const records = await dns.lookup(parsedUrl.hostname, { all: true, verbatim: true });
    if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
      return null;
    }
  } catch {
    return null;
  }
  return parsedUrl;
};

const validateLatLngPair = (
  latVal: number,
  lngVal: number
): { latitude: number; longitude: number } | null => {
  if (
    Number.isFinite(latVal) &&
    Number.isFinite(lngVal) &&
    latVal !== 0 &&
    lngVal !== 0 &&
    latVal >= -90 &&
    latVal <= 90 &&
    lngVal >= -180 &&
    lngVal <= 180
  ) {
    return {
      latitude: Number(latVal.toFixed(6)),
      longitude: Number(lngVal.toFixed(6)),
    };
  }
  return null;
};

const extractCoordsFromMapsText = (
  input: string
): { latitude: number; longitude: number } | null => {
  if (!input) return null;
  let normalized = input;
  try {
    normalized = decodeURIComponent(input);
  } catch {
    // keep raw if malformed URI sequence
  }
  normalized = normalized.replace(/\\u0026/g, "&").replace(/&amp;/g, "&");

  // 1. Google Maps exact place pin: !3dLAT!4dLNG
  const dataPinMatch = normalized.match(
    /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/
  );
  if (dataPinMatch) {
    const valid = validateLatLngPair(
      Number(dataPinMatch[1]),
      Number(dataPinMatch[2])
    );
    if (valid) return valid;
  }

  // 2. Google Maps viewport / search / place path: @LAT,LNG or /search/LAT,LNG
  const atMatch = normalized.match(
    /(?:@|\/maps\/search\/|\/maps\/place\/)(-?\d{1,3}(?:\.\d+)?)\s*[,+]\s*(-?\d{1,3}(?:\.\d+)?)/
  );
  if (atMatch) {
    const valid = validateLatLngPair(Number(atMatch[1]), Number(atMatch[2]));
    if (valid) return valid;
  }

  // 3. Query params: ?q=LAT,LNG, ll=LAT,LNG, center=LAT,LNG, daddr=LAT,LNG, query=LAT,LNG
  const queryMatch = normalized.match(
    /[?&](?:q|ll|center|daddr|saddr|query)=(-?\d{1,3}(?:\.\d+)?)\s*(?:,|\+|%2C)\s*(-?\d{1,3}(?:\.\d+)?)/i
  );
  if (queryMatch) {
    const valid = validateLatLngPair(
      Number(queryMatch[1]),
      Number(queryMatch[2])
    );
    if (valid) return valid;
  }

  return null;
};

const MAX_REDIRECT_HOPS = 5;

const resolveSingleMapsUrl = async (
  rawUrl: string,
  clientIp?: string
): Promise<{
  latitude: number | null;
  longitude: number | null;
  resolvedUrl?: string;
}> => {
  try {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed || trimmed.length > 2048) return { latitude: null, longitude: null };

    const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    const targetStr = urlMatch ? urlMatch[0].replace(/[),.;]+$/, "") : trimmed;
    let currentUrl = await validateExternalMapsUrl(targetStr);
    if (!currentUrl) {
      logServerSecurityEvent("maps_url_blocked", { ip: clientIp || "unknown" });
      return { latitude: null, longitude: null };
    }

    const directCoords = extractCoordsFromMapsText(currentUrl.toString());
    if (directCoords) {
      return { ...directCoords, resolvedUrl: currentUrl.toString() };
    }

    let finalResponse: globalThis.Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const response = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) break;
        let nextCandidate: string;
        try {
          nextCandidate = new URL(location, currentUrl).toString();
        } catch {
          return { latitude: null, longitude: null };
        }
        const validatedNext = await validateExternalMapsUrl(nextCandidate);
        if (!validatedNext) {
          logServerSecurityEvent("maps_redirect_blocked", { ip: clientIp || "unknown" });
          return { latitude: null, longitude: null };
        }
        currentUrl = validatedNext;
        const hopCoords = extractCoordsFromMapsText(currentUrl.toString());
        if (hopCoords) {
          return { ...hopCoords, resolvedUrl: currentUrl.toString() };
        }
        continue;
      }

      finalResponse = response;
      break;
    }

    const finalUrl = currentUrl.toString();
    const urlCoords = extractCoordsFromMapsText(finalUrl);
    if (urlCoords) {
      return { ...urlCoords, resolvedUrl: finalUrl };
    }

    if (finalResponse) {
      const bodyText = (await finalResponse.text()).slice(0, 250000);
      const bodyCoords = extractCoordsFromMapsText(bodyText);
      if (bodyCoords) {
        return { ...bodyCoords, resolvedUrl: finalUrl };
      }
    }

    return { latitude: null, longitude: null, resolvedUrl: finalUrl };
  } catch {
    return { latitude: null, longitude: null };
  }
};

app.post("/api/resolve-maps-url", requireCsrf, async (req, res) => {
  try {
    const clientIp = req.ip || "unknown";
    const rl = checkRateLimit(mapsResolveBuckets, `single:${clientIp}`, 60, 60 * 1000);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({
        success: false,
        latitude: null,
        longitude: null,
        error: "تم تجاوز الحد المسموح للطلبات. يرجى المحاولة بعد قليل.",
      });
    }

    if (typeof req.body?.url !== "string" || req.body.url.length > 2048) {
      return res.status(400).json({
        success: false,
        latitude: null,
        longitude: null,
        error: "الرابط غير صالح.",
      });
    }

    const result = await resolveSingleMapsUrl(req.body.url, clientIp);
    if (result.latitude !== null && result.longitude !== null) {
      res.json({
        success: true,
        latitude: result.latitude,
        longitude: result.longitude,
        resolvedUrl: result.resolvedUrl,
        formatted: `${result.latitude.toFixed(6)}, ${result.longitude.toFixed(6)}`,
      });
    } else {
      res.json({
        success: false,
        latitude: null,
        longitude: null,
        resolvedUrl: result.resolvedUrl,
        error: "لم يتم العثور على إحداثيات داخل الرابط.",
      });
    }
  } catch {
    res.status(400).json({ success: false, latitude: null, longitude: null });
  }
});

app.post("/api/resolve-maps-urls", requireCsrf, async (req, res) => {
  try {
    const clientIp = req.ip || "unknown";
    const rl = checkRateLimit(mapsResolveBuckets, `batch:${clientIp}`, 10, 60 * 1000);
    if (!rl.allowed) {
      res.setHeader("Retry-After", String(rl.retryAfterSec));
      return res.status(429).json({
        success: false,
        results: {},
        error: "تم تجاوز الحد المسموح للطلبات. يرجى المحاولة بعد قليل.",
      });
    }

    if (!Array.isArray(req.body?.urls)) {
      return res.status(400).json({ success: false, results: {} });
    }

    const uniqueUrls: string[] = Array.from(
      new Set(
        req.body.urls
          .filter((u: unknown): u is string => typeof u === "string")
          .map((u) => u.trim())
          .filter((u) => u.length > 0 && u.length <= 2048)
      )
    ).slice(0, 100);

    const results: Record<
      string,
      { latitude: number | null; longitude: number | null; resolvedUrl?: string }
    > = {};

    const CONCURRENCY = 6;
    for (let i = 0; i < uniqueUrls.length; i += CONCURRENCY) {
      const chunk = uniqueUrls.slice(i, i + CONCURRENCY);
      const resolvedChunk = await Promise.all(
        chunk.map(async (u) => ({ url: u, res: await resolveSingleMapsUrl(u, clientIp) }))
      );
      resolvedChunk.forEach(({ url, res: r }) => {
        results[url] = r;
      });
    }

    res.json({ success: true, results });
  } catch {
    res.status(400).json({ success: false, results: {} });
  }
});

// --- Web Push (VAPID) Configuration & Routes ---
const VAPID_PUBLIC_KEY =
  typeof process.env.VAPID_PUBLIC_KEY === "string" ? process.env.VAPID_PUBLIC_KEY.trim() : "";
const VAPID_PRIVATE_KEY =
  typeof process.env.VAPID_PRIVATE_KEY === "string" ? process.env.VAPID_PRIVATE_KEY.trim() : "";
const VAPID_SUBJECT =
  typeof process.env.VAPID_SUBJECT === "string" ? process.env.VAPID_SUBJECT.trim() : "";

let webPushConfigured = false;
if (VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY && VAPID_SUBJECT) {
  try {
    webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
    webPushConfigured = true;
  } catch (err) {
    logServerSecurityEvent("webpush_config_invalid", {
      message: isProduction ? "invalid_vapid_keys" : String((err as Error)?.message || "invalid"),
    });
  }
}

const isWebPushConfigured = (): boolean => webPushConfigured;

let serverDbInstance: ServerFirestore | null = null;
const getPushDb = (): ServerFirestore | null => {
  if (serverDbInstance) return serverDbInstance;
  try {
    const configPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, "utf8");
    const cfg = JSON.parse(raw) as {
      apiKey?: string;
      authDomain?: string;
      projectId?: string;
      storageBucket?: string;
      messagingSenderId?: string;
      appId?: string;
      firestoreDatabaseId?: string;
    };
    if (!cfg?.projectId || !cfg?.apiKey) return null;
    const existing = getFirebaseApps().find((a) => a.name === "server-push");
    const fbApp = existing ?? initFirebaseApp(cfg, "server-push");
    serverDbInstance = cfg.firestoreDatabaseId
      ? getServerFirestore(fbApp, cfg.firestoreDatabaseId)
      : getServerFirestore(fbApp);
    return serverDbInstance;
  } catch {
    return null;
  }
};

const isAllowedPushHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "fcm.googleapis.com" || host === "android.googleapis.com") return true;
  if (host.endsWith(".push.services.mozilla.com")) return true;
  if (host.endsWith(".push.apple.com")) return true;
  if (host.endsWith(".notify.windows.com")) return true;
  if (host.endsWith(".push.samsung.com")) return true;
  if (host.endsWith(".push.opera.com")) return true;
  return false;
};

const validatePushEndpoint = async (rawEndpoint: string): Promise<string | null> => {
  if (!rawEndpoint || typeof rawEndpoint !== "string") return null;
  const trimmed = rawEndpoint.trim();
  if (trimmed.length <= 12 || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (!isAllowedPushHost(parsed.hostname)) return null;
  try {
    const records = await dns.lookup(parsed.hostname, { all: true, verbatim: true });
    if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
      return null;
    }
  } catch {
    return null;
  }
  return parsed.toString();
};

const BASE64URL_RE = /^[A-Za-z0-9\-_+=]+$/;

const hashPushEndpoint = (endpoint: string): string =>
  crypto.createHash("sha256").update(endpoint).digest("hex");

const normalizePushIdentity = (val?: string | null): string =>
  String(val || "")
    .trim()
    .toLowerCase()
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[يى]/g, "ي")
    .replace(/\s+/g, " ");

const sanitizePushUrl = (rawUrl: unknown): string => {
  const s = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!s || s.length > 300) return "/";
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  return "/";
};

app.get("/api/push/public-key", (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isWebPushConfigured()) {
    return res.json({ configured: false, publicKey: null });
  }
  return res.json({ configured: true, publicKey: VAPID_PUBLIC_KEY });
});

app.post("/api/push/subscribe", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({
      success: false,
      error: "إعدادات الجلسة غير مهيأة على السيرفر.",
    });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session) {
    return res.status(401).json({
      success: false,
      error: "يرجى تسجيل الدخول أولاً لتفعيل إشعارات الهاتف.",
    });
  }
  if (!isWebPushConfigured()) {
    return res.status(503).json({
      success: false,
      configured: false,
      error: "إشعارات الدفع للخلفية غير مفعلة على السيرفر بعد (يلزم ضبط مفاتيح VAPID).",
    });
  }

  const rawSub = req.body?.subscription;
  const endpoint = await validatePushEndpoint(rawSub?.endpoint);
  const p256dh = typeof rawSub?.keys?.p256dh === "string" ? rawSub.keys.p256dh.trim() : "";
  const authKey = typeof rawSub?.keys?.auth === "string" ? rawSub.keys.auth.trim() : "";

  if (
    !endpoint ||
    p256dh.length < 16 ||
    p256dh.length > 256 ||
    !BASE64URL_RE.test(p256dh) ||
    authKey.length < 8 ||
    authKey.length > 128 ||
    !BASE64URL_RE.test(authKey)
  ) {
    return res.status(400).json({
      success: false,
      error: "بيانات اشتراك الجهاز غير صالحة.",
    });
  }

  const db = getPushDb();
  if (!db) {
    return res.status(503).json({
      success: false,
      error: "تعذر الاتصال بقاعدة البيانات لحفظ اشتراك الجهاز.",
    });
  }

  const subId = hashPushEndpoint(endpoint);
  const now = Date.now();
  const userAgent = String(req.headers["user-agent"] || "").trim().slice(0, 300);

  try {
    const ref = fsDoc(db, "push_subscriptions", subId);
    const existingSnap = await fsGetDoc(ref);
    const createdAt =
      existingSnap.exists() && typeof existingSnap.data()?.createdAt === "number"
        ? (existingSnap.data().createdAt as number)
        : now;

    const payload: Record<string, unknown> = {
      endpoint,
      keys: {
        p256dh,
        auth: authKey,
      },
      username: String(session.username).trim().slice(0, 120),
      delegateName: String(session.name).trim().slice(0, 160),
      role: String(session.role || "delegate").trim().slice(0, 32),
      createdAt,
      updatedAt: now,
    };
    if (session.delegateCode) {
      payload.delegateCode = String(session.delegateCode).trim().slice(0, 64);
    }
    if (userAgent) {
      payload.userAgent = userAgent;
    }

    await fsSetDoc(ref, payload);
    logServerSecurityEvent("push_subscribed", {
      ip: req.ip || "unknown",
      username: session.username.toLowerCase(),
      subIdPrefix: subId.slice(0, 10),
    });
    return res.json({ success: true, id: subId });
  } catch (err) {
    logServerSecurityEvent("push_subscribe_error", {
      message: isProduction ? "write_failed" : String((err as Error)?.message || "write_failed"),
    });
    return res.status(500).json({
      success: false,
      error: "حدث خطأ أثناء حفظ اشتراك الإشعارات.",
    });
  }
});

app.post("/api/push/unsubscribe", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ success: false, error: "SESSION_SECRET is not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session) {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }

  const rawEndpoint = typeof req.body?.endpoint === "string" ? req.body.endpoint.trim() : "";
  if (!rawEndpoint || rawEndpoint.length > 2048 || !rawEndpoint.startsWith("https://")) {
    return res.status(400).json({ success: false, error: "Invalid endpoint" });
  }

  const db = getPushDb();
  if (!db) {
    return res.status(503).json({ success: false, error: "Database unavailable" });
  }

  const subId = hashPushEndpoint(rawEndpoint);
  try {
    const ref = fsDoc(db, "push_subscriptions", subId);
    const snap = await fsGetDoc(ref);
    if (!snap.exists()) {
      return res.json({ success: true, removed: false });
    }
    const ownerUsername = String(snap.data()?.username || "").trim().toLowerCase();
    if (!session.isAdmin && ownerUsername !== session.username.trim().toLowerCase()) {
      return res.status(403).json({ success: false, error: "Forbidden" });
    }
    await fsDeleteDoc(ref);
    logServerSecurityEvent("push_unsubscribed", {
      ip: req.ip || "unknown",
      username: session.username.toLowerCase(),
      subIdPrefix: subId.slice(0, 10),
    });
    return res.json({ success: true, removed: true });
  } catch {
    return res.status(500).json({ success: false, error: "Failed to remove subscription" });
  }
});

app.post("/api/push/send", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({
      success: false,
      error: "SESSION_SECRET غير مضبوط على السيرفر.",
    });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({
      success: false,
      error: "هذه العملية متاحة للمدير فقط.",
    });
  }

  const rl = checkRateLimit(pushSendBuckets, req.ip || "unknown", 20, 60 * 1000);
  if (!rl.allowed) {
    res.setHeader("Retry-After", String(rl.retryAfterSec));
    return res.status(429).json({
      success: false,
      error: "تم تجاوز الحد المسموح لإرسال الإشعارات. يرجى الانتظار قليلاً.",
    });
  }

  if (!isWebPushConfigured()) {
    return res.status(503).json({
      success: false,
      configured: false,
      error: "لم يتم ضبط مفاتيح VAPID على السيرفر بعد (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT).",
    });
  }

  const title = String(req.body?.title || "إشعار جديد - كالة تكريت").trim().slice(0, 120);
  const bodyText = String(req.body?.body || "").trim().slice(0, 500);
  if (!bodyText) {
    return res.status(400).json({ success: false, error: "نص الإشعار مطلوب." });
  }
  const url = sanitizePushUrl(req.body?.url);
  const tag = String(req.body?.tag || `tikrit-${Date.now()}`).trim().slice(0, 64);

  const targetName = normalizePushIdentity(req.body?.targetDelegateName);
  const targetCode = normalizePushIdentity(req.body?.targetDelegateCode);
  const targetUser = normalizePushIdentity(req.body?.targetUsername);
  const isTargeted = Boolean(targetName || targetCode || targetUser);

  const db = getPushDb();
  if (!db) {
    return res.status(503).json({
      success: false,
      error: "تعذر الاتصال بقاعدة البيانات لجلب اشتراكات الأجهزة.",
    });
  }

  try {
    const snap = await fsGetDocs(fsQuery(fsCollection(db, "push_subscriptions"), fsLimit(500)));
    const matchingDocs = snap.docs.filter((d) => {
      const data = d.data();
      if (!data?.endpoint || !data?.keys?.p256dh || !data?.keys?.auth) return false;
      if (!isTargeted) return true;
      const docUser = normalizePushIdentity(data.username);
      const docCode = normalizePushIdentity(data.delegateCode);
      const docName = normalizePushIdentity(data.delegateName);
      if (targetUser && docUser && targetUser === docUser) return true;
      if (targetCode && docCode && targetCode === docCode) return true;
      if (targetName && docName && targetName === docName) return true;
      return false;
    });

    const pushPayload = JSON.stringify({
      title,
      body: bodyText,
      url,
      tag,
      icon: "/logo.png",
      badge: "/favicon.png",
      timestamp: Date.now(),
    });

    let sent = 0;
    let failed = 0;
    let cleaned = 0;
    const CONCURRENCY = 8;

    for (let i = 0; i < matchingDocs.length; i += CONCURRENCY) {
      const chunk = matchingDocs.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (subDoc) => {
          const data = subDoc.data();
          try {
            await webPush.sendNotification(
              {
                endpoint: String(data.endpoint),
                keys: {
                  p256dh: String(data.keys.p256dh),
                  auth: String(data.keys.auth),
                },
              },
              pushPayload,
              { TTL: 60 * 60 * 24 }
            );
            sent += 1;
          } catch (err: unknown) {
            failed += 1;
            const statusCode = Number((err as { statusCode?: number })?.statusCode || 0);
            if (statusCode === 404 || statusCode === 410) {
              try {
                await fsDeleteDoc(subDoc.ref);
                cleaned += 1;
              } catch {
                // ignore cleanup failure
              }
            }
          }
        })
      );
    }

    logServerSecurityEvent("push_sent", {
      ip: req.ip || "unknown",
      actor: session.username.toLowerCase(),
      targeted: isTargeted,
      totalTargets: matchingDocs.length,
      sent,
      failed,
      cleaned,
    });

    return res.json({
      success: true,
      totalTargets: matchingDocs.length,
      sent,
      failed,
      cleaned,
    });
  } catch (err) {
    logServerSecurityEvent("push_send_error", {
      message: isProduction ? "send_failed" : String((err as Error)?.message || "send_failed"),
    });
    return res.status(500).json({
      success: false,
      error: "حدث خطأ أثناء إرسال إشعارات الهاتف.",
    });
  }
});

// --- Background Invoice Location Check-In & Admin-Only Exclusion/History Routes ---
let invoiceLocationStoreInstance: InvoiceLocationStore | null = null;
const getInvoiceLocationStore = (): InvoiceLocationStore | null => {
  if (invoiceLocationStoreInstance) return invoiceLocationStoreInstance;
  if (!isSessionSecretConfigured()) return null;
  const db = getPushDb();
  if (!db) return null;
  invoiceLocationStoreInstance = createFirestoreInvoiceLocationStore(db, SESSION_SECRET);
  return invoiceLocationStoreInstance;
};

app.post("/api/shop-locations/invoice-checkin", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ ok: false, error: "Session secret not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session) {
    return res.status(401).json({ ok: false, error: "Authentication required" });
  }
  const store = getInvoiceLocationStore();
  if (!store) {
    return res.status(503).json({ ok: false, error: "Database unavailable" });
  }
  try {
    const result = await handleInvoiceLocationCheckIn({
      session,
      body: req.body as Record<string, unknown>,
      store,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    logServerSecurityEvent("invoice_location_checkin_error", {
      message: isProduction ? "checkin_failed" : String((err as Error)?.message || "checkin_failed"),
    });
    return res.status(500).json({ ok: false });
  }
});

app.get("/api/admin/invoice-location-settings", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ success: false, error: "SESSION_SECRET is not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }
  const store = getInvoiceLocationStore();
  if (!store) {
    return res.status(503).json({ success: false, error: "Database unavailable" });
  }
  try {
    const result = await handleGetAdminInvoiceLocationSettings({ session, store });
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: "Failed to load settings" });
  }
});

app.post("/api/admin/invoice-location-settings", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ success: false, error: "SESSION_SECRET is not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }
  const store = getInvoiceLocationStore();
  if (!store) {
    return res.status(503).json({ success: false, error: "Database unavailable" });
  }
  try {
    const result = await handleSaveAdminInvoiceLocationSettings({
      session,
      body: req.body as Record<string, unknown>,
      store,
    });
    if (result.status === 200) {
      const count = Array.isArray(result.body.excludedReps) ? result.body.excludedReps.length : 0;
      logServerSecurityEvent("invoice_location_exclusions_updated", {
        ip: req.ip || "unknown",
        actor: session.username.toLowerCase(),
        excludedCount: count,
      });
    }
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: "Failed to save settings" });
  }
});

app.get("/api/admin/invoice-location-history", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ success: false, error: "SESSION_SECRET is not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }
  const store = getInvoiceLocationStore();
  if (!store) {
    return res.status(503).json({ success: false, error: "Database unavailable" });
  }
  try {
    const result = await handleGetAdminInvoiceLocationHistory({
      session,
      limitRaw: req.query?.limit,
      store,
    });
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: "Failed to load history" });
  }
});

app.post("/api/admin/invoice-location-review", requireCsrf, async (req: Request, res: Response) => {
  if (!isSessionSecretConfigured()) {
    return res.status(503).json({ success: false, error: "SESSION_SECRET is not configured" });
  }
  const cookies = parseCookies(req.headers.cookie);
  const session = verifySessionToken(cookies[SESSION_COOKIE_NAME]);
  if (!session || !session.isAdmin) {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }
  const store = getInvoiceLocationStore();
  if (!store) {
    return res.status(503).json({ success: false, error: "Database unavailable" });
  }
  try {
    const result = await handleReviewAdminInvoiceLocation({
      session,
      body: req.body as Record<string, unknown>,
      store,
    });
    if (result.status === 200) {
      logServerSecurityEvent("invoice_location_reviewed", {
        ip: req.ip || "unknown",
        actor: session.username.toLowerCase(),
        action: String(req.body?.action || ""),
        recordId: String(req.body?.recordId || "").slice(0, 64),
      });
    }
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(500).json({ success: false, error: "Failed to review location" });
  }
});

async function startServer() {
  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (!isProduction) {
    const vitePromise = createViteServer({
      configFile: path.resolve(process.cwd(), "vite.config.ts"),
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: "spa",
    }).then((server) => {
      viteServer = server;
      return server;
    });

    app.use(async (req, res, next) => {
      try {
        const vite = viteServer ?? (await vitePromise);
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });

    vitePromise.catch((err) => {
      console.error("Failed to initialize Vite dev middleware:", err);
      process.exit(1);
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        maxAge: "1y",
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*all", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Suppress stack traces and internal error details in client responses (Item #20)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logServerSecurityEvent("unhandled_server_error", { message: isProduction ? "redacted" : err.message });
    if (res.headersSent) return;
    res.status(500).json({ success: false, error: "Internal server error" });
  });

  // Background 2-hour Web Push reminder scheduler for rejected new customer definitions
  const REJECTED_NEW_CUST_REMINDER_MS = 2 * 60 * 60 * 1000;
  const REJECTED_CHECK_INTERVAL_MS = 15 * 60 * 1000;
  let isCheckingRejectedDefs = false;

  const runRejectedNewCustomerReminderCheck = async () => {
    if (isCheckingRejectedDefs || !isWebPushConfigured()) return;
    const db = getPushDb();
    if (!db) return;
    isCheckingRejectedDefs = true;

    try {
      const rejectedSnap = await fsGetDocs(
        fsQuery(
          fsCollection(db, "new_customer_definitions"),
          fsWhere("status", "==", "rejected"),
          fsLimit(200)
        )
      );
      if (rejectedSnap.empty) return;

      const now = Date.now();
      const dueDocs = rejectedSnap.docs.filter((d) => {
        const data = d.data();
        const reviewedMs = typeof data?.reviewedAt === "string" ? new Date(data.reviewedAt).getTime() : 0;
        const safeReviewedMs = Number.isFinite(reviewedMs) ? reviewedMs : 0;
        const baseline = Math.max(
          Number(data?.lastRejectionReminderAt || 0),
          Number(data?.rejectedAt || 0),
          safeReviewedMs,
          Number(data?.timestamp || 0)
        );
        return baseline > 0 && now - baseline >= REJECTED_NEW_CUST_REMINDER_MS;
      });
      if (dueDocs.length === 0) return;

      const subsSnap = await fsGetDocs(fsQuery(fsCollection(db, "push_subscriptions"), fsLimit(500)));
      if (subsSnap.empty) return;

      for (const reqDoc of dueDocs) {
        const data = reqDoc.data();
        const targetName = normalizePushIdentity(data?.delegateName);
        const targetCode = normalizePushIdentity(data?.delegateCode);
        const targetUser = normalizePushIdentity(data?.submittedByUsername);
        if (!targetName && !targetCode && !targetUser) continue;

        const matchingSubs = subsSnap.docs.filter((sd) => {
          const s = sd.data();
          if (!s?.endpoint || !s?.keys?.p256dh || !s?.keys?.auth) return false;
          const docUser = normalizePushIdentity(s.username);
          const docCode = normalizePushIdentity(s.delegateCode);
          const docName = normalizePushIdentity(s.delegateName);
          if (targetUser && docUser && targetUser === docUser) return true;
          if (targetCode && docCode && targetCode === docCode) return true;
          if (targetName && docName && targetName === docName) return true;
          return false;
        });

        const shopName = String(data?.shopSignName || "محل جديد").trim().slice(0, 80);
        const reason = String(data?.rejectionReason || "").trim().slice(0, 200);
        const pushPayload = JSON.stringify({
          title: "تذكير: طلب تعريف محل مرفوض ⚠️",
          body: `الطلب (${shopName}) مرفوض${reason ? ` — السبب: ${reason}` : ""}. يرجى تعديل الطلب وتصحيح سبب الرفض وإعادة إرساله.`,
          url: "/",
          tag: `new-cust-reject-${reqDoc.id}`,
          icon: "/logo.png",
          badge: "/favicon.png",
          timestamp: now,
        });

        await Promise.all(
          matchingSubs.map(async (subDoc) => {
            const subData = subDoc.data();
            try {
              await webPush.sendNotification(
                {
                  endpoint: String(subData.endpoint),
                  keys: {
                    p256dh: String(subData.keys.p256dh),
                    auth: String(subData.keys.auth),
                  },
                },
                pushPayload,
                { TTL: 60 * 60 * 2 }
              );
            } catch (err: unknown) {
              const statusCode = Number((err as { statusCode?: number })?.statusCode || 0);
              if (statusCode === 404 || statusCode === 410) {
                try {
                  await fsDeleteDoc(subDoc.ref);
                } catch {
                  // ignore cleanup failure
                }
              }
            }
          })
        );

        try {
          await fsUpdateDoc(reqDoc.ref, { lastRejectionReminderAt: now });
        } catch {
          // ignore update failure
        }
      }
    } catch {
      // silent background check error
    } finally {
      isCheckingRejectedDefs = false;
    }
  };

  const rejectedReminderTimer = setInterval(() => {
    void runRejectedNewCustomerReminderCheck();
  }, REJECTED_CHECK_INTERVAL_MS);

  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.info(`Server running on http://localhost:${PORT}`);
    setTimeout(() => {
      void runRejectedNewCustomerReminderCheck();
    }, 30000);
  });

  const shutdown = () => {
    clearInterval(rejectedReminderTimer);
    httpServer.close(() => {
      if (viteServer) {
        viteServer.close().finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
