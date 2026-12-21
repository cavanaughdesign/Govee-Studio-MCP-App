import { CloudAdapter } from "../adapters/cloud.js";
import { LanAdapter } from "../adapters/lan.js";
import { TokenBucketLimiter } from "../util/limiter.js";
import { createChildLogger } from "../util/logger.js";
import {
  BatchItem,
  ControlCmd,
  DeviceInfo,
  DeviceRef,
  SceneOption,
  State,
} from "../util/types.js";
import * as db from "../db/index.js";

const log = createChildLogger({ module: "govee-service" });

export interface ServiceConfig {
  allowlist: Set<string>;
  rateRps: number;
  batchWindowMs: number;
  dryRun: boolean;
  lanEnabled: boolean;
  apiConfigured: boolean;
  apiBase: string;
}

export function loadConfig(): ServiceConfig {
  const allowlistEnv = (process.env.GOVEE_ALLOWLIST || "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    allowlist: new Set(allowlistEnv),
    rateRps: Number(process.env.GOVEE_RATE_RPS || 5),
    batchWindowMs: Number(process.env.GOVEE_BATCH_WINDOW_MS || 120),
    dryRun: /^true$/i.test(process.env.GOVEE_DRY_RUN || "false"),
    lanEnabled: /^true$/i.test(process.env.GOVEE_LAN_ENABLED || "false"),
    apiConfigured: Boolean(process.env.GOVEE_API_KEY && process.env.GOVEE_API_KEY.trim().length > 0),
    apiBase: process.env.GOVEE_API_BASE || "https://openapi.api.govee.com/router/api/v1",
  };
}

export class GoveeService {
  readonly cloud: CloudAdapter;
  readonly lan: LanAdapter;
  readonly limiter: TokenBucketLimiter;
  private deviceCache = new Map<string, DeviceInfo>();
  private stateCache = new Map<string, { state: State; updatedAt: string }>();
  private sceneCache = new Map<string, SceneOption[]>();
  private lastDevicesFetch: string | null = null;
  private lastDevicesCount = 0;

  constructor(cloud?: CloudAdapter, lan?: LanAdapter, limiter?: TokenBucketLimiter) {
    this.cloud = cloud ?? new CloudAdapter();
    this.lan = lan ?? new LanAdapter();
    const cfg = loadConfig();
    this.limiter = limiter ?? new TokenBucketLimiter(cfg.rateRps, Math.max(cfg.rateRps, 10));
    this.lan.setFallback(this.cloud);
  }

  getConfig(): ServiceConfig {
    return loadConfig();
  }

  isAllowed(deviceId: string): boolean {
    const { allowlist } = this.getConfig();
    return allowlist.size === 0 || allowlist.has(deviceId);
  }

  assertAllowed(deviceId: string): void {
    if (!this.isAllowed(deviceId)) {
      throw new Error(`Device '${deviceId}' is not in GOVEE_ALLOWLIST`);
    }
  }

  async listDevices(opts?: {
    roomId?: number;
    deviceType?: string;
    capability?: string;
    signal?: AbortSignal;
  }): Promise<DeviceInfo[]> {
    await this.limiter.take(opts?.signal);
    const list = await this.lan.listDevices();
    let filtered = list.filter((d) => this.isAllowed(d.deviceId));

    // Update cache & best-effort DB sync
    this.deviceCache.clear();
    for (const d of filtered) {
      this.deviceCache.set(d.deviceId, d);
    }
    this.lastDevicesFetch = new Date().toISOString();
    this.lastDevicesCount = filtered.length;

    if (opts?.roomId !== undefined) {
      const room = db.getRoom(opts.roomId);
      if (room) {
        const ids = new Set<string>(JSON.parse(room.device_ids || "[]"));
        filtered = filtered.filter((d) => ids.has(d.deviceId));
      } else {
        filtered = [];
      }
    }

    if (opts?.deviceType) {
      const needle = opts.deviceType.toLowerCase();
      filtered = filtered.filter((d) => (d.deviceType || "").toLowerCase().includes(needle));
    }

    if (opts?.capability) {
      const needle = opts.capability.toLowerCase();
      filtered = filtered.filter((d) =>
        (d.capabilityDetails || []).some(
          (c) => c.type.toLowerCase().includes(needle) || c.instance.toLowerCase().includes(needle)
        )
      );
    }

    return filtered;
  }

