import crypto from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

export type AccessTier = "standard" | "authorized";

export interface AccessStatus {
  tier: AccessTier;
  isAuthorized: boolean;
  messagesUsed: number;
  messageLimit: number;
  remainingMessages: number | null;
  filesUploaded: number;
  fileLimit: number;
  remainingFiles: number | null;
}

interface AuthCookiePayload {
  sub: string;
  tier: "authorized";
  exp: number;
}

interface UsageCookiePayload {
  sub: string;
  messagesUsed: number;
  filesUploaded: number;
  exp: number;
}

interface WakeCookiePayload {
  sub: string;
  sid: string;
  wakeAttempted: true;
  exp: number;
}

export interface VerifiedUser {
  userId: string;
  sessionId: string;
  token: string;
}

interface JsonWebKeyWithMeta extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const AUTH_COOKIE_NAME = "rag_access_auth";
const USAGE_COOKIE_NAME = "rag_access_usage";
const WAKE_COOKIE_NAME = "rag_server_wake";
const AUTH_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const USAGE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const WAKE_TTL_SECONDS = 60 * 60 * 24; // 1 day (scoped to Clerk sid)
const JWKS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const CODE_ATTEMPT_WINDOW_MS = 60 * 1000;
const MAX_FAILED_CODE_ATTEMPTS = 5;

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");
const wakeAttemptedSessions = new Set<string>();

let cachedJwks: {
  url: string;
  expiresAt: number;
  keys: JsonWebKeyWithMeta[];
} | null = null;

const failedCodeAttempts = new Map<string, number[]>();

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getFreeMessageLimit(): number {
  return parsePositiveInt(process.env.FREE_MESSAGE_LIMIT, 10);
}

export function getFreeFileLimit(): number {
  return parsePositiveInt(process.env.FREE_FILE_LIMIT, 1);
}

export function getBackendBaseUrl(): string {
  const raw = (
    process.env.BACKEND_API_URL ||
    process.env.VITE_API_BASE_URL ||
    "http://localhost:8000"
  ).trim();
  return raw.replace(/\/+$/, "");
}

function getCookieSigningSecret(): string {
  const explicit = process.env.ACCESS_COOKIE_SECRET?.trim();
  if (explicit) return explicit;

  const code = process.env.CHAT_SECURITY_CODE?.trim();
  const clerkKey = (
    process.env.CLERK_PUBLISHABLE_KEY ||
    process.env.VITE_CLERK_PUBLISHABLE_KEY ||
    ""
  ).trim();

  if (code) {
    return crypto
      .createHmac("sha256", "agentic-rag-access-cookie-v1")
      .update(`${code}:${clerkKey}`)
      .digest("hex");
  }

  return EPHEMERAL_FALLBACK_SECRET;
}

