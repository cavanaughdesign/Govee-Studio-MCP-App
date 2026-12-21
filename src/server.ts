import { startStdioServer } from "./stdio.js";
import { logger } from "./util/logger.js";

startStdioServer().catch((err) => {
  logger.error({ err }, "Server failed to start");
  process.exit(1);
});