  getCachedDevice(deviceId: string): DeviceInfo | undefined {
    return this.deviceCache.get(deviceId);
  }

  getCachedState(deviceId: string): { state: State; updatedAt: string } | undefined {
    return this.stateCache.get(deviceId);
  }

  async getState(ref: DeviceRef, signal?: AbortSignal): Promise<State> {
    this.assertAllowed(ref.deviceId);
    await this.limiter.take(signal);
    const state = await this.lan.getState(ref);
    const now = new Date().toISOString();
    this.stateCache.set(ref.deviceId, { state, updatedAt: now });
    return state;
  }

  async control(ref: DeviceRef, cmd: ControlCmd, signal?: AbortSignal): Promise<void> {
    this.assertAllowed(ref.deviceId);
    await this.limiter.take(signal);
    await this.lan.control(ref, cmd);
    this.updateOptimisticState(ref.deviceId, cmd);
    this.safeLogActivity("control", "device", ref.deviceId, { cmd: cmd.name, model: ref.model });
  }

  private updateOptimisticState(deviceId: string, cmd: ControlCmd): void {
    const prev = this.stateCache.get(deviceId)?.state ?? {};
    const next: State = { ...prev };
    if (cmd.name === "turn") next.power = cmd.value;
    if (cmd.name === "brightness") next.brightness = Math.round(cmd.value);
    if (cmd.name === "color") {
      next.color = cmd.value;
      next.colorTem = undefined;
    }
    if (cmd.name === "colorTem") {
      next.colorTem = Math.round(cmd.value);
    }
    if (cmd.name === "scene") next.scene = String(cmd.value);
    this.stateCache.set(deviceId, { state: next, updatedAt: new Date().toISOString() });
  }

  async listScenes(ref: DeviceRef, signal?: AbortSignal): Promise<SceneOption[]> {
    this.assertAllowed(ref.deviceId);
    await this.limiter.take(signal);
    const options = this.lan.getSceneOptions
      ? await this.lan.getSceneOptions(ref)
      : (await this.lan.getScenes(ref)).map((name) => ({
          name,
          value: name,
          instance: "lightScene" as const,
          type: "devices.capabilities.dynamic_scene" as const,
        }));
    this.sceneCache.set(ref.deviceId, options);
    return options;
  }

  async resolveAndSetScene(
    ref: DeviceRef,
    scene: string | number,
    instance: "lightScene" | "diyScene" | "snapshot" = "lightScene",
    signal?: AbortSignal
  ): Promise<{ resolvedName: string; resolvedValue: unknown; instance: "lightScene" | "diyScene" | "snapshot" }> {
    this.assertAllowed(ref.deviceId);

    // If numeric ID given directly, send it immediately
    if (typeof scene === "number") {
      await this.control(ref, { name: "scene", value: scene, instance, rawValue: scene }, signal);
      return { resolvedName: String(scene), resolvedValue: scene, instance };
    }

    // Look up cached options or fetch scenes to resolve name -> Govee option value
    let options = this.sceneCache.get(ref.deviceId);
    if (!options || options.length === 0) {
      try {
        options = await this.listScenes(ref, signal);
      } catch {
        options = [];
      }
    }

    const needle = scene.trim().toLowerCase();
    const match =
      options.find((o) => o.instance === instance && o.name.toLowerCase() === needle) ??
      options.find((o) => o.name.toLowerCase() === needle) ??
      options.find((o) => String(o.value).toLowerCase() === needle) ??
      options.find((o) => o.name.toLowerCase().includes(needle));

    const resolvedInstance = match?.instance ?? instance;
    const resolvedValue = match ? match.value : /^\d+$/.test(scene.trim()) ? Number(scene.trim()) : scene;
    const resolvedName = match?.name ?? scene;

    await this.control(
      ref,
      { name: "scene", value: resolvedName, instance: resolvedInstance, rawValue: resolvedValue },
      signal
    );

    return { resolvedName, resolvedValue, instance: resolvedInstance };
  }