function getExpectedClerkIssuer(): string | null {
  const explicitIssuer = process.env.CLERK_ISSUER?.trim();
  if (explicitIssuer) {
    return explicitIssuer.replace(/\/+$/, "");
  }

  const publishableKey = (
    process.env.CLERK_PUBLISHABLE_KEY ||
    process.env.VITE_CLERK_PUBLISHABLE_KEY ||
    ""
  ).trim();

  const match = publishableKey.match(/^pk_(?:test|live)_(.+)$/);
  if (!match) return null;

  try {
    const decoded = Buffer.from(match[1], "base64")
      .toString("utf8")
      .replace(/\$$/, "")
      .trim();
    if (!decoded) return null;
    return decoded.startsWith("http")
      ? decoded.replace(/\/+$/, "")
      : `https://${decoded.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

function parseBase64UrlJson<T>(segment: string): T | null {
  try {
    const json = Buffer.from(segment, "base64url").toString("utf8");
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

async function getClerkJwks(jwksUrl: string, forceRefresh = false): Promise<JsonWebKeyWithMeta[]> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedJwks &&
    cachedJwks.url === jwksUrl &&
    cachedJwks.expiresAt > now
  ) {
    return cachedJwks.keys;
  }

  const response = await fetch(jwksUrl);
  if (!response.ok) {
    throw new Error(`Unable to fetch Clerk JWKS (${response.status})`);
  }

  const body = (await response.json()) as { keys?: JsonWebKeyWithMeta[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  cachedJwks = {
    url: jwksUrl,
    expiresAt: now + JWKS_CACHE_TTL_MS,
    keys,
  };
  return keys;
}

export async function verifyClerkRequest(
  req: IncomingMessage,
): Promise<VerifiedUser | null> {
  const authHeader = req.headers.authorization;
  const headerValue = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (!headerValue || !headerValue.startsWith("Bearer ")) {
    return null;
  }

  const token = headerValue.slice("Bearer ".length).trim();
  if (!token || token.length > 16_384) {
    return null;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = parseBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  const claims = parseBase64UrlJson<{
    sub?: unknown;
    sid?: unknown;
    iss?: unknown;
    exp?: unknown;
    nbf?: unknown;
  }>(payloadB64);

  if (!header || !claims || header.alg !== "RS256") {
    return null;
  }

  if (typeof claims.sub !== "string" || !claims.sub) {
    return null;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp + 60 < nowSeconds) {
    return null;
  }
  if (typeof claims.nbf === "number" && claims.nbf - 60 > nowSeconds) {
    return null;
  }

  const expectedIssuer = getExpectedClerkIssuer();
  if (!expectedIssuer) {
    return null;
  }

  const tokenIssuer =
    typeof claims.iss === "string" ? claims.iss.replace(/\/+$/, "") : "";
  if (tokenIssuer !== expectedIssuer) {
    return null;
  }

  const jwksUrl = (
    process.env.CLERK_JWKS_URL?.trim() || `${expectedIssuer}/.well-known/jwks.json`
  ).trim();

  let keys: JsonWebKeyWithMeta[];
  try {
    keys = await getClerkJwks(jwksUrl, false);
  } catch {
    return null;
  }

  let matchedKey = header.kid
    ? keys.find((key) => key.kid === header.kid)
    : keys[0];

  if (!matchedKey && header.kid) {
    try {
      keys = await getClerkJwks(jwksUrl, true);
      matchedKey = keys.find((key) => key.kid === header.kid);
    } catch {
      return null;
    }
  }

  if (!matchedKey) {
    return null;
  }

  try {
    const publicKey = crypto.createPublicKey({
      key: matchedKey,
      format: "jwk",
    });
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();

    const signature = Buffer.from(sigB64, "base64url");
    if (!verifier.verify(publicKey, signature)) {
      return null;
    }
  } catch {
    return null;
  }

  const sessionId =
    typeof claims.sid === "string" && claims.sid ? claims.sid : claims.sub;

  return {
    userId: claims.sub,
    sessionId,
    token,
  };
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const rawHeader = req.headers.cookie;
  const cookieHeader = Array.isArray(rawHeader) ? rawHeader.join(";") : rawHeader;
  if (!cookieHeader) return {};

  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function signCookieValue<T extends object>(payload: T): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getCookieSigningSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

function verifyCookieValue<T extends { exp?: number }>(
  raw: string | undefined,
): T | null {
  if (!raw) return null;
  const dotIdx = raw.indexOf(".");
  if (dotIdx <= 0) return null;

  const data = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  if (!data || !sig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getCookieSigningSecret())
    .update(data)
    .digest("base64url");

  const actualBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    actualBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(actualBuf, expectedBuf)
  ) {
    return null;
  }

  const parsed = parseBase64UrlJson<T>(data);
  if (!parsed) return null;

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof parsed.exp !== "number" || parsed.exp < nowSeconds) {
    return null;
  }

  return parsed;
}

function isSecureRequest(req: IncomingMessage): boolean {
  const proto = req.headers["x-forwarded-proto"];
  const protoStr = Array.isArray(proto) ? proto[0] : proto;
  if (protoStr === "https") return true;
  if (process.env.VERCEL === "1") return true;
  return process.env.NODE_ENV === "production";
}

function formatCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function buildAuthorizedCookies(
  req: IncomingMessage,
  userId: string,
  messagesUsed: number,
  filesUploaded: number,
): string[] {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const secure = isSecureRequest(req);

  const authToken = signCookieValue<AuthCookiePayload>({
    sub: userId,
    tier: "authorized",
    exp: nowSeconds + AUTH_TTL_SECONDS,
  });

  const usageToken = signCookieValue<UsageCookiePayload>({
    sub: userId,
    messagesUsed,
    filesUploaded,
    exp: nowSeconds + USAGE_TTL_SECONDS,
  });

  return [
    formatCookie(AUTH_COOKIE_NAME, authToken, AUTH_TTL_SECONDS, secure),
    formatCookie(USAGE_COOKIE_NAME, usageToken, USAGE_TTL_SECONDS, secure),
  ];
}

export function buildUsageCookie(
  req: IncomingMessage,
  userId: string,
  messagesUsed: number,
  filesUploaded: number,
): string {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const secure = isSecureRequest(req);

  const usageToken = signCookieValue<UsageCookiePayload>({
    sub: userId,
    messagesUsed,
    filesUploaded,
    exp: nowSeconds + USAGE_TTL_SECONDS,
  });

  return formatCookie(USAGE_COOKIE_NAME, usageToken, USAGE_TTL_SECONDS, secure);
}

export function readAuthCookieForUser(
  req: IncomingMessage,
  userId: string,
): boolean {
  const cookies = parseCookies(req);
  const auth = verifyCookieValue<AuthCookiePayload>(cookies[AUTH_COOKIE_NAME]);
  return Boolean(auth && auth.sub === userId && auth.tier === "authorized");
}

export function readUsageCookieForUser(
  req: IncomingMessage,
  userId: string,
): { messagesUsed: number; filesUploaded: number } | null {
  const cookies = parseCookies(req);
  const usage = verifyCookieValue<UsageCookiePayload>(cookies[USAGE_COOKIE_NAME]);
  if (!usage || usage.sub !== userId) return null;

  return {
    messagesUsed: Math.max(0, Math.floor(usage.messagesUsed || 0)),
    filesUploaded: Math.max(0, Math.floor(usage.filesUploaded || 0)),
  };
}

export function buildWakeCookie(
  req: IncomingMessage,
  userId: string,
  sessionId: string,
): string {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const secure = isSecureRequest(req);
  wakeAttemptedSessions.add(`${userId}:${sessionId}`);

  const wakeToken = signCookieValue<WakeCookiePayload>({
    sub: userId,
    sid: sessionId,
    wakeAttempted: true,
    exp: nowSeconds + WAKE_TTL_SECONDS,
  });

  return formatCookie(WAKE_COOKIE_NAME, wakeToken, WAKE_TTL_SECONDS, secure);
}

export function hasWakeAttemptInSession(
  req: IncomingMessage,
  userId: string,
  sessionId: string,
): boolean {
  if (wakeAttemptedSessions.has(`${userId}:${sessionId}`)) {
    return true;
  }

  const cookies = parseCookies(req);
  const wake = verifyCookieValue<WakeCookiePayload>(cookies[WAKE_COOKIE_NAME]);
  return Boolean(
    wake &&
      wake.wakeAttempted === true &&
      wake.sub === userId &&
      wake.sid === sessionId,
  );
}

async function fetchBackendUsageCounts(
  token: string,
): Promise<{ messagesUsed: number; filesUploaded: number } | null> {
  const backendBase = getBackendBaseUrl();
  const headers = { Authorization: `Bearer ${token}` };

  try {
    const convResp = await fetch(`${backendBase}/api/v1/conversations`, {
      headers,
    });
    if (!convResp.ok) return null;

    const conversations = (await convResp.json()) as Array<{ id?: string }>;
    if (!Array.isArray(conversations) || conversations.length === 0) {
      return { messagesUsed: 0, filesUploaded: 0 };
    }

    const recent = conversations.slice(0, 25);
    const perConvCounts = await Promise.all(
      recent.map(async (conv) => {
        if (!conv?.id) return { msgs: 0, files: 0 };
        const id = encodeURIComponent(conv.id);
        const [msgRes, srcRes] = await Promise.all([
          fetch(`${backendBase}/api/v1/conversations/${id}/messages`, { headers })
            .then((r) => (r.ok ? r.json() : []))
            .catch(() => []),
          fetch(`${backendBase}/api/v1/conversations/${id}/sources`, { headers })
            .then((r) => (r.ok ? r.json() : []))
            .catch(() => []),
        ]);

        const msgs = Array.isArray(msgRes)
          ? msgRes.filter(
              (m: { role?: string }) => m && m.role === "user",
            ).length
          : 0;
        const files = Array.isArray(srcRes)
          ? srcRes.filter(
              (s: { source_type?: string }) => s && s.source_type === "pdf",
            ).length
          : 0;

        return { msgs, files };
      }),
    );

    return perConvCounts.reduce(
      (acc, cur) => ({
        messagesUsed: acc.messagesUsed + cur.msgs,
        filesUploaded: acc.filesUploaded + cur.files,
      }),
      { messagesUsed: 0, filesUploaded: 0 },
    );
  } catch {
    return null;
  }
}

export function buildAccessStatus(
  isAuthorized: boolean,
  messagesUsed: number,
  filesUploaded: number,
): AccessStatus {
  const messageLimit = getFreeMessageLimit();
  const fileLimit = getFreeFileLimit();

  return {
    tier: isAuthorized ? "authorized" : "standard",
    isAuthorized,
    messagesUsed,
    messageLimit,
    remainingMessages: isAuthorized
      ? null
      : Math.max(0, messageLimit - messagesUsed),
    filesUploaded,
    fileLimit,
    remainingFiles: isAuthorized ? null : Math.max(0, fileLimit - filesUploaded),
  };
}

export async function resolveUserAccess(
  req: IncomingMessage,
  user: VerifiedUser,
  reconcileMissingUsageCookie = true,
): Promise<{
  status: AccessStatus;
  usageCookieToSet?: string;
}> {
  const isAuthorized = readAuthCookieForUser(req, user.userId);
  const cookieUsage = readUsageCookieForUser(req, user.userId);

  if (cookieUsage) {
    return {
      status: buildAccessStatus(
        isAuthorized,
        cookieUsage.messagesUsed,
        cookieUsage.filesUploaded,
      ),
    };
  }

  let messagesUsed = 0;
  let filesUploaded = 0;
  let reconciled = false;

  if (reconcileMissingUsageCookie) {
    const backendCounts = await fetchBackendUsageCounts(user.token);
    if (backendCounts) {
      messagesUsed = backendCounts.messagesUsed;
      filesUploaded = backendCounts.filesUploaded;
      reconciled = true;
    }
  }

  const status = buildAccessStatus(isAuthorized, messagesUsed, filesUploaded);
  return {
    status,
    usageCookieToSet: reconciled
      ? buildUsageCookie(req, user.userId, messagesUsed, filesUploaded)
      : undefined,
  };
}

export function checkCodeVerificationRateLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (failedCodeAttempts.get(userId) ?? []).filter(
    (ts) => now - ts < CODE_ATTEMPT_WINDOW_MS,
  );
  failedCodeAttempts.set(userId, recent);
  return recent.length < MAX_FAILED_CODE_ATTEMPTS;
}

export function recordFailedCodeAttempt(userId: string): void {
  const now = Date.now();
  const recent = (failedCodeAttempts.get(userId) ?? []).filter(
    (ts) => now - ts < CODE_ATTEMPT_WINDOW_MS,
  );
  recent.push(now);
  failedCodeAttempts.set(userId, recent);
}

export function clearFailedCodeAttempts(userId: string): void {
  failedCodeAttempts.delete(userId);
}

export function verifySecurityCodeConstantTime(submittedCode: string): boolean {
  const expected = process.env.CHAT_SECURITY_CODE?.trim();
  if (!expected) return false;

  const submittedDigest = crypto
    .createHash("sha256")
    .update(submittedCode.trim(), "utf8")
    .digest();
  const expectedDigest = crypto
    .createHash("sha256")
    .update(expected, "utf8")
    .digest();

  return crypto.timingSafeEqual(submittedDigest, expectedDigest);
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  cookies?: string[],
): void {
  if (cookies && cookies.length > 0) {
    res.setHeader("Set-Cookie", cookies);
  }
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export async function readRequestBuffer(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("PAYLOAD_TOO_LARGE");
    }
    chunks.push(buf);
  }

  return Buffer.concat(chunks);
}
