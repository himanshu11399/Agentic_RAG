import type { IncomingMessage, ServerResponse } from "node:http";
import {
  resolveUserAccess,
  sendJson,
  verifyClerkRequest,
} from "../_lib/accessControl.js";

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

  const { status, usageCookieToSet } = await resolveUserAccess(req, user, true);

  sendJson(
    res,
    200,
    status,
    usageCookieToSet ? [usageCookieToSet] : undefined,
  );
}