  coalesceBatch(items: BatchItem[]): BatchItem[] {
    const allowed = items.filter((i) => this.isAllowed(i.deviceId));
    const key = (it: BatchItem) => {
      if (it.cmd.name === "capability") return `${it.deviceId}:${it.model}:cap:${it.cmd.value.type}:${it.cmd.value.instance}`;
      if (it.cmd.name === "segmentColor") return `${it.deviceId}:${it.model}:segColor:${it.cmd.value.segments.join(",")}`;
      if (it.cmd.name === "segmentBrightness") return `${it.deviceId}:${it.model}:segBri:${it.cmd.value.segments.join(",")}`;
      return `${it.deviceId}:${it.model}:${it.cmd.name}`;
    };
    const map = new Map<string, BatchItem>();
    for (const it of allowed) map.set(key(it), it);
    return Array.from(map.values());
  }

  async batch(
    items: BatchItem[],
    signal?: AbortSignal
  ): Promise<{ applied: number; failed: number; deviceCount: number; skipped: number; errors: string[] }> {
    const deduped = this.coalesceBatch(items);
    const skipped = items.length - items.filter((i) => this.isAllowed(i.deviceId)).length;
    if (deduped.length === 0) {
      throw new Error("No allowed batch items to execute");
    }

    const { batchWindowMs } = this.getConfig();
    const byDevice = new Map<string, BatchItem[]>();
    for (const it of deduped) {
      const arr = byDevice.get(it.deviceId) || [];
      arr.push(it);
      byDevice.set(it.deviceId, arr);
    }

    let applied = 0;
    let failed = 0;
    const errors: string[] = [];

    const results = await Promise.allSettled(
      Array.from(byDevice.entries()).map(async ([deviceId, cmds]) => {
        if (batchWindowMs > 0) {
          await new Promise((r) => setTimeout(r, Math.min(batchWindowMs, 250)));
        }
        let devApplied = 0;
        let devFailed = 0;
        const devErrors: string[] = [];
        for (const it of cmds) {
          if (signal?.aborted) break;
          try {
            await this.control({ deviceId: it.deviceId, model: it.model }, it.cmd, signal);
            devApplied += 1;
          } catch (err) {
            devFailed += 1;
            devErrors.push(`${deviceId} (${it.cmd.name}): ${(err as Error).message}`);
          }
        }
        return { devApplied, devFailed, devErrors };
      })
    );

    for (const r of results) {
      if (r.status === "fulfilled") {
        applied += r.value.devApplied;
        failed += r.value.devFailed;
        errors.push(...r.value.devErrors);
      } else {
        failed += 1;
        errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
      }
    }

    return { applied, failed, deviceCount: byDevice.size, skipped, errors };
  }

  getMetrics() {
    const cfg = this.getConfig();
    const mem = process.memoryUsage();
    return {
      uptimeSeconds: Math.round(process.uptime()),
      pid: process.pid,
      memory: {
        rssMb: Number((mem.rss / 1024 / 1024).toFixed(2)),
        heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(2)),
        heapTotalMb: Number((mem.heapTotal / 1024 / 1024).toFixed(2)),
      },
      allowlistCount: cfg.allowlist.size,
      lastDevicesFetch: this.lastDevicesFetch,
      lastDevicesCount: this.lastDevicesCount,
      limiter: this.limiter.getMetrics(),
      dryRun: cfg.dryRun,
      lanEnabled: cfg.lanEnabled,
      lanDiscoveredCount: this.lan.getDiscoveredDevices().length,
      generatedAt: new Date().toISOString(),
    };
  }

  safeLogActivity(action: string, entityType: string, entityId: string, details?: Record<string, unknown>): void {
    try {
      db.logActivity({ action, entity_type: entityType, entity_id: entityId, details });
    } catch (error) {
      log.debug({ error }, "Activity log write skipped");
    }
  }
}
