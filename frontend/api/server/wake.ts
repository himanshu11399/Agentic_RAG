import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildWakeCookie,
  getBackendBaseUrl,
  hasWakeAttemptInSession,
  sendJson,
  verifyClerkRequest,
} from "../_lib/accessControl.js";

async function pingBackendHealth(backendBase: string): Promise<"online" | "waking"> {
  try {
    const resp = await fetch(`${backendBase}/health`, {
      method: "GET",
      signal: AbortSignal.timeout(6000),
    });
    if (resp.ok) {
      return "online";
    }
  } catch {
    // Expected while a cold-starting container spins up.
  }
  return "waking";
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  if (req.method !== "POST") {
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

  if (hasWakeAttemptInSession(req, user.userId, user.sessionId)) {
    sendJson(res, 429, {
      detail: "Wake-up has already been triggered once for this session.",
      code: "WAKE_LIMIT_REACHED",
      wakeAttempted: true,
    });
    return;
  }

  const wakeCookie = buildWakeCookie(req, user.userId, user.sessionId);
  const backendBase = getBackendBaseUrl();
  const renderApiKey = process.env.RENDER_API_KEY?.trim();
  const renderServiceId = process.env.RENDER_SERVICE_ID?.trim();
  const renderDeployHook = process.env.RENDER_DEPLOY_HOOK_URL?.trim();

  if (renderApiKey && renderServiceId) {
    try {
      const renderResp = await fetch(
        `https://api.render.com/v1/services/${encodeURIComponent(renderServiceId)}/resume`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${renderApiKey}`,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(8000),
        },
      );

      if (renderResp.ok) {
        const nextStatus = await pingBackendHealth(backendBase);
        sendJson(
          res,
          200,
          {
            accepted: true,
            status: nextStatus,
            wakeAttempted: true,
            provider: "render-api",
          },
          [wakeCookie],
        );
        return;
      }

      // Free-tier idle spin-down returns 400/409 on /resume because service is not suspended.
      if (renderResp.status === 400 || renderResp.status === 409) {
        const nextStatus = await pingBackendHealth(backendBase);
        sendJson(
          res,
          200,
          {
            accepted: true,
            status: nextStatus,
            wakeAttempted: true,
            provider: "http-ping",
          },
          [wakeCookie],
        );
        return;
      }

      sendJson(
        res,
        502,
        {
          detail: `Hosting provider rejected wake-up request (${renderResp.status}).`,
          wakeAttempted: true,
        },
        [wakeCookie],
      );
      return;
    } catch {
      sendJson(
        res,
        502,
        {
          detail: "Failed to reach hosting provider wake-up API.",
          wakeAttempted: true,
        },
        [wakeCookie],
      );
      return;
    }
  }

  if (renderDeployHook) {
    try {
      const hookResp = await fetch(renderDeployHook, {
        method: "POST",
        signal: AbortSignal.timeout(8000),
      });
      if (!hookResp.ok) {
        sendJson(
          res,
          502,
          {
            detail: `Wake-up webhook returned status ${hookResp.status}.`,
            wakeAttempted: true,
          },
          [wakeCookie],
        );
        return;
      }

      sendJson(
        res,
        200,
        {
          accepted: true,
          status: "waking",
          wakeAttempted: true,
          provider: "deploy-hook",
        },
        [wakeCookie],
      );
      return;
    } catch {
      sendJson(
        res,
        502,
        {
          detail: "Failed to trigger wake-up webhook.",
          wakeAttempted: true,
        },
        [wakeCookie],
      );
      return;
    }
  }

  const nextStatus = await pingBackendHealth(backendBase);
  sendJson(
    res,
    200,
    {
      accepted: true,
      status: nextStatus,
      wakeAttempted: true,
      provider: "http-ping",
    },
    [wakeCookie],
  );
}
