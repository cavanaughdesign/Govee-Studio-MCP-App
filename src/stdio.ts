import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { GoveeService } from "./domain/govee-service.js";
import { AutomationRunner } from "./domain/automation-runner.js";
import { createServer, loadDefaultSkillsCatalog } from "./factory.js";
import { startStandaloneStudioServer } from "./http.js";
import { logger } from "./util/logger.js";
import * as db from "./db/index.js";

export async function startStdioServer(): Promise<void> {
  process.on("unhandledRejection", (reason) => {
    logger.error({ err: reason }, "Unhandled promise rejection in stdio server");
  });
  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception in stdio server");
    process.exit(1);
  });

  const service = new GoveeService();
  const automationRunner = new AutomationRunner(service);
  const skillsCatalog = await loadDefaultSkillsCatalog();

  // Start optional loopback standalone UI server for fullscreen pop-out fallback
  let standaloneServer: Awaited<ReturnType<typeof startStandaloneStudioServer>> | null = null;
  if (process.env.GOVEE_DISABLE_POPOUT !== "true") {
    try {
      standaloneServer = await startStandaloneStudioServer(service, automationRunner);
    } catch (error) {
      logger.warn({ error: (error as Error)?.message }, "Standalone pop-out server unavailable");
    }
  }

  automationRunner.start();

  // Default legacy compatibility mode allows both 2026-07-28 and 2025-11-25 clients
  const handle = serveStdio(
    () =>
      createServer({
        service,
        automationRunner,
        skillsCatalog,
        standaloneUrl: standaloneServer?.studioUrl,
      })
  );

  logger.info(
    {
      dryRun: service.getConfig().dryRun,
      lanEnabled: service.getConfig().lanEnabled,
      studioUrl: standaloneServer?.studioUrl ?? null,
    },
    "govee-mcp-server v2 running on stdio"
  );

  let shuttingDown = false;
  const shutDown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Shutting down govee-mcp-server");
    automationRunner.stop();
    try {
      await handle.close();
      await standaloneServer?.close();
      db.closeDatabase();
    } catch (error) {
      logger.error({ error }, "Error during shutdown");
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => void shutDown("SIGINT"));
  process.once("SIGTERM", () => void shutDown("SIGTERM"));
}
