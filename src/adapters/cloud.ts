import { fetch } from "undici";
import { v4 as uuidv4 } from "uuid";
import {
  BatchItem,
  ControlCmd,
  DeviceCapability,
  DeviceInfo,
  DeviceRef,
  GoveeApiError,
  intToRgb,
  RawCapabilityState,
  rgbToInt,
  SceneOption,
  State,
} from "../util/types.js";
import { createChildLogger } from "../util/logger.js";
import { withRetry } from "../util/retry.js";
import type { GoveeAdapter } from "./types.js";

const log = createChildLogger({ module: "cloud-adapter" });

function getConfig() {
  return {
    apiBase: (process.env.GOVEE_API_BASE || "https://openapi.api.govee.com/router/api/v1").replace(/\/+$/, ""),
    apiKey: process.env.GOVEE_API_KEY || "",
    dryRun: /^true$/i.test(process.env.GOVEE_DRY_RUN || "false"),
    timeoutMs: Number(process.env.GOVEE_API_TIMEOUT_MS || 15000),
  };
}

function headers() {
  const { apiKey } = getConfig();
  return {
    "Content-Type": "application/json",
    "Govee-API-Key": apiKey,
  } as Record<string, string>;
}

function normalizeCapability(raw: any): DeviceCapability {
  return {
    type: String(raw?.type || ""),
    instance: String(raw?.instance || ""),
    parameters: raw?.parameters
      ? {
          dataType: raw.parameters.dataType,
          unit: raw.parameters.unit,
          range: raw.parameters.range,
          options: Array.isArray(raw.parameters.options) ? raw.parameters.options : undefined,
          fields: Array.isArray(raw.parameters.fields)
            ? raw.parameters.fields.map((f: any) => ({
                fieldName: String(f?.fieldName || ""),
                dataType: String(f?.dataType || ""),
                // Note: Govee's OpenAPI docs contain a typo "reauired" on some models (e.g., H605C)
                required: Boolean(f?.required ?? f?.reauired ?? false),
                unit: f?.unit,
                range: f?.range,
                options: Array.isArray(f?.options) ? f.options : undefined,
                elementRange: f?.elementRange,
              }))
            : undefined,
        }
      : undefined,
  };
}

function buildCapabilityPayload(cmd: ControlCmd): { type: string; instance: string; value: unknown } {
  switch (cmd.name) {
    case "turn":
      return {
        type: "devices.capabilities.on_off",
        instance: "powerSwitch",
        value: cmd.value === "on" ? 1 : 0,
      };
    case "brightness":
      return {
        type: "devices.capabilities.range",
        instance: "brightness",
        value: Math.max(0, Math.min(100, Math.round(cmd.value))),
      };
    case "color":
      return {
        type: "devices.capabilities.color_setting",
        instance: "colorRgb",
        value: rgbToInt(cmd.value),
      };
    case "colorTem":
      return {
        type: "devices.capabilities.color_setting",
        instance: "colorTemperatureK",
        value: Math.round(cmd.value),
      };
    case "scene":
      return {
        type: "devices.capabilities.dynamic_scene",
        instance: cmd.instance || "lightScene",
        value: cmd.rawValue !== undefined ? cmd.rawValue : cmd.value,
      };
    case "segmentColor":
      return {
        type: "devices.capabilities.segment_color_setting",
        instance: "segmentedColorRgb",
        value: {
          segment: cmd.value.segments,
          rgb: rgbToInt(cmd.value.color),
        },
      };
    case "segmentBrightness":
      return {
        type: "devices.capabilities.segment_color_setting",
        instance: "segmentedBrightness",
        value: {
          segment: cmd.value.segments,
          brightness: Math.max(0, Math.min(100, Math.round(cmd.value.brightness))),
        },
      };
    case "musicMode":
      return {
        type: "devices.capabilities.music_setting",
        instance: "musicMode",
        value: {
          musicMode: cmd.value.musicMode,
          sensitivity: Math.max(0, Math.min(100, Math.round(cmd.value.sensitivity))),
          ...(cmd.value.autoColor !== undefined ? { autoColor: cmd.value.autoColor } : {}),
          ...(cmd.value.rgb ? { rgb: rgbToInt(cmd.value.rgb) } : {}),
        },
      };
    case "capability":
      return {
        type: cmd.value.type,
        instance: cmd.value.instance,
        value: cmd.value.value,
      };
    default:
      throw new Error(`Unsupported command: ${(cmd as { name: string }).name}`);
  }
}

