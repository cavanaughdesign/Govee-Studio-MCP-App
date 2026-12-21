import dgram from "node:dgram";
import { BatchItem, ControlCmd, DeviceInfo, DeviceRef, SceneOption, State } from "../util/types.js";
import { createChildLogger } from "../util/logger.js";
import type { GoveeAdapter } from "./types.js";

const log = createChildLogger({ module: "lan-adapter" });

const MULTICAST_ADDR = "239.255.255.250";
const SCAN_PORT = 4001;
const LISTEN_PORT = 4002;
const CONTROL_PORT = 4003;

function getLanEnabled(): boolean {
  return /^true$/i.test(process.env.GOVEE_LAN_ENABLED || "false");
}

function getLanTimeoutMs(): number {
  return Number(process.env.GOVEE_LAN_TIMEOUT_MS || 1500);
}

interface LanDeviceEntry {
  deviceId: string;
  ip: string;
  sku?: string;
  lastSeen: number;
}

/**
 * Real UDP Govee LAN adapter with transparent per-device Cloud fallback.
 *
 * Uses Govee's documented LAN protocol:
 * - Multicast discovery: UDP 239.255.255.250:4001 (`{"msg":{"cmd":"scan","data":{"account_topic":"reserve"}}}`)
 * - Discovery response: UDP listener on port 4002
 * - Device control & devStatus: UDP unicast to device IP port 4003
 */
export class LanAdapter implements GoveeAdapter {
  private fallback: GoveeAdapter | null = null;
  private lanDevices = new Map<string, LanDeviceEntry>();
  private lastDiscoveryAt = 0;
  private port4002Queue: Promise<unknown> = Promise.resolve();

  private withPort4002Lock<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.port4002Queue.then(fn, fn);
    this.port4002Queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  get lanEnabled(): boolean {
    return getLanEnabled();
  }

  /** Set the fallback adapter to use when LAN is disabled or a command is cloud-only. */
  setFallback(adapter: GoveeAdapter): void {
    this.fallback = adapter;
    log.info("Fallback adapter configured");
  }

  getDiscoveredDevices(): LanDeviceEntry[] {
    return Array.from(this.lanDevices.values());
  }

  /** Discover Govee devices supporting LAN control on the local subnet. */
  async discover(timeoutMs = getLanTimeoutMs()): Promise<LanDeviceEntry[]> {
    if (!this.lanEnabled) return [];

    return this.withPort4002Lock(
      () =>
        new Promise((resolve) => {
          const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
          const found = new Map<string, LanDeviceEntry>();
          let closed = false;

          const finish = () => {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            try {
              socket.close();
            } catch {
              // ignore
            }
            this.lastDiscoveryAt = Date.now();
            resolve(Array.from(found.values()));
          };

          const timer = setTimeout(finish, timeoutMs);

          socket.on("error", (err) => {
            log.warn({ err }, "LAN discovery socket error");
            finish();
          });

          socket.on("message", (msg, rinfo) => {
            try {
              const parsed = JSON.parse(msg.toString("utf-8"));
              const data = parsed?.msg?.data;
              if (parsed?.msg?.cmd === "scan" && data?.device) {
                const entry: LanDeviceEntry = {
                  deviceId: String(data.device),
                  ip: String(data.ip || rinfo.address),
                  sku: data.sku ? String(data.sku) : undefined,
                  lastSeen: Date.now(),
                };
                found.set(entry.deviceId, entry);
                this.lanDevices.set(entry.deviceId, entry);
              }
            } catch {
              // ignore malformed multicast chatter
            }
          });

          socket.bind(LISTEN_PORT, () => {
            try {
              socket.addMembership(MULTICAST_ADDR);
            } catch {
              // Non-fatal on some virtual interfaces
            }
            const payload = Buffer.from(
              JSON.stringify({ msg: { cmd: "scan", data: { account_topic: "reserve" } } }),
              "utf-8"
            );
            socket.send(payload, 0, payload.length, SCAN_PORT, MULTICAST_ADDR, (err) => {
              if (err) {
                log.warn({ err }, "Failed to send LAN discovery packet");
                finish();
              }
            });
          });
        })
    );
  }

