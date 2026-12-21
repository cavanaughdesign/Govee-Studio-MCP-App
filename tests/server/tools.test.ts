import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildCapabilityPayload, normalizeCapability } from "../../src/adapters/cloud.js";
import { GoveeService } from "../../src/domain/govee-service.js";
import { AutomationRunner } from "../../src/domain/automation-runner.js";
import { TokenBucketLimiter } from "../../src/util/limiter.js";
import { hexToRgb, intToRgb, rgbToHex, rgbToInt } from "../../src/util/types.js";

describe("Govee OpenAPI v1 capability helpers & GoveeService", () => {
  let mockCloud: any;
  let mockLan: any;
  let service: GoveeService;

  beforeEach(() => {
    vi.stubEnv("GOVEE_ALLOWLIST", "");
    vi.stubEnv("GOVEE_DRY_RUN", "true");
    vi.stubEnv("GOVEE_BATCH_WINDOW_MS", "0");

    mockCloud = {
      listDevices: vi.fn(),
      getState: vi.fn(),
      control: vi.fn().mockResolvedValue(undefined),
      batch: vi.fn().mockResolvedValue(undefined),
      getScenes: vi.fn().mockResolvedValue([]),
      getSceneOptions: vi.fn().mockResolvedValue([
        { name: "Party", value: 3055, instance: "lightScene", type: "devices.capabilities.dynamic_scene" },
        { name: "Sunrise", value: 0, instance: "snapshot", type: "devices.capabilities.dynamic_scene" },
      ]),
    };

    mockLan = {
      setFallback: vi.fn(),
      listDevices: vi.fn((...args: any[]) => mockCloud.listDevices(...args)),
      getState: vi.fn((...args: any[]) => mockCloud.getState(...args)),
      control: vi.fn((...args: any[]) => mockCloud.control(...args)),
      getScenes: vi.fn((...args: any[]) => mockCloud.getScenes(...args)),
      getSceneOptions: vi.fn((...args: any[]) => mockCloud.getSceneOptions(...args)),
      getDiscoveredDevices: vi.fn().mockReturnValue([]),
    };

    service = new GoveeService(mockCloud, mockLan, new TokenBucketLimiter(100, 100));
  });

  it("converts RGB, packed int, and hex accurately", () => {
    const color = { r: 255, g: 128, b: 16 };
    const packed = rgbToInt(color);
    expect(intToRgb(packed)).toEqual(color);
    expect(rgbToHex(color)).toBe("#ff8010");
    expect(hexToRgb("#ff8010")).toEqual(color);
    expect(hexToRgb("#f80")).toEqual({ r: 255, g: 136, b: 0 });
  });

  it("normalizes Govee H605C typo 'reauired' in capability fields", () => {
    const normalized = normalizeCapability({
      type: "devices.capabilities.segment_color_setting",
      instance: "segmentedColorRgb",
      parameters: {
        dataType: "STRUCT",
        fields: [
          { fieldName: "rgb", dataType: "INTEGER", reauired: true, range: { min: 0, max: 16777215, precision: 1 } },
        ],
      },
    });
    expect(normalized.parameters?.fields?.[0]?.required).toBe(true);
  });

  it("builds segmentColor, segmentBrightness, musicMode, and generic capability payloads", () => {
    expect(
      buildCapabilityPayload({ name: "segmentColor", value: { segments: [0, 1, 2], color: { r: 255, g: 0, b: 128 } } })
    ).toEqual({
      type: "devices.capabilities.segment_color_setting",
      instance: "segmentedColorRgb",
      value: { segment: [0, 1, 2], rgb: (255 << 16) | 128 },
    });

    expect(
      buildCapabilityPayload({ name: "musicMode", value: { musicMode: 5, sensitivity: 75, autoColor: 1 } })
    ).toEqual({
      type: "devices.capabilities.music_setting",
      instance: "musicMode",
      value: { musicMode: 5, sensitivity: 75, autoColor: 1 },
    });

    expect(
      buildCapabilityPayload({
        name: "capability",
        value: { type: "devices.capabilities.toggle", instance: "gradientToggle", value: 1 },
      })
    ).toEqual({
      type: "devices.capabilities.toggle",
      instance: "gradientToggle",
      value: 1,
    });
  });

  it("resolves scene names to Govee OpenAPI v1 numeric option values", async () => {
    const res = await service.resolveAndSetScene({ deviceId: "d1", model: "H6601" }, "party");
    expect(res.resolvedValue).toBe(3055);
    expect(res.instance).toBe("lightScene");
    expect(mockCloud.control).toHaveBeenCalledWith(
      { deviceId: "d1", model: "H6601" },
      expect.objectContaining({ name: "scene", rawValue: 3055, instance: "lightScene" })
    );
  });

  it("enforces device allowlist and coalesces batch commands", async () => {
    vi.stubEnv("GOVEE_ALLOWLIST", "allowed-1");
    const items = [
      { deviceId: "allowed-1", model: "H6601", cmd: { name: "turn" as const, value: "on" as const } },
      { deviceId: "allowed-1", model: "H6601", cmd: { name: "turn" as const, value: "off" as const } },
      { deviceId: "blocked-2", model: "H7055", cmd: { name: "turn" as const, value: "on" as const } },
    ];
    const res = await service.batch(items);
    expect(res.applied).toBe(1);
    expect(res.failed).toBe(0);
    expect(res.skipped).toBe(1);
    expect(mockCloud.control).toHaveBeenCalledWith(
      { deviceId: "allowed-1", model: "H6601" },
      { name: "turn", value: "off" }
    );
  });

  it("reports partial failures in batch without rejecting healthy devices", async () => {
    vi.stubEnv("GOVEE_ALLOWLIST", "");
    mockCloud.control
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("device offline"));

    const res = await service.batch([
      { deviceId: "d1", model: "H6601", cmd: { name: "turn", value: "on" } },
      { deviceId: "d2", model: "H7055", cmd: { name: "turn", value: "on" } },
    ]);

    expect(res.applied).toBe(1);
    expect(res.failed).toBe(1);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain("device offline");
  });

  it("prunes stale lastFiredMinute entries in AutomationRunner (PERF-001)", () => {
    const runner = new AutomationRunner(service);
    (runner as any).lastFiredMinute.set(1, "2020-01-01T07:00");
    (runner as any).lastFiredMinute.set(2, "2026-12-21T07:00");
    const pruned = runner.pruneState(new Date("2026-12-21T12:00:00Z"));
    expect(pruned).toBe(1);
    expect((runner as any).lastFiredMinute.has(1)).toBe(false);
    expect((runner as any).lastFiredMinute.has(2)).toBe(true);
  });
});