async function requestJson<T>(
  method: "GET" | "POST",
  path: string,
  payload?: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  const { apiBase, timeoutMs } = getConfig();
  const requestId = (payload?.requestId as string) || uuidv4();
  const reqLog = log.child({ requestId, path, method });

  return withRetry(async () => {
    reqLog.debug(method === "POST" ? { hasPayload: Boolean(payload) } : {}, `Sending ${method} request`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener("abort", onOuterAbort, { once: true });

    try {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: headers(),
        body: method === "POST" ? JSON.stringify(payload ?? {}) : undefined,
        signal: controller.signal,
      });

      if (!res.ok) {
        reqLog.error({ status: res.status }, "Govee API request failed");
        throw new GoveeApiError(`Govee API error ${res.status}: Request failed`, res.status);
      }

      const data = (await res.json()) as T;
      reqLog.debug({ status: res.status }, `${method} request successful`);
      return data;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);
    }
  });
}

export class CloudAdapter implements GoveeAdapter {
  private deviceCache: DeviceInfo[] = [];

  async listDevices(signal?: AbortSignal): Promise<DeviceInfo[]> {
    log.info("Listing devices");
    type RawDevice = {
      device: string;
      sku: string;
      deviceName?: string;
      type?: string;
      capabilities?: Array<any>;
    };
    type Resp = { data?: RawDevice[] };
    const out = await requestJson<Resp>("GET", "/user/devices", undefined, signal);
    const devices = out?.data ?? [];
    const result: DeviceInfo[] = devices.map((d) => {
      const capabilityDetails = (d.capabilities || []).map(normalizeCapability);
      return {
        deviceId: d.device,
        model: d.sku,
        name: d.deviceName,
        deviceType: d.type,
        capabilities: capabilityDetails.map((c) => c.type),
        capabilityDetails,
      };
    });
    this.deviceCache = result;
    log.info({ count: result.length }, "Devices listed successfully");
    return result;
  }

  async getState(ref: DeviceRef, signal?: AbortSignal): Promise<State> {
    log.info({ deviceId: ref.deviceId, model: ref.model }, "Getting device state");
    type Resp = {
      data?: {
        capabilities?: Array<{ type: string; instance?: string; state?: { value: unknown } }>;
      };
    };
    const out = await requestJson<Resp>(
      "POST",
      "/device/state",
      {
        requestId: uuidv4(),
        payload: { sku: ref.model, device: ref.deviceId },
      },
      signal
    );
    const caps = out?.data?.capabilities || [];
    const st: State = { transport: "cloud" };
    const rawCapabilities: RawCapabilityState[] = [];
    const toggles: Record<string, boolean> = {};

    for (const c of caps) {
      const instance = c.instance || "";
      const val = c.state?.value;
      rawCapabilities.push({ type: c.type, instance, value: val });

      if (c.type === "devices.capabilities.online") {
        st.online = Boolean(val);
      } else if (c.type === "devices.capabilities.on_off") {
        st.power = val === 1 || val === true || val === "on" ? "on" : "off";
      } else if (c.type === "devices.capabilities.toggle") {
        toggles[instance || "toggle"] = val === 1 || val === true || val === "on";
      } else if (c.type === "devices.capabilities.range" && instance === "brightness") {
        if (val !== undefined && val !== null && !Number.isNaN(Number(val))) {
          st.brightness = Number(val);
        }
      } else if (c.type === "devices.capabilities.color_setting" && instance === "colorRgb") {
        if (typeof val === "number" && Number.isFinite(val)) {
          st.color = intToRgb(val);
        }
      } else if (c.type === "devices.capabilities.color_setting" && instance === "colorTemperatureK") {
        if (val !== undefined && val !== null && Number(val) > 0) {
          st.colorTem = Number(val);
        }
      } else if (c.type === "devices.capabilities.dynamic_scene" && typeof val === "string") {
        st.scene = val;
      }
    }

    if (Object.keys(toggles).length > 0) st.toggles = toggles;
    if (rawCapabilities.length > 0) st.rawCapabilities = rawCapabilities;
    log.debug({ deviceId: ref.deviceId }, "Device state retrieved");
    return st;
  }