  private async sendUdpCommand(ip: string, msg: { cmd: string; data: Record<string, unknown> }): Promise<void> {
    if (/^true$/i.test(process.env.GOVEE_DRY_RUN || "false")) {
      log.info({ ip, msg }, "[DRY-RUN] LAN UDP control");
      return;
    }

    return new Promise((resolve, reject) => {
      const socket = dgram.createSocket("udp4");
      const payload = Buffer.from(JSON.stringify({ msg }), "utf-8");
      socket.send(payload, 0, payload.length, CONTROL_PORT, ip, (err) => {
        socket.close();
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private async withFallback<T>(
    operation: string,
    lanOperation: () => Promise<T>,
    fallbackOperation: () => Promise<T>
  ): Promise<T> {
    if (!this.lanEnabled) {
      log.debug({ operation }, "LAN disabled, using fallback");
      return fallbackOperation();
    }

    try {
      return await lanOperation();
    } catch (error) {
      if (this.fallback) {
        log.warn({ operation, error: (error as Error)?.message }, "LAN operation failed, falling back to cloud");
        return fallbackOperation();
      }
      throw error;
    }
  }

  private async ensureDiscovered(): Promise<void> {
    if (!this.lanEnabled) return;
    if (Date.now() - this.lastDiscoveryAt > 60_000) {
      await this.discover();
    }
  }

  async listDevices(): Promise<DeviceInfo[]> {
    return this.withFallback(
      "listDevices",
      async () => {
        await this.ensureDiscovered();
        if (!this.fallback) {
          return Array.from(this.lanDevices.values()).map((d) => ({
            deviceId: d.deviceId,
            model: d.sku || "LAN",
            lanAvailable: true,
            lanIp: d.ip,
          }));
        }
        const cloudDevices = await this.fallback.listDevices();
        return cloudDevices.map((d) => {
          const lanEntry = this.lanDevices.get(d.deviceId);
          return lanEntry ? { ...d, lanAvailable: true, lanIp: lanEntry.ip } : d;
        });
      },
      async () => {
        if (!this.fallback) throw new Error("No fallback adapter configured");
        return this.fallback.listDevices();
      }
    );
  }

  async getState(ref: DeviceRef): Promise<State> {
    return this.withFallback<State>(
      "getState",
      async () => {
        await this.ensureDiscovered();
        const entry = this.lanDevices.get(ref.deviceId);
        if (!entry) throw new Error(`Device ${ref.deviceId} not discovered on LAN`);

        const status = await this.withPort4002Lock(
          () =>
            new Promise<any>((resolve, reject) => {
              const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
              let closed = false;

              const cleanup = () => {
                if (closed) return false;
                closed = true;
                clearTimeout(timer);
                try {
                  socket.close();
                } catch {
                  // ignore
                }
                return true;
              };

              const timer = setTimeout(() => {
                if (cleanup()) reject(new Error("LAN devStatus timeout"));
              }, getLanTimeoutMs());

              socket.on("error", (err) => {
                if (cleanup()) reject(err);
              });

              socket.on("message", (buf, rinfo) => {
                if (rinfo.address !== entry.ip) return;
                try {
                  const parsed = JSON.parse(buf.toString("utf-8"));
                  if (parsed?.msg?.cmd === "devStatus" && parsed?.msg?.data) {
                    if (cleanup()) resolve(parsed.msg.data);
                  }
                } catch {
                  // ignore non-JSON responses
                }
              });

              socket.bind(LISTEN_PORT, () => {
                const payload = Buffer.from(JSON.stringify({ msg: { cmd: "devStatus", data: {} } }), "utf-8");
                socket.send(payload, 0, payload.length, CONTROL_PORT, entry.ip, (err) => {
                  if (err && cleanup()) reject(err);
                });
              });
            })
        );

        return {
          power: status.onOff === 1 ? "on" : "off",
          brightness: typeof status.brightness === "number" ? status.brightness : undefined,
          color: status.color
            ? { r: Number(status.color.r), g: Number(status.color.g), b: Number(status.color.b) }
            : undefined,
          colorTem: typeof status.colorTemInKelvin === "number" && status.colorTemInKelvin > 0
            ? status.colorTemInKelvin
            : undefined,
          online: true,
          transport: "lan",
        };
      },
      async () => {
        if (!this.fallback) throw new Error("No fallback adapter configured");
        return this.fallback.getState(ref);
      }
    );
  }

  async control(ref: DeviceRef, cmd: ControlCmd): Promise<void> {
    return this.withFallback(
      "control",
      async () => {
        if (!this.lanEnabled) throw new Error("LAN disabled");
        await this.ensureDiscovered();
        const entry = this.lanDevices.get(ref.deviceId);
        if (!entry) throw new Error(`Device ${ref.deviceId} not discovered on LAN`);

        switch (cmd.name) {
          case "turn":
            await this.sendUdpCommand(entry.ip, { cmd: "turn", data: { value: cmd.value === "on" ? 1 : 0 } });
            return;
          case "brightness":
            await this.sendUdpCommand(entry.ip, {
              cmd: "brightness",
              data: { value: Math.max(1, Math.min(100, Math.round(cmd.value))) },
            });
            return;
          case "color":
            await this.sendUdpCommand(entry.ip, {
              cmd: "colorwc",
              data: {
                color: { r: cmd.value.r, g: cmd.value.g, b: cmd.value.b },
                colorTemInKelvin: 0,
              },
            });
            return;
          case "colorTem":
            await this.sendUdpCommand(entry.ip, {
              cmd: "colorwc",
              data: {
                color: { r: 0, g: 0, b: 0 },
                colorTemInKelvin: Math.round(cmd.value),
              },
            });
            return;
          default:
            // Scenes, segments, music mode, and appliance capabilities require the Cloud OpenAPI v1
            throw new Error(`Command '${cmd.name}' requires cloud adapter`);
        }
      },
      async () => {
        if (!this.fallback) throw new Error("No fallback adapter configured");
        return this.fallback.control(ref, cmd);
      }
    );
  }

  async batch(items: BatchItem[]): Promise<void> {
    return this.withFallback(
      "batch",
      async () => {
        for (const it of items) {
          await this.control({ deviceId: it.deviceId, model: it.model }, it.cmd);
        }
      },
      async () => {
        if (!this.fallback) throw new Error("No fallback adapter configured");
        return this.fallback.batch(items);
      }
    );
  }

  async getScenes(ref: DeviceRef): Promise<string[]> {
    return this.withFallback(
      "getScenes",
      async () => {
        throw new Error("LAN getScenes not supported; use cloud");
      },
      async () => {
        if (!this.fallback) throw new Error("No fallback adapter configured");
        return this.fallback.getScenes(ref);
      }
    );
  }

  async getSceneOptions(ref: DeviceRef): Promise<SceneOption[]> {
    if (!this.fallback) return [];
    if (this.fallback.getSceneOptions) {
      return this.fallback.getSceneOptions(ref);
    }
    const names = await this.fallback.getScenes(ref);
    return names.map((name) => ({
      name,
      value: name,
      instance: "lightScene",
      type: "devices.capabilities.dynamic_scene",
    }));
  }
}
