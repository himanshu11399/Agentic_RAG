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

// Vercel serverless functions cap request bodies at 4.5 MB.
const MAX_SERVERLESS_UPLOAD_BYTES = Math.floor(4.4 * 1024 * 1024);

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

  const url = new URL(req.url || "/api/upload-pdf", "http://localhost");
  const headerConvId = req.headers["x-conversation-id"];
  const conversationId = (
    url.searchParams.get("conversation_id") ||
    (Array.isArray(headerConvId) ? headerConvId[0] : headerConvId) ||
    ""
  ).trim();

  if (!conversationId) {
    sendJson(res, 400, { detail: "Conversation ID is required." });
    return;
  }

  const { status, usageCookieToSet } = await resolveUserAccess(req, user, true);

  if (!status.isAuthorized && status.filesUploaded >= status.fileLimit) {
    sendJson(
      res,
      403,
      {
        detail: `Free file upload limit reached (${status.filesUploaded}/${status.fileLimit} file used). Enter a security code to unlock unlimited uploads.`,
        code: "FILE_LIMIT_REACHED",
        accessStatus: status,
      },
      usageCookieToSet ? [usageCookieToSet] : undefined,
    );
    return;
  }

  const contentTypeHeader = req.headers["content-type"];
  const contentType = Array.isArray(contentTypeHeader)
    ? contentTypeHeader[0]
    : contentTypeHeader;

  if (!contentType || !contentType.includes("multipart/form-data")) {
    sendJson(res, 400, { detail: "Expected multipart/form-data PDF upload." });
    return;
  }

  let bodyBuffer: Buffer;
  try {
    bodyBuffer = await readRequestBuffer(req, MAX_SERVERLESS_UPLOAD_BYTES);
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(
        res,
        413,
        {
          detail:
            "PDF upload exceeds the 4.4 MB serverless upload proxy limit. Please choose a smaller PDF.",
        },
        usageCookieToSet ? [usageCookieToSet] : undefined,
      );
      return;
    }
    sendJson(res, 400, { detail: "Unable to read uploaded file." });
    return;
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(
      `${getBackendBaseUrl()}/api/v1/conversations/${encodeURIComponent(conversationId)}/sources/pdf`,
      {
        method: "POST",
        headers: {
          "Content-Type": contentType,
          Authorization: `Bearer ${user.token}`,
        },
        body: new Uint8Array(bodyBuffer),
      },
    );
  } catch {
    sendJson(
      res,
      502,
      { detail: "Unable to connect to the backend." },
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
        detail: `PDF upload failed (${upstreamResponse.status}).`,
      },
      usageCookieToSet ? [usageCookieToSet] : undefined,
    );
    return;
  }

  const nextFilesUploaded = status.filesUploaded + 1;
  const nextStatus = buildAccessStatus(
    status.isAuthorized,
    status.messagesUsed,
    nextFilesUploaded,
  );
  const updatedUsageCookie = buildUsageCookie(
    req,
    user.userId,
    status.messagesUsed,
    nextFilesUploaded,
  );

  const responsePayload =
    upstreamData && typeof upstreamData === "object"
      ? { ...upstreamData, accessStatus: nextStatus }
      : upstreamData;

  sendJson(res, upstreamResponse.status, responsePayload, [updatedUsageCookie]);
}
