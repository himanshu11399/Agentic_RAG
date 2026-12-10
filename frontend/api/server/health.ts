import type { IncomingMessage, ServerResponse } from "node:http";
import {
  getBackendBaseUrl,
  hasWakeAttemptInSession,
  sendJson,
  verifyClerkRequest,
} from "../_lib/accessControl.js";

function getHealthCheckTimeoutMs(): number {
  const raw = process.env.HEALTH_CHECK_TIMEOUT_MS;
  if (!raw) return 5000;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1000 && parsed <= 15000
    ? parsed
    : 5000;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== "GET") {
    sendJson(res, 405, { detail: "Method not allowed." });
    return;
  }

  const user = await verifyClerkRequest(req);
  if (!user) {
    sendJson(res, 401, {
      detail: "Authentication required. Please sign in again.",
    });
    return;
  }

  const wakeAttempted = hasWakeAttemptInSession(
    req,
    user.userId,
    user.sessionId,
  );
  const backendBase = getBackendBaseUrl();
  const timeoutMs = getHealthCheckTimeoutMs();

  try {
    const response = await fetch(`${backendBase}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.ok) {
      const body = (await response.json().catch(() => null)) as {
        status?: unknown;
      } | null;
      if (!body || body.status === "ok" || body.status === "running") {
        sendJson(res, 200, {
          status: "online",
          wakeAttempted,
          checkedAt: new Date().toISOString(),
        });
        return;
      }
    }

    if (response.status >= 500 && response.status !== 502 && response.status !== 503 && response.status !== 504) {
      sendJson(res, 200, {
        status: "error",
        wakeAttempted,
        detail: `Backend health check returned status ${response.status}.`,
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    sendJson(res, 200, {
      status: "sleeping",
      wakeAttempted,
      detail: "Backend service is currently sleeping or starting up.",
      checkedAt: new Date().toISOString(),
    });
  } catch {
    sendJson(res, 200, {
      status: "sleeping",
      wakeAttempted,
      detail: "Backend server did not respond within the health check timeout.",
      checkedAt: new Date().toISOString(),
    });
  }
}
