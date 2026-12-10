import type { IncomingMessage, ServerResponse } from "node:http";
import {
  buildAccessStatus,
  buildAuthorizedCookies,
  checkCodeVerificationRateLimit,
  clearFailedCodeAttempts,
  readRequestBuffer,
  recordFailedCodeAttempt,
  resolveUserAccess,
  sendJson,
  verifyClerkRequest,
  verifySecurityCodeConstantTime,
} from "../_lib/accessControl.js";

const MAX_VERIFY_BODY_BYTES = 4096;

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

  if (!process.env.CHAT_SECURITY_CODE?.trim()) {
    sendJson(res, 503, {
      detail: "Security code verification is not configured on the server.",
    });
    return;
  }

  if (!checkCodeVerificationRateLimit(user.userId)) {
    sendJson(res, 429, {
      detail: "Too many incorrect attempts. Please wait a minute and try again.",
    });
    return;
  }

  let parsedBody: { code?: unknown } | null;
  try {
    const raw = await readRequestBuffer(req, MAX_VERIFY_BODY_BYTES);
    parsedBody = JSON.parse(raw.toString("utf8")) as { code?: unknown };
  } catch (error) {
    if (error instanceof Error && error.message === "PAYLOAD_TOO_LARGE") {
      sendJson(res, 413, { detail: "Request payload too large." });
      return;
    }
    sendJson(res, 400, { detail: "Invalid JSON request body." });
    return;
  }

  const submittedCode =
    typeof parsedBody?.code === "string" ? parsedBody.code.trim() : "";

  if (!submittedCode) {
    sendJson(res, 400, { detail: "Please enter a security code." });
    return;
  }

  const { status } = await resolveUserAccess(req, user, false);

  if (!verifySecurityCodeConstantTime(submittedCode)) {
    recordFailedCodeAttempt(user.userId);
    sendJson(res, 403, {
      detail: "Invalid security code. Please check the code and try again.",
      code: "INVALID_SECURITY_CODE",
    });
    return;
  }

  clearFailedCodeAttempts(user.userId);

  const authorizedStatus = buildAccessStatus(
    true,
    status.messagesUsed,
    status.filesUploaded,
  );
  const cookies = buildAuthorizedCookies(
    req,
    user.userId,
    status.messagesUsed,
    status.filesUploaded,
  );

  sendJson(res, 200, { verified: true, accessStatus: authorizedStatus }, cookies);
}
