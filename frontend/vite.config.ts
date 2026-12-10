import { defineConfig } from "vitest/config";
import { loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";

type ApiHandler = (
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void> | void;

const API_ROUTE_MAP: Record<string, string> = {
  "/api/access/status": "/api/access/status.ts",
  "/api/access/verify": "/api/access/verify.ts",
  "/api/chat": "/api/chat.ts",
  "/api/upload-pdf": "/api/upload-pdf.ts",
  "/api/server/health": "/api/server/health.ts",
  "/api/server/wake": "/api/server/wake.ts",
};

function devApiPlugin(): Plugin {
  return {
    name: "dev-serverless-api-middleware",
    apply: "serve",
    configureServer(server) {
      const env = loadEnv(server.config.mode, process.cwd(), "");
      for (const [key, value] of Object.entries(env)) {
        if (!(key in process.env)) {
          process.env[key] = value;
        }
      }

      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || "").split("?")[0];
        const modulePath = API_ROUTE_MAP[pathname];
        if (!modulePath) {
          next();
          return;
        }

        void (async () => {
          try {
            const mod = (await server.ssrLoadModule(modulePath)) as {
              default?: ApiHandler;
            };
            if (typeof mod.default !== "function") {
              res.statusCode = 500;
              res.end("API handler not found.");
              return;
            }
            await mod.default(req, res);
          } catch (error) {
            console.error(`[dev-api] Error handling ${pathname}:`, error);
            if (!res.headersSent) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({
                  detail: "Internal server error in API handler.",
                }),
              );
            }
          }
        })();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devApiPlugin()],
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    css: true,
    restoreMocks: true,
  },
});
