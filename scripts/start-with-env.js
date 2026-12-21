#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables from .env file.
// IMPORTANT: All diagnostic output MUST go to stderr so MCP stdio JSON-RPC on stdout stays clean.
try {
  const envPath = join(__dirname, "..", ".env");
  const envContent = readFileSync(envPath, "utf-8");

  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    if (!rawVal) continue;
    const value = rawVal.replace(/^["']|["']$/g, "");
    if (process.env[key] === undefined) {
      process.env[key] = value;
      console.error(`[govee-mcp] Loaded env var: ${key}`);
    }
  }

  console.error("[govee-mcp] Loaded environment variables from .env");
} catch {
  console.error("[govee-mcp] No .env file loaded; using existing environment variables");
}

const entry = join(__dirname, "..", "dist", "server.js");
const server = spawn(process.execPath, [entry], {
  stdio: "inherit",
  env: process.env,
});

server.on("error", (error) => {
  console.error("[govee-mcp] Failed to start server:", error);
  process.exit(1);
});

server.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
