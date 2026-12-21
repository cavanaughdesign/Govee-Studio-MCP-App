import pino from "pino";

const LOG_LEVEL = process.env.LOG_LEVEL || "info";
const NODE_ENV = process.env.NODE_ENV || "development";

const redactionPaths = [
  "apiKey",
  "goveeApiKey",
  "GOVEE_API_KEY",
  "headers['Govee-API-Key']",
  "headers.authorization",
  "authorization",
  "token",
  "secret",
];

// Always write structured logs to stderr (fd 2).
// In MCP stdio servers, stdout is strictly reserved for JSON-RPC messages.
const destination = pino.destination({ fd: 2, sync: false });

const baseOptions: pino.LoggerOptions = {
  level: LOG_LEVEL,
  redact: {
    paths: redactionPaths,
    censor: "[REDACTED]",
  },
};

export const logger =
  NODE_ENV === "development" && process.env.PINO_PRETTY === "true"
    ? pino(
        {
          ...baseOptions,
          transport: {
            target: "pino-pretty",
            options: {
              destination: 2,
              colorize: true,
              translateTime: "SYS:standard",
              ignore: "pid,hostname",
            },
          },
        },
        destination
      )
    : pino(baseOptions, destination);

export function createChildLogger(bindings: Record<string, unknown>) {
  return logger.child(bindings);
}
