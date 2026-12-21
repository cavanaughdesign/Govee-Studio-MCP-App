import { McpServer, ResourceTemplate, completable } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { GoveeService } from "../domain/govee-service.js";
import * as db from "../db/index.js";
import { serializeAutomation, serializeRoom } from "./schemas.js";

/**
 * Registers all read-only resources (with redacted `govee://config`)
 * and completable Zod v4 prompts on the given MCP v2 server instance.
 */
export function registerResourcesAndPrompts(server: McpServer, service: GoveeService): void {
  server.registerResource(
    "devices",
    "govee://devices",
    { title: "Govee Devices", description: "Allowed Govee devices with full capability metadata", mimeType: "application/json" },
    async (uri) => {
      const devices = await service.listDevices();
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(devices, null, 2) }] };
    }
  );

  server.registerResource(
    "device-detail",
    new ResourceTemplate("govee://devices/{deviceId}", {
      list: undefined,
      complete: {
        deviceId: (value) =>
          db
            .getAllDevices()
            .map((d) => d.device_id)
            .filter((id) => id.toLowerCase().startsWith((value || "").toLowerCase()))
            .slice(0, 20),
      },
    }),
    { title: "Govee Device Detail", description: "Cached device metadata and latest state snapshot", mimeType: "application/json" },
    async (uri, { deviceId }) => {
      const id = String(deviceId);
      const cached = service.getCachedDevice(id) ?? db.getDevice(id) ?? null;
      const latestState = service.getCachedState(id) ?? db.getLatestSnapshot(id) ?? null;
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify({ deviceId: id, device: cached, latestState }, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    "rooms",
    "govee://rooms",
    { title: "Rooms", description: "Saved SQLite lighting rooms and device assignments", mimeType: "application/json" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(db.getAllRooms().map(serializeRoom), null, 2) }],
    })
  );

  server.registerResource(
    "automations",
    "govee://automations",
    { title: "Automations", description: "Saved scheduled lighting automations", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(db.getAllAutomations().map(serializeAutomation), null, 2) },
      ],
    })
  );

  server.registerResource(
    "metrics",
    "govee://metrics",
    { title: "Server Metrics", description: "Process, rate-limiter, and LAN/Cloud diagnostics", mimeType: "application/json" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(service.getMetrics(), null, 2) }],
    })
  );

  server.registerResource(
    "config",
    "govee://config",
    { title: "Redacted Configuration", description: "Non-secret runtime configuration flags (never exposes API keys)", mimeType: "application/json" },
    async (uri) => {
      const cfg = service.getConfig();
      const safe = {
        apiConfigured: cfg.apiConfigured,
        apiBase: cfg.apiBase,
        allowlistCount: cfg.allowlist.size,
        rateRps: cfg.rateRps,
        batchWindowMs: cfg.batchWindowMs,
        dryRun: cfg.dryRun,
        lanEnabled: cfg.lanEnabled,
        protocolVersion: "2026-07-28",
        sdkVersion: "v2",
      };
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(safe, null, 2) }] };
    }
  );

  server.registerResource(
    "health",
    "govee://health",
    { title: "Health Check", description: "Server and Govee API connectivity health", mimeType: "application/json" },
    async (uri) => {
      const cfg = service.getConfig();
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(
              {
                status: "ok",
                apiConfigured: cfg.apiConfigured,
                dryRun: cfg.dryRun,
                lanEnabled: cfg.lanEnabled,
                timestamp: new Date().toISOString(),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  server.registerResource(
    "help",
    "govee://help",
    { title: "Help", description: "Usage guide for Govee MCP v2 tools and Studio UI", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: `# Govee MCP v2 Server

- **Studio UI**: Call \`govee_open_studio\` (or open **Govee Studio** from the Antigravity side pane / sidebar).
- **Discovery**: \`govee_list_devices\`, \`govee_get_state\`, \`govee_list_scenes\`.
- **Control**: \`govee_set_power\`, \`govee_set_brightness\`, \`govee_set_color\`, \`govee_set_color_temp\`, \`govee_set_scene\`, \`govee_set_segments\`, \`govee_set_music_mode\`, \`govee_set_capability\`, \`govee_batch\`.
- **Organization**: \`govee_rooms\`, \`govee_snapshots\`, \`govee_automations\`.
- **Resources**: \`govee://devices\`, \`govee://rooms\`, \`govee://automations\`, \`govee://metrics\`, \`govee://config\`, \`govee://health\`.
`,
        },
      ],
    })
  );

  // ---- COMPLETABLE PROMPTS (Zod v4) ----
  const moodSchema = completable(z.string().min(1).max(60), (val) =>
    ["relax", "focus", "party", "romance", "energize", "movie", "meditation", "sleep"].filter((m) =>
      m.startsWith((val || "").toLowerCase())
    )
  );

  const deviceIdPromptSchema = completable(z.string().max(120).optional(), (val) =>
    db
      .getAllDevices()
      .map((d) => d.device_id)
      .filter((id) => id.toLowerCase().startsWith((val || "").toLowerCase()))
      .slice(0, 20)
  );

  server.registerPrompt(
    "govee_setup_morning",
    { title: "Morning Wake-up", description: "Design a natural sunrise lighting routine", argsSchema: z.object({}) },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Create a natural morning lighting routine: start at 2000K/10%, transition to 4500K/75% over 30 minutes using govee_automations and govee_list_devices.",
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_setup_evening",
    { title: "Evening Wind-down", description: "Create a warm, relaxing evening atmosphere", argsSchema: z.object({}) },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Set up a relaxing evening lighting atmosphere at 2200K–2700K and 25–35% brightness. Check available Sunset/Relax scenes first.",
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_create_scene",
    {
      title: "Create Custom Scene",
      description: "Design a multi-device lighting scene for a specific mood",
      argsSchema: z.object({
        scene_name: z.string().min(1).max(80).describe("Name for the new scene"),
        mood: moodSchema.describe("Desired mood or atmosphere"),
      }),
    },
    ({ scene_name, mood }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Design a custom Govee lighting scene named "${scene_name}" with a "${mood}" mood. Inspect my devices via govee_list_devices, recommend Kelvin/RGB/RGBIC segments/brightness, and apply or save it.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_troubleshoot",
    {
      title: "Troubleshoot Device",
      description: "Diagnose connectivity, allowlist, or capability issues on a device",
      argsSchema: z.object({ device_id: deviceIdPromptSchema }),
    },
    ({ device_id }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Help troubleshoot my Govee device${device_id ? ` (${device_id})` : ""}. Check govee://config, govee_list_devices, and govee_get_state, then verify power and capabilities step by step.`,
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_energy_saving",
    { title: "Energy Saving", description: "Configure efficient brightness levels and off schedules", argsSchema: z.object({}) },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Review my devices and suggest energy-saving brightness levels and off-schedule automations using govee_automations.",
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_party_mode",
    { title: "Party Mode", description: "Configure vibrant synchronized RGBIC and music mode lighting", argsSchema: z.object({}) },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Create a vibrant party lighting setup using high-saturation RGBIC segments, musicMode, and synchronized govee_batch commands.",
          },
        },
      ],
    })
  );

  server.registerPrompt(
    "govee_work_focus",
    { title: "Work Focus", description: "Configure crisp daylight lighting for productivity", argsSchema: z.object({}) },
    () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Configure my workspace lights for deep focus: 5000K–6000K cool white at 75–90% brightness with even distribution.",
          },
        },
      ],
    })
  );
}
