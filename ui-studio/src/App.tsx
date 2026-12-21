import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  applyDocumentTheme,
  applyHostStyleVariables,
  App as McpApp,
} from "@modelcontextprotocol/ext-apps";
import {
  Activity,
  Clock,
  Layers,
  Lightbulb,
  Maximize2,
  Minimize2,
  Palette,
  Power,
  RefreshCw,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import {
  ActivityEntry,
  BootstrapPayload,
  rgbToHex,
  StudioAutomation,
  StudioCustomScene,
  StudioDevice,
  StudioMetrics,
  StudioRoom,
  StudioTab,
} from "./types";
import { DeviceInspector } from "./components/DeviceInspector";
import { AutomationsTab, MonitorTab, RoomsTab, ScenesTab } from "./components/StudioTabs";

const isInIframe = typeof window !== "undefined" && window.parent !== window;

export default function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [standaloneMode, setStandaloneMode] = useState(false);
  const [displayMode, setDisplayMode] = useState<"inline" | "fullscreen">("inline");
  const [standaloneUrl, setStandaloneUrl] = useState<string | null>(null);
  const [fallbackUrlNotice, setFallbackUrlNotice] = useState<string | null>(null);

  const [tab, setTab] = useState<StudioTab>("devices");
  const [devices, setDevices] = useState<StudioDevice[]>([]);
  const [rooms, setRooms] = useState<StudioRoom[]>([]);
  const [customScenes, setCustomScenes] = useState<StudioCustomScene[]>([]);
  const [automations, setAutomations] = useState<StudioAutomation[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [metrics, setMetrics] = useState<StudioMetrics | null>(null);
  const [config, setConfig] = useState({ dryRun: false, lanEnabled: false, apiConfigured: false, allowlistCount: 0 });
  const [deviceError, setDeviceError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [roomFilter, setRoomFilter] = useState<number | "all">("all");
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ msg: string; isError?: boolean } | null>(null);

  const showToast = useCallback((msg: string, isError = false) => {
    setToast({ msg, isError });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg ? null : cur)), 3200);
  }, []);

  const applyBootstrap = useCallback((data: BootstrapPayload) => {
    setDevices(data.devices || []);
    setRooms(data.rooms || []);
    setCustomScenes(data.customScenes || []);
    setAutomations(data.automations || []);
    setActivity(data.activity || []);
    setMetrics(data.metrics || null);
    if (data.config) setConfig(data.config);
    setDeviceError(data.deviceError || null);
    if (data.standaloneUrl) setStandaloneUrl(data.standaloneUrl);
  }, []);

  const callTool = useCallback(async (name: string, args: Record<string, unknown> = {}) => {
    if (appRef.current) {
      const res = await appRef.current.callServerTool({ name, arguments: args });
      if (res?.isError) {
        const text = (res.content as any[])?.find((c) => c.type === "text")?.text || "Tool error";
        throw new Error(text);
      }
      return res;
    }
    const resp = await fetch("/api/tool", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, arguments: args }),
    });
    const data = await resp.json();
    if (!resp.ok || data?.isError) {
      const text =
        data?.error || (data?.content as any[])?.find((c) => c.type === "text")?.text || `Tool error (${resp.status})`;
      throw new Error(text);
    }
    return data;
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (appRef.current) {
        const res = await appRef.current.callServerTool({ name: "app_get_bootstrap", arguments: {} });
        if (res?.structuredContent) {
          applyBootstrap(res.structuredContent as unknown as BootstrapPayload);
        }
      } else {
        const res = await fetch("/api/bootstrap", { cache: "no-store" });
        if (res.ok) {
          const json = (await res.json()) as BootstrapPayload;
          applyBootstrap(json);
        }
      }
    } catch (err: any) {
      setDeviceError(err?.message || "Failed to refresh Studio data");
    } finally {
      setLoading(false);
    }
  }, [applyBootstrap]);

  useEffect(() => {
    if (!isInIframe) {
      setStandaloneMode(true);
      const onFsChange = () => {
        setDisplayMode(document.fullscreenElement ? "fullscreen" : "inline");
      };
      document.addEventListener("fullscreenchange", onFsChange);
      void refresh();
      return () => document.removeEventListener("fullscreenchange", onFsChange);
    }

    const app = new McpApp(
      { name: "Govee Studio", version: "2.0.0" },
      { availableDisplayModes: ["inline", "fullscreen"] } as any
    );
    appRef.current = app;

    // Register handlers BEFORE connect() so no initial notification is missed
    app.ontoolresult = (result) => {
      const sc = result?.structuredContent as any;
      if (sc?.tab && ["devices", "scenes", "rooms", "automations", "monitor"].includes(sc.tab)) {
        setTab(sc.tab as StudioTab);
      }
      if (sc?.deviceId) {
        setInspectedId(String(sc.deviceId));
      }
      if (sc?.standaloneUrl) {
        setStandaloneUrl(String(sc.standaloneUrl));
      }
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
        document.documentElement.setAttribute("data-theme", ctx.theme);
      }
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
      if ((ctx as any).displayMode) {
        setDisplayMode((ctx as any).displayMode === "fullscreen" ? "fullscreen" : "inline");
      }
    };

    app
      .connect()
      .then(() => {
        setConnected(true);
        const ctx = app.getHostContext();
        if (ctx?.theme) {
          applyDocumentTheme(ctx.theme);
          document.documentElement.setAttribute("data-theme", ctx.theme);
        }
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
        if ((ctx as any)?.displayMode) {
          setDisplayMode((ctx as any).displayMode === "fullscreen" ? "fullscreen" : "inline");
        }
        void refresh();
      })
      .catch(() => {
        setStandaloneMode(true);
        appRef.current = null;
        void refresh();
      });

    return () => {
      appRef.current = null;
    };
  }, [refresh]);

  // Portable fullscreen capability ladder (host requestDisplayMode -> openLink loopback pop-out -> copyable URL)
  const handleToggleFullscreen = async () => {
    setFallbackUrlNotice(null);

    if (standaloneMode && !appRef.current) {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        try {
          await document.documentElement.requestFullscreen();
        } catch (err: any) {
          showToast(err?.message || "Browser fullscreen unavailable", true);
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
      return;
    }

    const app = appRef.current;
    if (!app) return;

    const ctx = app.getHostContext() as any;
    const avail: string[] = ctx?.availableDisplayModes || [];
    const targetMode = displayMode === "fullscreen" ? "inline" : "fullscreen";

    if (avail.includes("fullscreen") && typeof (app as any).requestDisplayMode === "function") {
      try {
        const res = await (app as any).requestDisplayMode({ mode: targetMode });
        const applied = res?.mode === "fullscreen" ? "fullscreen" : "inline";
        setDisplayMode(applied);
        if (applied === targetMode) return;
      } catch {
        // Fall through to pop-out fallback
      }
    }

    if (standaloneUrl) {
      const caps = app.getHostCapabilities() as any;
      if (caps?.openLinks) {
        try {
          const openRes = await app.openLink({ url: standaloneUrl });
          if (!openRes?.isError) return;
        } catch {
          // Fall through to copyable URL
        }
      }
      setFallbackUrlNotice(standaloneUrl);
      return;
    }

    showToast("Host fullscreen unavailable and standalone pop-out URL is not configured.", true);
  };

  const handleAttachContext = async () => {
    const app = appRef.current;
    if (!app) return;
    const target = devices.find((d) => d.deviceId === inspectedId);
    const summary = target
      ? `Focused Govee device: ${target.name || target.deviceId} (${target.model}, id: ${target.deviceId})`
      : `Govee Studio: ${devices.length} device(s), ${rooms.length} room(s), ${automations.length} automation(s)`;
    try {
      await app.updateModelContext({
        content: [
          {
            type: "text",
            text: summary,
            _meta: {
              "com.google.antigravity/ui": { label: target ? target.name || target.model : "Govee Studio" },
            },
          } as any,
        ],
      });
      showToast("Attached context to next message");
    } catch (err: any) {
      showToast(err?.message || "Could not attach context", true);
    }
  };

  const handleAskDesigner = async () => {
    const app = appRef.current;
    if (!app) return;
    try {
      await app.sendMessage({
        role: "user",
        content: [
          {
            type: "text",
            text: "Use govee_list_devices and suggest a cohesive evening lighting palette across my Govee lights.",
          },
        ],
      });
    } catch (err: any) {
      showToast(err?.message || "Messaging unavailable on this view", true);
    }
  };

  const patchDeviceState = (deviceId: string, patch: Record<string, unknown>) => {
    setDevices((prev) =>
      prev.map((d) =>
        d.deviceId === deviceId ? { ...d, cachedState: { ...(d.cachedState || {}), ...patch } } : d
      )
    );
  };

  const togglePower = async (device: StudioDevice) => {
    const isOn = device.cachedState?.power === "on";
    try {
      await callTool("govee_set_power", { deviceId: device.deviceId, model: device.model, on: !isOn });
      patchDeviceState(device.deviceId, { power: !isOn ? "on" : "off" });
      showToast(`${device.name || device.deviceId} turned ${!isOn ? "on" : "off"}`);
    } catch (e: any) {
      showToast(e.message || "Power toggle failed", true);
    }
  };

  const filteredDevices = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const room = roomFilter === "all" ? null : rooms.find((r) => r.id === roomFilter);
    return devices.filter((d) => {
      if (room && !room.deviceIds.includes(d.deviceId)) return false;
      if (!needle) return true;
      return (
        (d.name || "").toLowerCase().includes(needle) ||
        d.deviceId.toLowerCase().includes(needle) ||
        d.model.toLowerCase().includes(needle)
      );
    });
  }, [devices, rooms, roomFilter, search]);

  const inspectedDevice = devices.find((d) => d.deviceId === inspectedId) || null;
  const hostCaps = appRef.current?.getHostCapabilities() as any;

  return (
    <div className="studio-shell">
      <header className="studio-header">
        <div className="brand">
          <div className="brand-mark">
            <Lightbulb size={18} />
          </div>
          <div>
            <div className="brand-title">Govee Studio</div>
            <div className="brand-sub">MCP v2 • {connected ? "Connected" : standaloneMode ? "Standalone" : "Connecting…"}</div>
          </div>
        </div>

        <div className="header-actions">
          {config.dryRun ? (
            <span className="badge dry-run">DRY RUN</span>
          ) : (
            <span className="badge live">LIVE</span>
          )}
          {config.lanEnabled && <span className="badge lan">LAN + CLOUD</span>}

          {hostCaps?.updateModelContext && (
            <button className="btn" onClick={() => void handleAttachContext()} title="Attach current device context">
              Attach
            </button>
          )}
          {hostCaps?.message && (
            <button className="btn" onClick={() => void handleAskDesigner()} title="Ask AI Lighting Designer">
              <Send size={13} /> Design
            </button>
          )}
          <button className="btn" onClick={() => void refresh()} disabled={loading} aria-label="Refresh Studio">
            <RefreshCw size={13} /> Refresh
          </button>
          <button
            className="btn icon-only"
            onClick={() => void handleToggleFullscreen()}
            aria-label={displayMode === "fullscreen" ? "Exit fullscreen" : "Toggle fullscreen"}
            title={displayMode === "fullscreen" ? "Exit fullscreen" : "Toggle fullscreen / Open in browser"}
          >
            {displayMode === "fullscreen" ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </header>

      <nav className="tabs-bar" role="tablist">
        {(
          [
            { id: "devices", label: "Devices & RGBIC", icon: Lightbulb },
            { id: "scenes", label: "Scenes & Music", icon: Palette },
            { id: "rooms", label: "Rooms & Sync", icon: Layers },
            { id: "automations", label: "Automations", icon: Clock },
            { id: "monitor", label: "Telemetry", icon: Activity },
          ] as Array<{ id: StudioTab; label: string; icon: any }>
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={`tab-btn ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
      </nav>

      <main className="studio-main">
        {fallbackUrlNotice && (
          <div className="banner">
            <span>Open Govee Studio fullscreen in your browser:</span>
            <code style={{ userSelect: "all" }}>{fallbackUrlNotice}</code>
          </div>
        )}

        {deviceError && (
          <div className="banner error">
            <span>{deviceError}</span>
            <button className="btn" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}

        {tab === "devices" && (
          <>
            <div className="toolbar">
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  className="search-input"
                  placeholder="Search devices or models…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="pill-group">
                  <button className={`pill ${roomFilter === "all" ? "active" : ""}`} onClick={() => setRoomFilter("all")}>
                    All ({devices.length})
                  </button>
                  {rooms.map((r) => (
                    <button
                      key={r.id}
                      className={`pill ${roomFilter === r.id ? "active" : ""}`}
                      onClick={() => setRoomFilter(r.id)}
                    >
                      {r.icon || "🏠"} {r.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {loading && devices.length === 0 ? (
              <div className="empty-state">Loading Govee devices…</div>
            ) : filteredDevices.length === 0 ? (
              <div className="empty-state">
                No devices found. Check <code>GOVEE_API_KEY</code> and <code>GOVEE_ALLOWLIST</code>.
              </div>
            ) : (
              <div className="grid-devices">
                {filteredDevices.map((d) => {
                  const isOn = d.cachedState?.power === "on";
                  const glowColor = d.cachedState?.color ? rgbToHex(d.cachedState.color) : "#3b82f6";
                  const hasRgbic = (d.capabilityDetails || []).some((c) => c.instance === "segmentedColorRgb");

                  return (
                    <div key={d.deviceId} className={`card device-card ${isOn ? "is-on" : ""}`}>
                      {isOn && <div className="device-glow" style={{ background: glowColor }} />}
                      <div className="device-top">
                        <div>
                          <h3 className="device-name">{d.name || d.deviceId}</h3>
                          <div className="device-meta">
                            <span>{d.model}</span>
                            {hasRgbic && <span className="badge">RGBIC</span>}
                            {d.lanAvailable && <span className="badge lan">LAN</span>}
                          </div>
                        </div>
                        <button
                          className={`power-btn ${isOn ? "on" : ""}`}
                          onClick={() => void togglePower(d)}
                          aria-label={`Toggle power for ${d.name || d.deviceId}`}
                        >
                          <Power size={15} />
                        </button>
                      </div>

                      <div className="slider-row">
                        <div className="slider-label">
                          <span>Brightness</span>
                          <span>{d.cachedState?.brightness ?? "—"}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={d.cachedState?.brightness ?? 50}
                          onChange={(e) => patchDeviceState(d.deviceId, { brightness: Number(e.target.value) })}
                          onMouseUp={(e) => {
                            const val = Number((e.target as HTMLInputElement).value);
                            void callTool("govee_set_brightness", {
                              deviceId: d.deviceId,
                              model: d.model,
                              percent: val,
                            }).catch((err: any) => showToast(err.message, true));
                          }}
                        />
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                        <button className="btn" onClick={() => setInspectedId(d.deviceId)}>
                          <SlidersHorizontal size={12} /> Inspect &amp; Paint
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {inspectedDevice && (
              <DeviceInspector
                device={inspectedDevice}
                onClose={() => setInspectedId(null)}
                onCallTool={callTool}
                onToast={showToast}
                onStatePatch={patchDeviceState}
              />
            )}
          </>
        )}

        {tab === "scenes" && (
          <ScenesTab
            devices={devices}
            customScenes={customScenes}
            onCallTool={callTool}
            onToast={showToast}
            onRefresh={refresh}
          />
        )}

        {tab === "rooms" && (
          <RoomsTab
            devices={devices}
            rooms={rooms}
            onCallTool={callTool}
            onToast={showToast}
            onRefresh={refresh}
          />
        )}

        {tab === "automations" && (
          <AutomationsTab
            devices={devices}
            automations={automations}
            onCallTool={callTool}
            onToast={showToast}
            onRefresh={refresh}
          />
        )}

        {tab === "monitor" && <MonitorTab metrics={metrics} activity={activity} />}
      </main>

      {toast && <div className={`toast ${toast.isError ? "error" : ""}`}>{toast.msg}</div>}
    </div>
  );
}
