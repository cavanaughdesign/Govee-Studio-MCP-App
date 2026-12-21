import { McpServer, acceptedContent, inputRequired, inputResponse } from "@modelcontextprotocol/server";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { RESOURCE_MIME_TYPE, registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import * as z from "zod/v4";
import { GoveeService } from "./domain/govee-service.js";
import { AutomationRunner } from "./domain/automation-runner.js";
import { ControlCmd, hexToRgb } from "./util/types.js";
import * as db from "./db/index.js";
import {
  CommandSchema,
  ConfirmSchema,
  DeviceRefFields,
  RgbSchema,
  STUDIO_URI,
  getSignal,
  hasFormElicitation,
  loadDefaultSkillsCatalog,
  loadStudioHtml,
  parseRoomDeviceIds,
  safeErrorText,
  serializeAutomation,
  serializeRoom,
  serializeScene,
} from "./mcp/schemas.js";
import { registerResourcesAndPrompts } from "./mcp/resources-and-prompts.js";

export { STUDIO_URI, loadDefaultSkillsCatalog, loadStudioHtml };

export interface ServerDependencies {
  service: GoveeService;
  automationRunner: AutomationRunner;
  skillsCatalog?: Awaited<ReturnType<typeof loadSkills>> | null;
  standaloneUrl?: string;
}

export function createServer(deps: ServerDependencies): McpServer {
  const { service, automationRunner, skillsCatalog, standaloneUrl } = deps;

  const server = new McpServer({
    name: "govee-mcp-server",
    version: "2.0.0",
  });

  if (skillsCatalog) {
    skillsCatalog.attach(server);
  }

  // ---- UI RESOURCE ----
  registerAppResource(
    server,
    "Govee Studio",
    STUDIO_URI,
    {
      title: "Govee Studio",
      description:
        "Unified interactive smart lighting dashboard, RGBIC segment painter, scene/music lab, room sync, automations, and live telemetry",
      mimeType: RESOURCE_MIME_TYPE,
      _meta: { ui: { prefersBorder: false } },
    },
    async () => {
      const html = await loadStudioHtml();
      return {
        contents: [
          {
            uri: STUDIO_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: html,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      };
    }
  );

  // ---- UI LAUNCHERS ----
  const StudioLaunchInput = z.object({
    tab: z.enum(["devices", "scenes", "rooms", "automations", "monitor"]).optional().describe("Initial Studio tab"),
    deviceId: z.string().optional().describe("Optional device ID to focus"),
    roomId: z.number().int().optional().describe("Optional room ID to focus"),
  });

  const StudioLaunchOutput = z.object({
    tab: z.string(),
    deviceId: z.string().nullable(),
    roomId: z.number().int().nullable(),
    dryRun: z.boolean(),
    standaloneUrl: z.string().nullable(),
  });

  const openStudioHandler =
    (defaultTab: "devices" | "scenes" | "rooms" | "automations" | "monitor") =>
    async (args?: { tab?: string; deviceId?: string; roomId?: number }) => {
      const tab = args?.tab || defaultTab;
      const payload = {
        tab,
        deviceId: args?.deviceId ?? null,
        roomId: args?.roomId ?? null,
        dryRun: service.getConfig().dryRun,
        standaloneUrl: standaloneUrl ?? null,
      };
      return {
        content: [
          {
            type: "text" as const,
            text: `Opened Govee Studio (${tab} view)${payload.deviceId ? ` focused on ${payload.deviceId}` : ""}.`,
          },
        ],
        structuredContent: payload,
      };
    };

  registerAppTool(
    server,
    "govee_open_studio",
    {
      title: "Govee Studio",
      description:
        "Open the unified interactive Govee Studio UI to control lights, paint RGBIC segments, apply scenes/music modes, manage rooms, edit automations, and monitor telemetry.",
      inputSchema: StudioLaunchInput,
      outputSchema: StudioLaunchOutput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      _meta: {
        ui: { resourceUri: STUDIO_URI },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "Govee Studio" },
            { type: "global", title: "Govee Studio" },
          ],
        },
      },
    },
    openStudioHandler("devices")
  );

  const legacyUiAliases: Array<{
    name: string;
    title: string;
    description: string;
    tab: "devices" | "scenes" | "rooms" | "automations" | "monitor";
  }> = [
    { name: "govee_control_devices", title: "Control Govee Devices", description: "Open Govee Studio on Devices & RGBIC.", tab: "devices" },
    { name: "govee_apply_scenes", title: "Apply Lighting Scenes", description: "Open Govee Studio on Scenes & Music.", tab: "scenes" },
    { name: "govee_manage_groups", title: "Manage Device Groups", description: "Open Govee Studio on Rooms & Sync.", tab: "rooms" },
    { name: "govee_build_automations", title: "Build Automations", description: "Open Govee Studio on Automations.", tab: "automations" },
    { name: "govee_monitor_devices", title: "Monitor Devices", description: "Open Govee Studio on Telemetry.", tab: "monitor" },
  ];

  for (const alias of legacyUiAliases) {
    registerAppTool(
      server,
      alias.name,
      {
        title: alias.title,
        description: alias.description,
        inputSchema: StudioLaunchInput,
        outputSchema: StudioLaunchOutput,
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        _meta: { ui: { resourceUri: STUDIO_URI } },
      },
      openStudioHandler(alias.tab)
    );
  }

  // ---- MODEL TOOLS: Discovery & Control ----
  server.registerTool(
    "govee_list_devices",
    {
      title: "List Govee Devices",
      description: "List allowed Govee devices with device types, full OpenAPI v1 capability schemas, and LAN availability.",
      inputSchema: z.object({
        roomId: z.number().int().optional(),
        deviceType: z.string().optional(),
        capability: z.string().optional(),
      }),
      outputSchema: z.object({
        count: z.number().int(),
        dryRun: z.boolean(),
        devices: z.array(z.record(z.string(), z.unknown())),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ roomId, deviceType, capability }, extra) => {
      try {
        const devices = await service.listDevices({ roomId, deviceType, capability, signal: getSignal(extra) });
        const output = { count: devices.length, dryRun: service.getConfig().dryRun, devices: devices.map((d) => ({ ...d })) };
        const summary =
          devices.length === 0
            ? "No allowed Govee devices matched."
            : `Found ${devices.length} device(s):\n` +
              devices.map((d) => `- ${d.name || d.deviceId} (${d.model}, id: ${d.deviceId}${d.lanAvailable ? ", LAN" : ""})`).join("\n");
        return { content: [{ type: "text", text: summary }], structuredContent: output };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to list devices: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_get_state",
    {
      title: "Get Device State",
      description: "Query live state (power, brightness, RGB, Kelvin, toggles, online status, transport) for a Govee device.",
      inputSchema: z.object(DeviceRefFields),
      outputSchema: z.object({ deviceId: z.string(), model: z.string(), state: z.record(z.string(), z.unknown()) }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model }, extra) => {
      try {
        const state = await service.getState({ deviceId, model }, getSignal(extra));
        return {
          content: [{ type: "text", text: `${deviceId}: power=${state.power ?? "unknown"}, brightness=${state.brightness ?? "n/a"}, transport=${state.transport ?? "unknown"}` }],
          structuredContent: { deviceId, model, state: { ...state } },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to get state: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_power",
    {
      title: "Set Device Power",
      description: "Turn a Govee device on or off.",
      inputSchema: z.object({ ...DeviceRefFields, on: z.boolean() }),
      outputSchema: z.object({ deviceId: z.string(), power: z.enum(["on", "off"]), dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, on }, extra) => {
      try {
        const power = on ? "on" : "off";
        await service.control({ deviceId, model }, { name: "turn", value: power }, getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Power ${power} sent to ${deviceId}.` }],
          structuredContent: { deviceId, power, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set power: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_brightness",
    {
      title: "Set Brightness",
      description: "Set brightness percentage (0-100) for a Govee device.",
      inputSchema: z.object({ ...DeviceRefFields, percent: z.number().min(0).max(100) }),
      outputSchema: z.object({ deviceId: z.string(), brightness: z.number(), dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, percent }, extra) => {
      try {
        const brightness = Math.round(percent);
        await service.control({ deviceId, model }, { name: "brightness", value: brightness }, getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Brightness set to ${brightness}% on ${deviceId}.` }],
          structuredContent: { deviceId, brightness, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set brightness: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_color",
    {
      title: "Set RGB Color",
      description: "Set color using RGB channels (r, g, b) or a CSS hex string (e.g., #ff6b1a).",
      inputSchema: z.object({
        ...DeviceRefFields,
        r: z.number().int().min(0).max(255).optional(),
        g: z.number().int().min(0).max(255).optional(),
        b: z.number().int().min(0).max(255).optional(),
        hex: z.string().regex(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/).optional(),
      }),
      outputSchema: z.object({ deviceId: z.string(), color: RgbSchema, dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, r, g, b, hex }, extra) => {
      try {
        const color = hex ? hexToRgb(hex) : r !== undefined && g !== undefined && b !== undefined ? { r, g, b } : null;
        if (!color) return { content: [{ type: "text", text: "Provide hex or all of r, g, b (0-255)." }], isError: true };
        await service.control({ deviceId, model }, { name: "color", value: color }, getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Color set to rgb(${color.r}, ${color.g}, ${color.b}) on ${deviceId}.` }],
          structuredContent: { deviceId, color, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set color: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_color_temp",
    {
      title: "Set Color Temperature",
      description: "Set white color temperature in Kelvin (typically 2000K-9000K).",
      inputSchema: z.object({ ...DeviceRefFields, kelvin: z.number().min(1000).max(10000) }),
      outputSchema: z.object({ deviceId: z.string(), kelvin: z.number(), dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, kelvin }, extra) => {
      try {
        const k = Math.round(kelvin);
        await service.control({ deviceId, model }, { name: "colorTem", value: k }, getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Color temp set to ${k}K on ${deviceId}.` }],
          structuredContent: { deviceId, kelvin: k, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set color temp: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_list_scenes",
    {
      title: "List Device Scenes",
      description: "List available dynamic scenes (lightScene, diyScene, snapshot) with their Govee option IDs/values.",
      inputSchema: z.object(DeviceRefFields),
      outputSchema: z.object({
        deviceId: z.string(),
        count: z.number().int(),
        scenes: z.array(z.object({ name: z.string(), value: z.unknown(), instance: z.enum(["lightScene", "diyScene", "snapshot"]) })),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model }, extra) => {
      try {
        const options = await service.listScenes({ deviceId, model }, getSignal(extra));
        const simplified = options.map((o) => ({ name: o.name, value: o.value, instance: o.instance }));
        return {
          content: [
            {
              type: "text",
              text:
                simplified.length === 0
                  ? `No scenes returned for ${deviceId}.`
                  : `${simplified.length} scene(s) for ${deviceId}: ${simplified.slice(0, 20).map((s) => `${s.name} (${s.instance})`).join(", ")}${simplified.length > 20 ? "…" : ""}`,
            },
          ],
          structuredContent: { deviceId, count: simplified.length, scenes: simplified },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to list scenes: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_scene",
    {
      title: "Apply Dynamic Scene",
      description: "Apply a Govee lightScene, diyScene, or snapshot by name or numeric option ID.",
      inputSchema: z.object({
        ...DeviceRefFields,
        scene: z.union([z.string().min(1).max(120), z.number().int()]),
        instance: z.enum(["lightScene", "diyScene", "snapshot"]).optional(),
      }),
      outputSchema: z.object({
        deviceId: z.string(),
        sceneName: z.string(),
        resolvedValue: z.unknown(),
        instance: z.string(),
        dryRun: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, scene, instance }, extra) => {
      try {
        const res = await service.resolveAndSetScene({ deviceId, model }, scene, instance ?? "lightScene", getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Applied ${res.instance} '${res.resolvedName}' on ${deviceId}.` }],
          structuredContent: { deviceId, sceneName: res.resolvedName, resolvedValue: res.resolvedValue, instance: res.instance, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set scene: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_segments",
    {
      title: "Set RGBIC Segments",
      description: "Paint specific RGBIC light segments (0-based indices) with an RGB color or brightness level.",
      inputSchema: z.object({
        ...DeviceRefFields,
        segments: z.array(z.number().int().min(0).max(63)).min(1).max(64),
        color: RgbSchema.optional(),
        brightness: z.number().min(0).max(100).optional(),
      }),
      outputSchema: z.object({
        deviceId: z.string(),
        segments: z.array(z.number().int()),
        updatedColor: z.boolean(),
        updatedBrightness: z.boolean(),
        dryRun: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, segments, color, brightness }, extra) => {
      try {
        if (!color && brightness === undefined) {
          return { content: [{ type: "text", text: "Provide color and/or brightness for selected segments." }], isError: true };
        }
        if (color) {
          await service.control({ deviceId, model }, { name: "segmentColor", value: { segments, color } }, getSignal(extra));
        }
        if (brightness !== undefined) {
          await service.control({ deviceId, model }, { name: "segmentBrightness", value: { segments, brightness } }, getSignal(extra));
        }
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Updated ${segments.length} segment(s) on ${deviceId}.` }],
          structuredContent: { deviceId, segments, updatedColor: Boolean(color), updatedBrightness: brightness !== undefined, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set segments: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_music_mode",
    {
      title: "Set Music Mode",
      description: "Configure Govee reactive music mode (Energic=5, Rhythm=3, Spectrum=6, Rolling=4, sensitivity 0-100).",
      inputSchema: z.object({
        ...DeviceRefFields,
        musicMode: z.number().int().min(0).max(20),
        sensitivity: z.number().int().min(0).max(100),
        autoColor: z.boolean().optional(),
        color: RgbSchema.optional(),
      }),
      outputSchema: z.object({ deviceId: z.string(), musicMode: z.number().int(), sensitivity: z.number().int(), dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, musicMode, sensitivity, autoColor, color }, extra) => {
      try {
        await service.control(
          { deviceId, model },
          { name: "musicMode", value: { musicMode, sensitivity, autoColor: autoColor === undefined ? undefined : autoColor ? 1 : 0, rgb: color } },
          getSignal(extra)
        );
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Music mode ${musicMode} (${sensitivity}%) applied to ${deviceId}.` }],
          structuredContent: { deviceId, musicMode, sensitivity, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set music mode: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_set_capability",
    {
      title: "Set Generic Capability",
      description: "Send any Govee OpenAPI v1 capability command (gradientToggle, nightlightToggle, oscillationToggle, workMode, targetTemperature).",
      inputSchema: z.object({
        ...DeviceRefFields,
        type: z.string().min(1).max(120),
        instance: z.string().min(1).max(120),
        value: z.unknown(),
      }),
      outputSchema: z.object({ deviceId: z.string(), type: z.string(), instance: z.string(), dryRun: z.boolean() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ deviceId, model, type, instance, value }, extra) => {
      try {
        await service.control({ deviceId, model }, { name: "capability", value: { type, instance, value } }, getSignal(extra));
        const dryRun = service.getConfig().dryRun;
        return {
          content: [{ type: "text", text: `${dryRun ? "[DRY-RUN] " : ""}Capability ${instance} updated on ${deviceId}.` }],
          structuredContent: { deviceId, type, instance, dryRun },
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Failed to set capability: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_batch",
    {
      title: "Execute Batch Commands",
      description: "Apply multiple commands across devices with coalescing and per-device partial failure reporting.",
      inputSchema: z.object({ items: z.array(z.object({ ...DeviceRefFields, cmd: CommandSchema })).min(1).max(100) }),
      outputSchema: z.object({
        applied: z.number().int(),
        failed: z.number().int(),
        deviceCount: z.number().int(),
        skipped: z.number().int(),
        errors: z.array(z.string()),
        dryRun: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ items }, extra) => {
      try {
        const res = await service.batch(
          items.map((it) => ({ deviceId: it.deviceId, model: it.model, cmd: it.cmd as ControlCmd })),
          getSignal(extra)
        );
        const dryRun = service.getConfig().dryRun;
        const summary =
          `${dryRun ? "[DRY-RUN] " : ""}Applied ${res.applied} command(s) across ${res.deviceCount} device(s)` +
          (res.failed ? `, ${res.failed} failed` : "") +
          (res.skipped ? ` (${res.skipped} skipped by allowlist)` : "") +
          ".";
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { ...res, dryRun },
          ...(res.applied === 0 && res.failed > 0 ? { isError: true } : {}),
        };
      } catch (error) {
        return { content: [{ type: "text", text: `Batch failed: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  // ---- ORGANIZATION TOOLS (Rooms, Snapshots, Automations) ----
  server.registerTool(
    "govee_rooms",
    {
      title: "Manage & Control Rooms",
      description: "List, create, delete, or control entire rooms stored in SQLite. Uses form elicitation for delete confirmation when supported.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "delete", "power_off", "power_on"]),
        roomId: z.number().int().optional(),
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(240).optional(),
        icon: z.string().max(16).optional(),
        deviceIds: z.array(z.string()).max(64).optional(),
        confirm: z.boolean().optional(),
      }),
      outputSchema: z.object({
        action: z.string(),
        ok: z.boolean(),
        rooms: z.array(z.record(z.string(), z.unknown())).optional(),
        message: z.string(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args, extra) => {
      try {
        if (args.action === "list") {
          const rooms = db.getAllRooms().map(serializeRoom);
          return { content: [{ type: "text", text: `Found ${rooms.length} room(s).` }], structuredContent: { action: "list", ok: true, rooms, message: `${rooms.length} room(s)` } };
        }
        if (args.action === "create") {
          if (!args.name) return { content: [{ type: "text", text: "Room 'name' is required." }], isError: true };
          const created = db.createRoom({ name: args.name, description: args.description, device_ids: args.deviceIds ?? [], icon: args.icon ?? "🏠" });
          return { content: [{ type: "text", text: `Created room '${created.name}' (ID ${created.id}).` }], structuredContent: { action: "create", ok: true, rooms: [serializeRoom(created)], message: `Created '${created.name}'` } };
        }
        if (args.action === "delete") {
          if (!args.roomId) return { content: [{ type: "text", text: "roomId is required for delete." }], isError: true };
          const existing = db.getRoom(args.roomId);
          if (!existing) return { content: [{ type: "text", text: `Room ${args.roomId} not found.` }], isError: true };
          if (!args.confirm && hasFormElicitation(extra)) {
            const resp = inputResponse(extra as any, "confirmDelete");
            if (resp.kind === "missing") {
              return inputRequired({
                inputRequests: {
                  confirmDelete: inputRequired.elicit({
                    message: `Confirm deleting room '${existing.name}' (ID ${existing.id})?`,
                    requestedSchema: ConfirmSchema,
                  }),
                },
              });
            }
            if (resp.kind !== "elicit" || resp.action !== "accept") {
              return { content: [{ type: "text", text: `Deletion cancelled.` }], structuredContent: { action: "delete", ok: false, message: "Cancelled by user" } };
            }
            const parsed = acceptedContent((extra as any)?.mcpReq?.inputResponses, "confirmDelete", ConfirmSchema);
            if (!parsed?.confirm) {
              return { content: [{ type: "text", text: `Deletion declined.` }], structuredContent: { action: "delete", ok: false, message: "Declined by user" } };
            }
          }
          db.deleteRoom(args.roomId);
          return { content: [{ type: "text", text: `Deleted room '${existing.name}' (ID ${args.roomId}).` }], structuredContent: { action: "delete", ok: true, message: `Deleted room ${args.roomId}` } };
        }
        if (!args.roomId) return { content: [{ type: "text", text: "roomId is required." }], isError: true };
        const room = db.getRoom(args.roomId);
        if (!room) return { content: [{ type: "text", text: `Room ${args.roomId} not found.` }], isError: true };
        const deviceIds = parseRoomDeviceIds(room);
        const devices = await service.listDevices({ signal: getSignal(extra) });
        const target = devices.filter((d) => deviceIds.includes(d.deviceId));
        if (target.length === 0) return { content: [{ type: "text", text: `No allowed devices in '${room.name}'.` }], isError: true };
        const power = args.action === "power_on" ? "on" : "off";
        await service.batch(target.map((d) => ({ deviceId: d.deviceId, model: d.model, cmd: { name: "turn", value: power } })), getSignal(extra));
        return { content: [{ type: "text", text: `Turned ${power} ${target.length} device(s) in '${room.name}'.` }], structuredContent: { action: args.action, ok: true, message: `Turned ${power} ${target.length} device(s)` } };
      } catch (error) {
        return { content: [{ type: "text", text: `Room action failed: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_snapshots",
    {
      title: "Manage Lighting Snapshots",
      description: "Capture or inspect saved device state snapshots in SQLite.",
      inputSchema: z.object({ action: z.enum(["list", "capture"]), deviceId: z.string().optional(), model: z.string().optional(), limit: z.number().int().min(1).max(100).optional() }),
      outputSchema: z.object({ action: z.string(), snapshots: z.array(z.record(z.string(), z.unknown())) }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ action, deviceId, model, limit }, extra) => {
      try {
        if (action === "list") {
          const rows = deviceId ? db.getSnapshotHistory(deviceId, limit ?? 20) : db.getAllLatestSnapshots().slice(0, limit ?? 50);
          return { content: [{ type: "text", text: `Retrieved ${rows.length} snapshot(s).` }], structuredContent: { action: "list", snapshots: rows.map((r) => ({ ...r })) } };
        }
        if (!deviceId || !model) return { content: [{ type: "text", text: "deviceId and model are required." }], isError: true };
        const liveState = await service.getState({ deviceId, model }, getSignal(extra));
        db.registerDevice({ device_id: deviceId, model, name: service.getCachedDevice(deviceId)?.name });
        const snap = db.createSnapshot({ device_id: deviceId, power: liveState.power, brightness: liveState.brightness, color: liveState.color, color_temp: liveState.colorTem, scene: liveState.scene, source: "manual" });
        return { content: [{ type: "text", text: `Captured snapshot #${snap.id} for ${deviceId}.` }], structuredContent: { action: "capture", snapshots: [{ ...snap }] } };
      } catch (error) {
        return { content: [{ type: "text", text: `Snapshot action failed: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  server.registerTool(
    "govee_automations",
    {
      title: "Manage Automations",
      description: "List, create, toggle, run immediately, or delete scheduled lighting automations stored in SQLite.",
      inputSchema: z.object({
        action: z.enum(["list", "create", "toggle", "run", "delete"]),
        id: z.number().int().optional(),
        name: z.string().min(1).max(80).optional(),
        description: z.string().max(240).optional(),
        triggerType: z.enum(["schedule", "time_based", "device_event", "manual"]).optional(),
        trigger: z.record(z.string(), z.unknown()).optional(),
        actions: z.array(z.record(z.string(), z.unknown())).optional(),
        enabled: z.boolean().optional(),
      }),
      outputSchema: z.object({
        action: z.string(),
        ok: z.boolean(),
        message: z.string(),
        automations: z.array(z.record(z.string(), z.unknown())).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      try {
        if (args.action === "list") {
          const rows = db.getAllAutomations().map(serializeAutomation);
          return { content: [{ type: "text", text: `Found ${rows.length} automation(s).` }], structuredContent: { action: "list", ok: true, message: `${rows.length} automation(s)`, automations: rows } };
        }
        if (args.action === "create") {
          if (!args.name) return { content: [{ type: "text", text: "name is required." }], isError: true };
          const created = db.createAutomation({ name: args.name, description: args.description, trigger_type: args.triggerType ?? "schedule", trigger_config: args.trigger ?? { time: "07:00", days: ["monday", "tuesday", "wednesday", "thursday", "friday"] }, actions: (args.actions as any) ?? [], enabled: args.enabled !== false });
          return { content: [{ type: "text", text: `Created automation '${created.name}' (ID ${created.id}).` }], structuredContent: { action: "create", ok: true, message: `Created '${created.name}'`, automations: [serializeAutomation(created)] } };
        }
        if (!args.id) return { content: [{ type: "text", text: `id is required for '${args.action}'.` }], isError: true };
        if (args.action === "toggle") {
          const updated = db.setAutomationEnabled(args.id, args.enabled !== false);
          if (!updated) return { content: [{ type: "text", text: `Automation ${args.id} not found.` }], isError: true };
          return { content: [{ type: "text", text: `Automation ${args.id} ${updated.enabled ? "enabled" : "disabled"}.` }], structuredContent: { action: "toggle", ok: true, message: updated.enabled ? "enabled" : "disabled" } };
        }
        if (args.action === "run") {
          const run = await automationRunner.runAutomation(args.id);
          return { content: [{ type: "text", text: `Automation ${args.id} finished: ${run.status} (${run.executed} executed).` }], structuredContent: { action: "run", ok: run.status !== "failed", message: `${run.status}: ${run.executed} executed` } };
        }
        db.deleteAutomation(args.id);
        return { content: [{ type: "text", text: `Deleted automation ${args.id}.` }], structuredContent: { action: "delete", ok: true, message: `Deleted ${args.id}` } };
      } catch (error) {
        return { content: [{ type: "text", text: `Automation action failed: ${safeErrorText(error)}` }], isError: true };
      }
    }
  );

  // ---- APP-ONLY FAST RPC TOOLS (hidden from model) ----
  const APP_ONLY = { ui: { visibility: ["app"] as ("app" | "model")[] } };

  registerAppTool(server, "app_get_bootstrap", { title: "Studio Bootstrap", description: "Load Studio data.", inputSchema: z.object({}), _meta: APP_ONLY }, async (_args, extra) => {
    let devices: unknown[] = [];
    let deviceError: string | null = null;
    try {
      devices = (await service.listDevices({ signal: getSignal(extra) })).map((d) => ({ ...d, cachedState: service.getCachedState(d.deviceId)?.state ?? null }));
    } catch (err) {
      deviceError = safeErrorText(err);
    }
    const payload = {
      devices,
      deviceError,
      rooms: db.getAllRooms().map(serializeRoom),
      customScenes: db.getAllScenes().map(serializeScene),
      automations: db.getAllAutomations().map(serializeAutomation),
      activity: db.getActivityLog({ limit: 40 }),
      metrics: service.getMetrics(),
      config: { dryRun: service.getConfig().dryRun, lanEnabled: service.getConfig().lanEnabled, apiConfigured: service.getConfig().apiConfigured, allowlistCount: service.getConfig().allowlist.size },
      standaloneUrl: standaloneUrl ?? null,
    };
    return { content: [{ type: "text", text: `Loaded ${devices.length} devices.` }], structuredContent: payload };
  });

  registerAppTool(server, "app_save_room", { title: "Save Room", description: "Create or update a room.", inputSchema: z.object({ id: z.number().int().optional(), name: z.string().min(1).max(80), description: z.string().max(240).optional(), icon: z.string().max(16).optional(), deviceIds: z.array(z.string()).max(64) }), _meta: APP_ONLY }, async ({ id, name, description, icon, deviceIds }) => {
    const record = id ? db.updateRoom(id, { name, description, icon, device_ids: deviceIds }) : db.createRoom({ name, description, icon: icon || "🏠", device_ids: deviceIds });
    return { content: [{ type: "text", text: record ? `Saved room '${record.name}'.` : "Room not found." }], structuredContent: { room: record ? serializeRoom(record) : null } };
  });

  registerAppTool(server, "app_delete_room", { title: "Delete Room", description: "Delete a room.", inputSchema: z.object({ id: z.number().int() }), _meta: APP_ONLY }, async ({ id }) => {
    const deleted = db.deleteRoom(id);
    return { content: [{ type: "text", text: deleted ? `Deleted room ${id}.` : "Not found." }], structuredContent: { deleted } };
  });

  registerAppTool(server, "app_save_custom_scene", { title: "Save Custom Scene", description: "Save a custom scene.", inputSchema: z.object({ id: z.number().int().optional(), name: z.string().min(1).max(80), description: z.string().max(240).optional(), icon: z.string().max(16).optional(), roomId: z.number().int().optional(), settings: z.record(z.string(), z.unknown()) }), _meta: APP_ONLY }, async ({ id, name, description, icon, roomId, settings }) => {
    const record = id ? db.updateScene(id, { name, description, icon, room_id: roomId, settings: settings as any }) : db.createScene({ name, description, icon: icon || "✨", room_id: roomId, settings: settings as any });
    return { content: [{ type: "text", text: record ? `Saved scene '${record.name}'.` : "Not found." }], structuredContent: { scene: record ? serializeScene(record) : null } };
  });

  registerAppTool(server, "app_delete_custom_scene", { title: "Delete Custom Scene", description: "Delete a custom scene.", inputSchema: z.object({ id: z.number().int() }), _meta: APP_ONLY }, async ({ id }) => {
    const deleted = db.deleteScene(id);
    return { content: [{ type: "text", text: deleted ? `Deleted scene ${id}.` : "Not found." }], structuredContent: { deleted } };
  });

  registerAppTool(server, "app_save_automation", { title: "Save Automation", description: "Create or update an automation.", inputSchema: z.object({ id: z.number().int().optional(), name: z.string().min(1).max(80), description: z.string().max(240).optional(), triggerType: z.enum(["schedule", "time_based", "device_event", "manual"]), trigger: z.record(z.string(), z.unknown()), actions: z.array(z.record(z.string(), z.unknown())), enabled: z.boolean().optional() }), _meta: APP_ONLY }, async ({ id, name, description, triggerType, trigger, actions, enabled }) => {
    const record = id ? db.updateAutomation(id, { name, description, trigger_type: triggerType, trigger_config: trigger, actions: actions as any, enabled }) : db.createAutomation({ name, description, trigger_type: triggerType, trigger_config: trigger, actions: actions as any, enabled: enabled !== false });
    return { content: [{ type: "text", text: record ? `Saved automation '${record.name}'.` : "Not found." }], structuredContent: { automation: record ? serializeAutomation(record) : null } };
  });

  registerAppTool(server, "app_run_automation", { title: "Run Automation", description: "Run an automation now.", inputSchema: z.object({ id: z.number().int() }), _meta: APP_ONLY }, async ({ id }) => {
    const res = await automationRunner.runAutomation(id);
    return { content: [{ type: "text", text: `Automation ${id}: ${res.status}` }], structuredContent: res };
  });

  registerAppTool(server, "app_toggle_automation", { title: "Toggle Automation", description: "Enable or disable an automation.", inputSchema: z.object({ id: z.number().int(), enabled: z.boolean() }), _meta: APP_ONLY }, async ({ id, enabled }) => {
    const updated = db.setAutomationEnabled(id, enabled);
    return { content: [{ type: "text", text: updated ? `Automation ${id} ${enabled ? "enabled" : "disabled"}.` : "Not found." }], structuredContent: { automation: updated ? serializeAutomation(updated) : null } };
  });

  registerAppTool(server, "app_delete_automation", { title: "Delete Automation", description: "Delete an automation.", inputSchema: z.object({ id: z.number().int() }), _meta: APP_ONLY }, async ({ id }) => {
    const deleted = db.deleteAutomation(id);
    return { content: [{ type: "text", text: deleted ? `Deleted automation ${id}.` : "Not found." }], structuredContent: { deleted } };
  });

  registerAppTool(server, "app_get_telemetry", { title: "Get Telemetry", description: "Return metrics and activity log.", inputSchema: z.object({}), _meta: APP_ONLY }, async () => {
    const payload = { metrics: service.getMetrics(), activity: db.getActivityLog({ limit: 50 }), dbStats: db.getDatabaseStats() };
    return { content: [{ type: "text", text: "Telemetry snapshot retrieved." }], structuredContent: payload };
  });

  // ---- RESOURCES & COMPLETABLE PROMPTS ----
  registerResourcesAndPrompts(server, service);

  return server;
}
