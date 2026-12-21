import * as db from "../db/index.js";
import { createChildLogger } from "../util/logger.js";
import { ControlCmd } from "../util/types.js";
import type { GoveeService } from "./govee-service.js";

const log = createChildLogger({ module: "automation-runner" });

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export class AutomationRunner {
  private timer: NodeJS.Timeout | null = null;
  private lastFiredMinute = new Map<number, string>();
  private lastPruneDate = "";

  constructor(private readonly service: GoveeService) {}

  pruneState(now = new Date()): number {
    const today = now.toISOString().slice(0, 10);
    let pruned = 0;
    for (const [id, minuteKey] of this.lastFiredMinute.entries()) {
      if (!minuteKey.startsWith(today)) {
        this.lastFiredMinute.delete(id);
        pruned += 1;
      }
    }
    if (this.lastPruneDate !== today) {
      this.lastPruneDate = today;
      try {
        db.cleanOldActivityLogs(30);
      } catch (error) {
        log.debug({ error }, "Activity log retention cleanup skipped");
      }
    }
    return pruned;
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref?.();
    log.info({ intervalMs }, "Automation runner started");
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      log.info("Automation runner stopped");
    }
  }

  async tick(now = new Date()): Promise<number[]> {
    this.pruneState(now);
    const firedIds: number[] = [];
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const currentTime = `${hh}:${mm}`;
    const currentDay = WEEKDAYS[now.getDay()];
    const minuteKey = `${now.toISOString().slice(0, 10)}T${currentTime}`;

    let automations: db.AutomationRecord[] = [];
    try {
      automations = db.getAllAutomations(true);
    } catch (error) {
      log.debug({ error }, "Failed to read automations during tick");
      return firedIds;
    }

    for (const auto of automations) {
      if (this.lastFiredMinute.get(auto.id) === minuteKey) continue;
      if (auto.trigger_type !== "schedule" && auto.trigger_type !== "time_based") continue;

      let cfg: Record<string, any> = {};
      try {
        cfg = JSON.parse(auto.trigger_config || "{}");
      } catch {
        continue;
      }

      const targetTime = typeof cfg.time === "string" ? cfg.time.trim() : "";
      if (!targetTime || targetTime !== currentTime) continue;

      const days: string[] = Array.isArray(cfg.days)
        ? cfg.days.map((d: unknown) => String(d).toLowerCase())
        : [];
      if (days.length > 0 && !days.some((d) => currentDay.startsWith(d.slice(0, 3)))) {
        continue;
      }

      this.lastFiredMinute.set(auto.id, minuteKey);
      firedIds.push(auto.id);
      await this.runAutomation(auto.id);
    }

    return firedIds;
  }

  async runAutomation(id: number): Promise<{ status: "success" | "partial" | "failed"; executed: number; errors: string[] }> {
    const record = db.getAutomation(id);
    if (!record) {
      throw new Error(`Automation ${id} not found`);
    }

    let actions: Array<{
      device_id?: string;
      deviceId?: string;
      model?: string;
      cmd?: ControlCmd;
      delay_ms?: number;
    }> = [];

    try {
      actions = JSON.parse(record.actions || "[]");
    } catch {
      db.recordAutomationRun(id, "failed", "Invalid actions JSON");
      return { status: "failed", executed: 0, errors: ["Invalid actions JSON"] };
    }

    let executed = 0;
    const errors: string[] = [];

    for (const action of actions) {
      const deviceId = action.device_id || action.deviceId;
      const model = action.model || this.service.getCachedDevice(deviceId || "")?.model || "";
      if (!deviceId || !model || !action.cmd) {
        errors.push(`Skipped incomplete action for device '${deviceId || "unknown"}'`);
        continue;
      }
      if (action.delay_ms && action.delay_ms > 0) {
        await new Promise((r) => setTimeout(r, Math.min(action.delay_ms!, 5000)));
      }
      try {
        await this.service.control({ deviceId, model }, action.cmd);
        executed += 1;
      } catch (err) {
        errors.push(`${deviceId}: ${(err as Error).message}`);
      }
    }

    const status =
      errors.length === 0 ? "success" : executed > 0 ? "partial" : "failed";
    db.recordAutomationRun(id, status, errors.length ? errors.join("; ") : `Executed ${executed} action(s)`);
    this.service.safeLogActivity("run_automation", "automation", String(id), { status, executed });
    return { status, executed, errors };
  }
}