  async control(ref: DeviceRef, cmd: ControlCmd, signal?: AbortSignal): Promise<void> {
    const { dryRun } = getConfig();
    const capability = buildCapabilityPayload(cmd);

    if (dryRun) {
      log.info({ deviceId: ref.deviceId, model: ref.model, capability }, "[DRY-RUN] control");
      return;
    }

    log.info({ deviceId: ref.deviceId, model: ref.model, command: cmd.name, instance: capability.instance }, "Sending control command");

    await requestJson(
      "POST",
      "/device/control",
      {
        requestId: uuidv4(),
        payload: {
          sku: ref.model,
          device: ref.deviceId,
          capability,
        },
      },
      signal
    );

    log.debug({ deviceId: ref.deviceId, command: cmd.name }, "Control command sent successfully");
  }

  async batch(items: BatchItem[], signal?: AbortSignal): Promise<void> {
    const { dryRun } = getConfig();
    if (dryRun) {
      log.info({ count: items.length }, "[DRY-RUN] batch");
      return;
    }

    log.info({ count: items.length }, "Executing batch commands");
    for (const it of items) {
      if (signal?.aborted) break;
      await this.control({ deviceId: it.deviceId, model: it.model }, it.cmd, signal);
      await new Promise((r) => setTimeout(r, 60));
    }
    log.debug({ count: items.length }, "Batch commands completed");
  }

  async getSceneOptions(ref: DeviceRef, signal?: AbortSignal): Promise<SceneOption[]> {
    log.info({ deviceId: ref.deviceId, model: ref.model }, "Getting detailed device scenes");
    const seen = new Map<string, SceneOption>();

    const addOption = (opt: SceneOption) => {
      if (!opt.name) return;
      const key = `${opt.instance}:${opt.name.toLowerCase()}`;
      if (!seen.has(key)) seen.set(key, opt);
    };

    // 1. Seed from cached device capability metadata (Govee OpenAPI v1 embeds scene enums directly)
    const cached = this.deviceCache.find((d) => d.deviceId === ref.deviceId);
    for (const cap of cached?.capabilityDetails || []) {
      if (
        (cap.type === "devices.capabilities.dynamic_scene" || cap.type === "devices.capabilities.dynamic_setting") &&
        (cap.instance === "lightScene" || cap.instance === "diyScene" || cap.instance === "snapshot")
      ) {
        for (const opt of cap.parameters?.options || []) {
          addOption({
            name: opt.name,
            value: opt.value,
            instance: cap.instance,
            type: "devices.capabilities.dynamic_scene",
          });
        }
      }
    }

    // 2. Fetch live dynamic scenes from /device/scenes
    try {
      type Resp = {
        data?: {
          scenes?: Array<{ name?: string; id?: string | number; value?: unknown }>;
          capabilities?: Array<{
            instance?: string;
            parameters?: { options?: Array<{ name?: string; value?: unknown }> };
          }>;
        };
      };
      const out = await requestJson<Resp>(
        "POST",
        "/device/scenes",
        {
          requestId: uuidv4(),
          payload: { sku: ref.model, device: ref.deviceId },
        },
        signal
      );

      for (const s of out?.data?.scenes || []) {
        const name = String(s.name || s.id || "").trim();
        if (!name) continue;
        addOption({
          name,
          value: s.value ?? s.id ?? name,
          instance: "lightScene",
          type: "devices.capabilities.dynamic_scene",
        });
      }

      for (const cap of out?.data?.capabilities || []) {
        const inst =
          cap.instance === "diyScene" || cap.instance === "snapshot" ? cap.instance : "lightScene";
        for (const opt of cap.parameters?.options || []) {
          const name = String(opt.name || "").trim();
          if (!name) continue;
          addOption({
            name,
            value: opt.value ?? name,
            instance: inst,
            type: "devices.capabilities.dynamic_scene",
          });
        }
      }
    } catch (error) {
      log.warn({ deviceId: ref.deviceId, error }, "Dynamic /device/scenes lookup failed; using cached capability scenes");
    }

    const result = Array.from(seen.values());
    log.info({ deviceId: ref.deviceId, sceneCount: result.length }, "Scene options retrieved successfully");
    return result;
  }

  async getScenes(ref: DeviceRef, signal?: AbortSignal): Promise<string[]> {
    const options = await this.getSceneOptions(ref, signal);
    return options.map((o) => o.name);
  }
}

export { buildCapabilityPayload, normalizeCapability };
