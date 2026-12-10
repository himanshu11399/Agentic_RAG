import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import {
  buildAuthorizedCookies,
  buildUsageCookie,
  buildWakeCookie,
  hasWakeAttemptInSession,
  readAuthCookieForUser,
  readUsageCookieForUser,
  verifySecurityCodeConstantTime,
} from "./accessControl.js";

describe("Serverless Access Control Helpers", () => {
  it("verifies signed HttpOnly cookies are bound per userId and constant-time code check rejects mismatches", () => {
    const prevCode = process.env.CHAT_SECURITY_CODE;
    process.env.CHAT_SECURITY_CODE = "test-access-code-2026";

    try {
      expect(verifySecurityCodeConstantTime("wrong-code")).toBe(false);
      expect(verifySecurityCodeConstantTime("test-access-code-2026")).toBe(
        true,
      );

      const mockReq = { headers: {} } as IncomingMessage;
      const cookies = buildAuthorizedCookies(mockReq, "user-abc", 3, 1);
      const cookieHeader = cookies.map((c) => c.split(";")[0]).join("; ");

      const authedReq = {
        headers: { cookie: cookieHeader },
      } as IncomingMessage;

      expect(readAuthCookieForUser(authedReq, "user-abc")).toBe(true);
      expect(readAuthCookieForUser(authedReq, "other-user")).toBe(false);
      expect(readUsageCookieForUser(authedReq, "user-abc")).toEqual({
        messagesUsed: 3,
        filesUploaded: 1,
      });

      const updatedUsageCookie = buildUsageCookie(
        mockReq,
        "user-abc",
        4,
        1,
      ).split(";")[0];
      expect(
        readUsageCookieForUser(
          { headers: { cookie: updatedUsageCookie } } as IncomingMessage,
          "user-abc",
        ),
      ).toEqual({ messagesUsed: 4, filesUploaded: 1 });

      const wakeCookieHeader = buildWakeCookie(
        mockReq,
        "user-abc",
        "sess-1",
      ).split(";")[0];
      expect(
        hasWakeAttemptInSession(
          { headers: { cookie: wakeCookieHeader } } as IncomingMessage,
          "user-abc",
          "sess-1",
        ),
      ).toBe(true);
      expect(
        hasWakeAttemptInSession(
          { headers: { cookie: wakeCookieHeader } } as IncomingMessage,
          "user-abc",
          "sess-2",
        ),
      ).toBe(false);
    } finally {
      if (prevCode === undefined) {
        delete process.env.CHAT_SECURITY_CODE;
      } else {
        process.env.CHAT_SECURITY_CODE = prevCode;
      }
    }
  });
});
