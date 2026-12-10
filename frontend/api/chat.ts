import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildAccessStatus,
  buildUsageCookie,
  getBackendBaseUrl,
  readRequestBuffer,
  resolveUserAccess,
  sendJson,
  verifyClerkRequest,
} from "./_lib/accessControl.js";

const MAX_CHAT_BODY_BYTES = 256 * 1024;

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
      detail: "Your session has expired. Please sign in again.",
    });
    return;
  }

  const { status, usageCookieToSet } = await resolveUserAccess(req, user, true);

  if (!status.isAuthorized && status.messagesUsed >= status.messageLimit) {
    sendJson(
      res,
      403,
      {
        detail: `Free message limit reached (${status.messageLimit}/${status.messageLimit} messages used). Enter a security code to unlock full access.`,
        code: "MESSAGE_LIMIT_REACHED",
        accessStatus: status,
      },
      usageCookieToSet ? [usageCookieToSet] : undefined,
    );
    return;
  }

  let bodyBuffer: Buffer;
  try {
    bodyBuffer = await readRequestBuffer(req, MAX_CHAT_BODY_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(res, 413, { detail: "Message payload is too large." });
      return;
    }
    sendJson(res, 400, { detail: "Unable to read chat request body." });
    return;
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(`${getBackendBaseUrl()}/api/v1/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${user.token}`,
      },
      body: new Uint8Array(bodyBuffer),
    });
  } catch {
    sendJson(
      res,
      502,
      {
        detail:
          "Unable to connect to the AI server. Check that the backend is running.",
      },
      usageCookieToSet ? [usageCookieToSet] : undefined,
    );
    return;
  }

  const upstreamData = await upstreamResponse.json().catch(() => null);

  if (!upstreamResponse.ok) {
    sendJson(
      res,
      upstreamResponse.status,
      upstreamData ?? {
        detail: `The server returned an error (${upstreamResponse.status}).`,
      },
      usageCookieToSet ? [usageCookieToSet] : undefined,
    );
    return;
  }

  const nextMessagesUsed = status.messagesUsed + 1;
  const nextStatus = buildAccessStatus(
    status.isAuthorized,
    nextMessagesUsed,
    status.filesUploaded,
  );
  const updatedUsageCookie = buildUsageCookie(
    req,
    user.userId,
    nextMessagesUsed,
    status.filesUploaded,
  );

  const responsePayload =
    upstreamData && typeof upstreamData === "object"
      ? { ...upstreamData, accessStatus: nextStatus }
      : upstreamData;

  sendJson(res, 200, responsePayload, [updatedUsageCookie]);
}
