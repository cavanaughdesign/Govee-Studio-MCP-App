import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import * as z from "zod/v4";
import { logger } from "../util/logger.js";
import * as db from "../db/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const STUDIO_URI = "ui://govee/studio.html";

export const RgbSchema = z.object({
  r: z.number().int().min(0).max(255).describe("Red channel (0-255)"),
  g: z.number().int().min(0).max(255).describe("Green channel (0-255)"),
  b: z.number().int().min(0).max(255).describe("Blue channel (0-255)"),
});

export const DeviceRefFields = {
  deviceId: z.string().min(1).max(120).describe("Govee device ID (MAC-like identifier)"),
  model: z.string().min(1).max(40).describe("Govee SKU/model number (e.g., H6076, H6601, H7055)"),
};

export const CommandSchema = z.union([
  z.object({ name: z.literal("turn"), value: z.enum(["on", "off"]) }),
  z.object({ name: z.literal("brightness"), value: z.number().min(0).max(100) }),
  z.object({ name: z.literal("color"), value: RgbSchema }),
  z.object({ name: z.literal("colorTem"), value: z.number().min(1000).max(10000) }),
  z.object({
    name: z.literal("scene"),
    value: z.union([z.string().min(1).max(120), z.number().int()]),
    instance: z.enum(["lightScene", "diyScene", "snapshot"]).optional(),
  }),
  z.object({
    name: z.literal("segmentColor"),
    value: z.object({
      segments: z.array(z.number().int().min(0).max(63)).min(1).max(64),
      color: RgbSchema,
    }),
  }),
  z.object({
    name: z.literal("segmentBrightness"),
    value: z.object({
      segments: z.array(z.number().int().min(0).max(63)).min(1).max(64),
      brightness: z.number().min(0).max(100),
    }),
  }),
  z.object({
    name: z.literal("musicMode"),
    value: z.object({
      musicMode: z.number().int().min(0).max(20),
      sensitivity: z.number().int().min(0).max(100),
      autoColor: z.union([z.literal(0), z.literal(1)]).optional(),
      rgb: RgbSchema.optional(),
    }),
  }),
  z.object({
    name: z.literal("capability"),
    value: z.object({
      type: z.string().min(1).max(120),
      instance: z.string().min(1).max(120),
      value: z.unknown(),
    }),
  }),
]);

export const ConfirmSchema = z.object({
  confirm: z.boolean().describe("Set true to confirm executing this action"),
});

export function getSignal(ctx: any): AbortSignal | undefined {
  return ctx?.mcpReq?.signal ?? ctx?.signal;
}

export function hasFormElicitation(ctx: any): boolean {
  const caps =
    ctx?.mcpReq?.clientCapabilities ??
    ctx?.requestInfo?.clientCapabilities ??
    ctx?._meta?.["io.modelcontextprotocol/clientCapabilities"];
  if (!caps || typeof caps !== "object") return false;
  return "elicitation" in caps && caps.elicitation !== undefined;
}

export async function loadStudioHtml(): Promise<string> {
  const overridePath = process.env.GOVEE_STUDIO_HTML;
  const candidates = [
    ...(overridePath ? [overridePath] : []),
    join(__dirname, "../ui/studio.html"),
    join(__dirname, "../../dist/ui/studio.html"),
    join(__dirname, "../../ui-studio/dist/index.html"),
  ];

  for (const candidate of candidates) {
    try {
      const html = await readFile(candidate, "utf-8");
      if (html.trim().length > 0) return html;
    } catch {
      // try next candidate
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Govee Studio</title></head>
<body style="font-family:system-ui,sans-serif;padding:24px;background:#111827;color:#f3f4f6;">
  <h1>Govee Studio UI bundle not found</h1>
  <p>Run <code>npm run build:ui</code> to build <code>dist/ui/studio.html</code>.</p>
</body>
</html>`;
}

export async function loadDefaultSkillsCatalog(): Promise<Awaited<ReturnType<typeof loadSkills>> | null> {
  try {
    const skillsDir = join(__dirname, "../../skills");
    return await loadSkills(skillsDir, { strict: true });
  } catch (error) {
    logger.warn({ error: (error as Error)?.message }, "Skills catalog could not be loaded");
    return null;
  }
}

export function safeErrorText(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.replace(/govee-api-key[:=]\s*\S+/gi, "[REDACTED]");
}

export function parseRoomDeviceIds(room: db.RoomRecord): string[] {
  try {
    const parsed = JSON.parse(room.device_ids || "[]");
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function serializeRoom(room: db.RoomRecord) {
  return {
    id: room.id,
    name: room.name,
    description: room.description,
    icon: room.icon,
    deviceIds: parseRoomDeviceIds(room),
    updatedAt: room.updated_at,
  };
}

export function serializeAutomation(a: db.AutomationRecord) {
  let trigger: Record<string, unknown> = {};
  let actions: unknown[] = [];
  try {
    trigger = JSON.parse(a.trigger_config || "{}");
  } catch {
    // ignore malformed stored JSON
  }
  try {
    actions = JSON.parse(a.actions || "[]");
  } catch {
    // ignore malformed stored JSON
  }
  return {
    id: a.id,
    name: a.name,
    description: a.description,
    triggerType: a.trigger_type,
    trigger,
    actions,
    enabled: Boolean(a.enabled),
    lastRun: a.last_run,
    updatedAt: a.updated_at,
  };
}

export function serializeScene(s: db.SceneRecord) {
  let settings: Record<string, unknown> = {};
  try {
    settings = JSON.parse(s.settings || "{}");
  } catch {
    // ignore malformed stored JSON
  }
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    roomId: s.room_id,
    icon: s.icon,
    settings,
    updatedAt: s.updated_at,
  };
}
