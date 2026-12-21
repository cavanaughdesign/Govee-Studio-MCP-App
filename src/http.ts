import http from "node:http";
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  localhostAllowedOrigins,
  originValidationResponse,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { GoveeService } from "./domain/govee-service.js";
import { AutomationRunner } from "./domain/automation-runner.js";
import { createServer, loadDefaultSkillsCatalog, loadStudioHtml } from "./factory.js";
import { logger } from "./util/logger.js";
import * as db from "./db/index.js";

export interface HttpAppHandle {
  app: { fetch: (request: Request) => Promise<Response> };
  handler: ReturnType<typeof createMcpHandler>;
}

export function createGoveeHttpApp(opts?: {
  service?: GoveeService;
  automationRunner?: AutomationRunner;
  skillsCatalog?: Awaited<ReturnType<typeof loadDefaultSkillsCatalog>>;
  standaloneUrl?: string | (() => string);
}): HttpAppHandle {
  const service = opts?.service ?? new GoveeService();
  const automationRunner = opts?.automationRunner ?? new AutomationRunner(service);
  const getStandaloneUrl = () =>
    typeof opts?.standaloneUrl === "function" ? opts.standaloneUrl() : opts?.standaloneUrl;

  const handler = createMcpHandler(() =>
    createServer({
      service,
      automationRunner,
      skillsCatalog: opts?.skillsCatalog ?? null,
      standaloneUrl: getStandaloneUrl(),
    })
  );

  const allowedHosts = localhostAllowedHostnames();
  const allowedOrigins = localhostAllowedOrigins();

  const app = {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);

      // Strict Host & Origin checks BEFORE any route (including /api/bootstrap, /studio, /healthz, /mcp)
      const rejected =
        hostHeaderValidationResponse(request, allowedHosts) ??
        originValidationResponse(request, allowedOrigins);
      if (rejected) return rejected;

      if (url.pathname === "/healthz" && request.method === "GET") {
        return new Response(
          JSON.stringify({
            status: "ok",
            dryRun: service.getConfig().dryRun,
            lanEnabled: service.getConfig().lanEnabled,
            timestamp: new Date().toISOString(),
          }),
          { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }
        );
      }

      if (url.pathname === "/studio" && request.method === "GET") {
        const html = await loadStudioHtml();
        return new Response(html, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      // Localhost-only bootstrap endpoint (protected by Host/Origin guards above)
      if (url.pathname === "/api/bootstrap" && request.method === "GET") {
        try {
          const devices = await service.listDevices().catch(() => []);
          const payload = {
            devices: devices.map((d) => ({ ...d, cachedState: service.getCachedState(d.deviceId)?.state ?? null })),
            rooms: db.getAllRooms().map((r) => ({
              id: r.id,
              name: r.name,
              description: r.description,
              icon: r.icon,
              deviceIds: JSON.parse(r.device_ids || "[]"),
            })),
            customScenes: db.getAllScenes(),
            automations: db.getAllAutomations(),
            activity: db.getActivityLog({ limit: 40 }),
            metrics: service.getMetrics(),
            config: {
              dryRun: service.getConfig().dryRun,
              lanEnabled: service.getConfig().lanEnabled,
              apiConfigured: service.getConfig().apiConfigured,
              allowlistCount: service.getConfig().allowlist.size,
            },
            standaloneUrl: getStandaloneUrl() ?? null,
          };
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (err) {
          return new Response(JSON.stringify({ error: (err as Error).message }), {
            status: 500,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        }
      }

      // Localhost-only tool bridge for standalone Govee Studio pop-out mode (ARCH-001)
      // Protected by the same Host/Origin guards above and dispatches through handler.fetch
      // so every Zod v4 schema, allowlist check, and rate limit is reused verbatim.
      if (url.pathname === "/api/tool" && request.method === "POST") {
        try {
          const contentType = request.headers.get("content-type") || "";
          if (!contentType.includes("application/json")) {
            return new Response(JSON.stringify({ error: "Expected application/json" }), {
              status: 415,
              headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
            });
          }
          const rawBody = await request.text();
          if (rawBody.length > 64_000) {
            return new Response(JSON.stringify({ error: "Payload too large" }), {
              status: 413,
              headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
            });
          }
          const body = JSON.parse(rawBody) as { name?: unknown; arguments?: Record<string, unknown> };
          const toolName = typeof body.name === "string" ? body.name.trim() : "";
          if (!/^(govee|app)_[a-z0-9_]+$/.test(toolName)) {
            return new Response(JSON.stringify({ error: "Invalid tool name" }), {
              status: 400,
              headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
            });
          }

          const rpcReq = new Request(new URL("/mcp", url.origin), {
            method: "POST",
            headers: {
              Host: request.headers.get("host") || url.host,
              ...(request.headers.get("origin") ? { Origin: request.headers.get("origin")! } : {}),
              "Content-Type": "application/json",
              Accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: Date.now(),
              method: "tools/call",
              params: {
                name: toolName,
                arguments: body.arguments ?? {},
              },
            }),
          });

          const rpcRes = await handler.fetch(rpcReq);
          const rpcText = await rpcRes.text();
          let rpcJson: any = null;
          try {
            rpcJson = JSON.parse(rpcText);
          } catch {
            // Handle SSE framed response (`data: {...}`)
            const dataLine = rpcText
              .split(/\r?\n/)
              .find((l) => l.startsWith("data: "));
            if (dataLine) rpcJson = JSON.parse(dataLine.slice(6));
          }

          if (rpcJson?.error) {
            return new Response(JSON.stringify({ isError: true, error: rpcJson.error.message || "Tool error" }), {
              status: 400,
              headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
            });
          }

          return new Response(JSON.stringify(rpcJson?.result ?? { isError: false }), {
            status: 200,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
          });
        } catch (err) {
          return new Response(JSON.stringify({ isError: true, error: (err as Error).message }), {
            status: 400,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        }
      }

      return handler.fetch(request);
    },
  };

  return { app, handler };
}

/**
 * Starts a local loopback-only (127.0.0.1) HTTP server exposing the standalone
 * Govee Studio HTML page (for fullscreen browser pop-out fallback), `/api/bootstrap`, and `/mcp`.
 */
export async function startStandaloneStudioServer(
  service: GoveeService,
  automationRunner: AutomationRunner,
  preferredPort = Number(process.env.GOVEE_STUDIO_PORT || 0)
): Promise<{ port: number; studioUrl: string; close: () => Promise<void> }> {
  const skillsCatalog = await loadDefaultSkillsCatalog();
  let resolvedUrl = "";

  const { app, handler } = createGoveeHttpApp({
    service,
    automationRunner,
    skillsCatalog,
    standaloneUrl: () => resolvedUrl,
  });

  const nodeHandler = toNodeHandler({ fetch: (req: Request) => app.fetch(req) } as any);
  const server = http.createServer((req, res) => {
    nodeHandler(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    // Security: always bind loopback only unless remote exposure is explicitly built with auth
    server.listen(preferredPort, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : preferredPort;
  resolvedUrl = `http://127.0.0.1:${port}/studio`;

  return {
    port,
    studioUrl: resolvedUrl,
    close: async () => {
      await handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// Run standalone HTTP mode when executed directly (`node dist/http.js`)
const isDirectRun = process.argv[1] && process.argv[1].endsWith("http.js");
if (isDirectRun) {
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection in HTTP server");
  });
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception in HTTP server");
    process.exit(1);
  });

  const service = new GoveeService();
  const automationRunner = new AutomationRunner(service);
  const port = Number(process.env.GOVEE_HTTP_PORT || 3477);
  automationRunner.start();

  startStandaloneStudioServer(service, automationRunner, port)
    .then((handle) => {
      logger.info(
        { studioUrl: handle.studioUrl, mcpUrl: `http://127.0.0.1:${port}/mcp` },
        "Govee MCP v2 HTTP server listening (127.0.0.1 only)"
      );

      let shuttingDown = false;
      const shutDown = async (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info({ signal }, "Shutting down Govee HTTP server");
        automationRunner.stop();
        try {
          await handle.close();
          db.closeDatabase();
        } catch (err) {
          logger.error({ err }, "Error during HTTP shutdown");
          process.exitCode = 1;
        }
      };

      process.once("SIGINT", () => void shutDown("SIGINT"));
      process.once("SIGTERM", () => void shutDown("SIGTERM"));
    })
    .catch((err) => {
      logger.error({ err }, "Failed to start HTTP server");
      process.exit(1);
    });
}
