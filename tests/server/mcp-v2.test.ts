import { describe, it, expect, vi, beforeEach } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createServer, STUDIO_URI } from "../../src/factory.js";
import { createGoveeHttpApp } from "../../src/http.js";
import { GoveeService } from "../../src/domain/govee-service.js";
import { AutomationRunner } from "../../src/domain/automation-runner.js";
import { TokenBucketLimiter } from "../../src/util/limiter.js";

describe("MCP v2 Protocol Integration (2026-07-28 & HTTP security)", () => {
  let service: GoveeService;
  let runner: AutomationRunner;

  beforeEach(() => {
    vi.stubEnv("GOVEE_ALLOWLIST", "");
    vi.stubEnv("GOVEE_DRY_RUN", "true");
    vi.stubEnv("GOVEE_BATCH_WINDOW_MS", "0");

    const mockCloud: any = {
      listDevices: vi.fn().mockResolvedValue([
        {
          deviceId: "9D:FA:85:EB:D3:00:8B:FF",
          model: "H6601",
          name: "Living Room Strip",
          deviceType: "devices.types.light",
          capabilities: ["devices.capabilities.on_off", "devices.capabilities.segment_color_setting"],
          capabilityDetails: [
            { type: "devices.capabilities.on_off", instance: "powerSwitch" },
            { type: "devices.capabilities.segment_color_setting", instance: "segmentedColorRgb" },
          ],
        },
      ]),
      getState: vi.fn().mockResolvedValue({ power: "on", brightness: 75, transport: "cloud" }),
      control: vi.fn().mockResolvedValue(undefined),
      batch: vi.fn().mockResolvedValue(undefined),
      getScenes: vi.fn().mockResolvedValue(["Party", "Sunrise"]),
      getSceneOptions: vi.fn().mockResolvedValue([
        { name: "Party", value: 3055, instance: "lightScene", type: "devices.capabilities.dynamic_scene" },
      ]),
    };

    const mockLan: any = {
      setFallback: vi.fn(),
      listDevices: vi.fn((...a: any[]) => mockCloud.listDevices(...a)),
      getState: vi.fn((...a: any[]) => mockCloud.getState(...a)),
      control: vi.fn((...a: any[]) => mockCloud.control(...a)),
      getScenes: vi.fn((...a: any[]) => mockCloud.getScenes(...a)),
      getSceneOptions: vi.fn((...a: any[]) => mockCloud.getSceneOptions(...a)),
      getDiscoveredDevices: vi.fn().mockReturnValue([]),
    };

    service = new GoveeService(mockCloud, mockLan, new TokenBucketLimiter(100, 100));
    runner = new AutomationRunner(service);
  });

  it("serves v2 tools, structuredContent, UI resource, redacted config, and prompts over 2026-07-28", async () => {
    const handler = createMcpHandler(() =>
      createServer({ service, automationRunner: runner, standaloneUrl: "http://127.0.0.1:3477/studio" })
    );
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (url, init) => handler.fetch(new Request(url, init)),
    });
    const client = new Client(
      { name: "govee-v2-test", version: "2.0.0" },
      { versionNegotiation: { mode: { pin: "2026-07-28" } } }
    );

    await client.connect(transport);
    try {
      expect(client.getProtocolEra()).toBe("modern");

      const tools = await client.listTools();
      const toolNames = tools.tools.map((t) => t.name);
      expect(toolNames).toContain("govee_open_studio");
      expect(toolNames).toContain("govee_list_devices");
      expect(toolNames).toContain("govee_set_segments");
      expect(toolNames).toContain("govee_set_music_mode");
      expect(toolNames).toContain("govee_set_capability");

      // Valid tool call with structuredContent
      const listRes = await client.callTool({ name: "govee_list_devices", arguments: {} });
      expect(listRes.isError).not.toBe(true);
      expect((listRes.structuredContent as any)?.count).toBe(1);

      // Schema validation rejection (brightness out of bounds)
      const invalidRes = await client.callTool({
        name: "govee_set_brightness",
        arguments: { deviceId: "d1", model: "H6601", percent: 250 },
      });
      expect(invalidRes.isError).toBe(true);

      // UI resource serves self-contained MCP App HTML
      const resources = await client.listResources();
      const uris = resources.resources.map((r) => r.uri);
      expect(uris).toContain(STUDIO_URI);
      expect(uris).toContain("govee://config");
      expect(uris).not.toContain("govee://env");

      const studioRes = await client.readResource({ uri: STUDIO_URI });
      const first = studioRes.contents[0] as any;
      expect(first.mimeType).toBe("text/html;profile=mcp-app");
      expect(typeof first.text).toBe("string");
      expect(first.text.length).toBeGreaterThan(100);
      expect(first.text).not.toContain("https://cdn.tailwindcss.com");

      // Prompts
      const prompts = await client.listPrompts();
      expect(prompts.prompts.some((p) => p.name === "govee_create_scene")).toBe(true);
      const pRes = await client.getPrompt({
        name: "govee_create_scene",
        arguments: { scene_name: "Cozy Night", mood: "relax" },
      });
      expect(pRes.messages[0]?.content.type).toBe("text");
    } finally {
      await client.close();
      await handler.close();
    }
  });

  it("rejects untrusted Host and Origin headers before MCP dispatch", async () => {
    const { app, handler } = createGoveeHttpApp({ service, automationRunner: runner });
    try {
      const badHost = await app.fetch(new Request("http://evil.example/mcp", { method: "POST" }));
      expect(badHost.status).toBe(403);

      const badOrigin = await app.fetch(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: { Origin: "https://evil.example" },
        })
      );
      expect(badOrigin.status).toBe(403);

      const health = await app.fetch(
        new Request("http://127.0.0.1/healthz", { method: "GET", headers: { Host: "127.0.0.1" } })
      );
      expect(health.status).toBe(200);
      expect(health.headers.get("Cache-Control")).toBe("no-store");

      // SEC-002 regression: /api/bootstrap must enforce Host and Origin validation
      const bootstrapBadHost = await app.fetch(
        new Request("http://evil.example/api/bootstrap", { method: "GET" })
      );
      expect(bootstrapBadHost.status).toBe(403);

      const bootstrapBadOrigin = await app.fetch(
        new Request("http://127.0.0.1/api/bootstrap", {
          method: "GET",
          headers: { Host: "127.0.0.1", Origin: "https://evil.example" },
        })
      );
      expect(bootstrapBadOrigin.status).toBe(403);

      const bootstrapOk = await app.fetch(
        new Request("http://127.0.0.1/api/bootstrap", {
          method: "GET",
          headers: { Host: "127.0.0.1" },
        })
      );
      expect(bootstrapOk.status).toBe(200);
      expect(bootstrapOk.headers.get("Cache-Control")).toBe("no-store");

      // ARCH-001: /api/tool standalone control bridge enforces Host/Origin & valid tool names
      const toolBadHost = await app.fetch(
        new Request("http://evil.example/api/tool", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "govee_list_devices", arguments: {} }),
        })
      );
      expect(toolBadHost.status).toBe(403);

      const toolInvalidName = await app.fetch(
        new Request("http://127.0.0.1/api/tool", {
          method: "POST",
          headers: { Host: "127.0.0.1", "Content-Type": "application/json" },
          body: JSON.stringify({ name: "not_allowed", arguments: {} }),
        })
      );
      expect(toolInvalidName.status).toBe(400);

      const toolOk = await app.fetch(
        new Request("http://127.0.0.1/api/tool", {
          method: "POST",
          headers: { Host: "127.0.0.1", "Content-Type": "application/json" },
          body: JSON.stringify({ name: "govee_list_devices", arguments: {} }),
        })
      );
      expect(toolOk.status).toBe(200);
      const toolJson = (await toolOk.json()) as any;
      expect(toolJson?.structuredContent?.count).toBe(1);
    } finally {
      await handler.close();
    }
  });
});
