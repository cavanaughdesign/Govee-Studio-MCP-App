import React, { useEffect, useState } from "react";
import { Play, Plus, Trash2, Check, Layers, Activity } from "lucide-react";
import {
  ActivityEntry,
  hexToRgb,
  SceneOption,
  StudioAutomation,
  StudioCustomScene,
  StudioDevice,
  StudioMetrics,
  StudioRoom,
} from "../types";

interface CommonProps {
  devices: StudioDevice[];
  onCallTool: (name: string, args: Record<string, unknown>) => Promise<any>;
  onToast: (msg: string, isError?: boolean) => void;
  onRefresh: () => Promise<void>;
}

/* ==================== SCENES & MUSIC LAB ==================== */
export const ScenesTab: React.FC<CommonProps & { customScenes: StudioCustomScene[] }> = ({
  devices,
  customScenes,
  onCallTool,
  onToast,
}) => {
  const [selectedId, setSelectedId] = useState(devices[0]?.deviceId || "");
  const [scenes, setScenes] = useState<SceneOption[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);

  const activeDevice = devices.find((d) => d.deviceId === selectedId) || devices[0];

  useEffect(() => {
    if (!activeDevice) return;
    let cancelled = false;
    setLoading(true);
    void onCallTool("govee_list_scenes", { deviceId: activeDevice.deviceId, model: activeDevice.model })
      .then((res) => {
        if (cancelled) return;
        const list = (res?.structuredContent?.scenes || []) as SceneOption[];
        setScenes(list);
      })
      .catch(() => {
        if (!cancelled) setScenes([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDevice?.deviceId, activeDevice?.model]);

  const filtered = scenes.filter((s) => s.name.toLowerCase().includes(filter.toLowerCase()));

  const applyScene = async (s: SceneOption) => {
    if (!activeDevice) return;
    try {
      await onCallTool("govee_set_scene", {
        deviceId: activeDevice.deviceId,
        model: activeDevice.model,
        scene: s.name,
        instance: s.instance,
      });
      onToast(`Applied "${s.name}" to ${activeDevice.name || activeDevice.deviceId}`);
    } catch (e: any) {
      onToast(e.message || "Failed to apply scene", true);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            className="select-input"
            value={activeDevice?.deviceId || ""}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.name || d.deviceId} ({d.model})
              </option>
            ))}
          </select>
          <input
            className="search-input"
            placeholder="Filter scenes..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <span className="badge">{filtered.length} scenes</span>
      </div>

      {loading ? (
        <div className="empty-state">Loading scenes for {activeDevice?.name || activeDevice?.deviceId}…</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">No scenes matched for this device.</div>
      ) : (
        <div className="scene-grid">
          {filtered.map((s) => (
            <button key={`${s.instance}-${s.name}`} className="scene-tile" onClick={() => void applyScene(s)}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{s.name}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>{s.instance}</div>
            </button>
          ))}
        </div>
      )}

      {customScenes.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <h4 style={{ fontSize: 13, marginBottom: 8 }}>Saved Custom Scenes</h4>
          <div className="scene-grid">
            {customScenes.map((cs) => (
              <div key={cs.id} className="scene-tile">
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  {cs.icon || "✨"} {cs.name}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
                  {cs.description || "Custom multi-device scene"}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== ROOMS & GROUP SYNC ==================== */
export const RoomsTab: React.FC<CommonProps & { rooms: StudioRoom[] }> = ({
  devices,
  rooms,
  onCallTool,
  onToast,
  onRefresh,
}) => {
  const [name, setName] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [groupColor, setGroupColor] = useState("#ffb347");
  const [groupBri, setGroupBri] = useState(70);

  const toggleId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const createRoom = async () => {
    if (!name.trim() || selectedIds.size === 0) {
      onToast("Enter a room name and select at least one device", true);
      return;
    }
    try {
      await onCallTool("app_save_room", {
        name: name.trim(),
        icon: "🏠",
        deviceIds: Array.from(selectedIds),
      });
      setName("");
      setSelectedIds(new Set());
      await onRefresh();
      onToast("Room saved");
    } catch (e: any) {
      onToast(e.message || "Failed to save room", true);
    }
  };

  const deleteRoom = async (id: number) => {
    try {
      await onCallTool("app_delete_room", { id });
      await onRefresh();
      onToast("Room deleted");
    } catch (e: any) {
      onToast(e.message || "Failed to delete room", true);
    }
  };

  const applyRoomBatch = async (room: StudioRoom, power?: "on" | "off") => {
    const targets = devices.filter((d) => room.deviceIds.includes(d.deviceId));
    if (targets.length === 0) {
      onToast("No allowed devices in this room", true);
      return;
    }
    const items = power
      ? targets.map((d) => ({ deviceId: d.deviceId, model: d.model, cmd: { name: "turn", value: power } }))
      : targets.flatMap((d) => [
          { deviceId: d.deviceId, model: d.model, cmd: { name: "brightness", value: groupBri } },
          { deviceId: d.deviceId, model: d.model, cmd: { name: "color", value: hexToRgb(groupColor) } },
        ]);
    try {
      await onCallTool("govee_batch", { items });
      onToast(power ? `Turned ${power} '${room.name}'` : `Synced '${room.name}' (${groupBri}%, ${groupColor})`);
    } catch (e: any) {
      onToast(e.message || "Room command failed", true);
    }
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
          <Layers size={14} /> Group Sync Preset
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
            Brightness: <strong>{groupBri}%</strong>
            <input type="range" min={0} max={100} value={groupBri} onChange={(e) => setGroupBri(Number(e.target.value))} style={{ width: 140 }} />
          </label>
          <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
            Color
            <input type="color" value={groupColor} onChange={(e) => setGroupColor(e.target.value)} style={{ width: 34, height: 28, border: "none", background: "transparent" }} />
          </label>
        </div>
      </div>

      <div className="grid-devices">
        {rooms.map((room) => (
          <div key={room.id} className="card">
            <div className="device-top">
              <div>
                <h3 className="device-name">
                  {room.icon || "🏠"} {room.name}
                </h3>
                <div className="device-meta">{room.deviceIds.length} device(s)</div>
              </div>
              <button className="btn danger icon-only" onClick={() => void deleteRoom(room.id)} aria-label={`Delete ${room.name}`}>
                <Trash2 size={14} />
              </button>
            </div>
            <div style={{ display: "flex", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
              <button className="btn primary" onClick={() => void applyRoomBatch(room, "on")}>
                All On
              </button>
              <button className="btn" onClick={() => void applyRoomBatch(room, "off")}>
                All Off
              </button>
              <button className="btn" onClick={() => void applyRoomBatch(room)}>
                Sync Preset
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
          <Plus size={14} /> Create Room
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input
            className="text-input"
            placeholder="Room name (e.g., Living Room)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            style={{ flex: 1, minWidth: 180 }}
          />
          <button className="btn primary" onClick={() => void createRoom()}>
            Save Room
          </button>
        </div>
        <div className="pill-group">
          {devices.map((d) => {
            const active = selectedIds.has(d.deviceId);
            return (
              <button key={d.deviceId} className={`pill ${active ? "active" : ""}`} onClick={() => toggleId(d.deviceId)}>
                {active ? <Check size={11} style={{ marginRight: 3 }} /> : null}
                {d.name || d.deviceId}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/* ==================== AUTOMATIONS ==================== */
export const AutomationsTab: React.FC<CommonProps & { automations: StudioAutomation[] }> = ({
  devices,
  automations,
  onCallTool,
  onToast,
  onRefresh,
}) => {
  const [name, setName] = useState("");
  const [time, setTime] = useState("07:00");
  const [actionType, setActionType] = useState<"on" | "off">("on");
  const [targetId, setTargetId] = useState(devices[0]?.deviceId || "");

  const createAutomation = async () => {
    const dev = devices.find((d) => d.deviceId === targetId) || devices[0];
    if (!name.trim() || !dev) {
      onToast("Enter a name and choose a target device", true);
      return;
    }
    try {
      await onCallTool("app_save_automation", {
        name: name.trim(),
        triggerType: "schedule",
        trigger: { type: "schedule", time, days: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] },
        actions: [{ device_id: dev.deviceId, model: dev.model, cmd: { name: "turn", value: actionType } }],
        enabled: true,
      });
      setName("");
      await onRefresh();
      onToast("Automation created");
    } catch (e: any) {
      onToast(e.message || "Failed to create automation", true);
    }
  };

  const toggle = async (a: StudioAutomation) => {
    try {
      await onCallTool("app_toggle_automation", { id: a.id, enabled: !a.enabled });
      await onRefresh();
    } catch (e: any) {
      onToast(e.message || "Failed to toggle automation", true);
    }
  };

  const runNow = async (a: StudioAutomation) => {
    try {
      const res = await onCallTool("app_run_automation", { id: a.id });
      const st = res?.structuredContent?.status || "done";
      onToast(`Automation '${a.name}': ${st}`);
      await onRefresh();
    } catch (e: any) {
      onToast(e.message || "Run failed", true);
    }
  };

  const remove = async (id: number) => {
    try {
      await onCallTool("app_delete_automation", { id });
      await onRefresh();
      onToast("Automation deleted");
    } catch (e: any) {
      onToast(e.message || "Delete failed", true);
    }
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="card">
        <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 10 }}>New Scheduled Automation</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input className="text-input" placeholder="Routine name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 160 }} />
          <input className="text-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          <select className="select-input" value={actionType} onChange={(e) => setActionType(e.target.value as "on" | "off")}>
            <option value="on">Turn On</option>
            <option value="off">Turn Off</option>
          </select>
          <select className="select-input" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.name || d.deviceId}
              </option>
            ))}
          </select>
          <button className="btn primary" onClick={() => void createAutomation()}>
            <Plus size={14} /> Add
          </button>
        </div>
      </div>

      {automations.length === 0 ? (
        <div className="empty-state">No automations configured yet.</div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {automations.map((a) => (
            <div key={a.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{a.name}</div>
                <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 2 }}>
                  {a.triggerType} {a.trigger?.time ? `at ${String(a.trigger.time)}` : ""} • {a.actions.length} action(s)
                  {a.lastRun ? ` • last run ${new Date(a.lastRun).toLocaleTimeString()}` : ""}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className={`btn ${a.enabled ? "primary" : ""}`} onClick={() => void toggle(a)}>
                  {a.enabled ? "Enabled" : "Paused"}
                </button>
                <button className="btn" onClick={() => void runNow(a)}>
                  <Play size={12} /> Run
                </button>
                <button className="btn danger icon-only" onClick={() => void remove(a.id)} aria-label={`Delete ${a.name}`}>
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/* ==================== TELEMETRY & MONITOR ==================== */
export const MonitorTab: React.FC<{ metrics: StudioMetrics | null; activity: ActivityEntry[] }> = ({ metrics, activity }) => {
  return (
    <div>
      {metrics && (
        <div className="stat-grid">
          <div className="card">
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Uptime</div>
            <div className="stat-value">{metrics.uptimeSeconds}s</div>
          </div>
          <div className="card">
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Memory (RSS)</div>
            <div className="stat-value">{metrics.memory.rssMb} MB</div>
          </div>
          <div className="card">
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Rate Bucket</div>
            <div className="stat-value">
              {metrics.limiter.tokens}/{metrics.limiter.capacity}
            </div>
          </div>
          <div className="card">
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>LAN Discovered</div>
            <div className="stat-value">{metrics.lanDiscoveredCount}</div>
          </div>
        </div>
      )}

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13, marginBottom: 10 }}>
          <Activity size={14} /> Recent Activity Log
        </div>
        {activity.length === 0 ? (
          <div className="empty-state" style={{ padding: 20 }}>
            No activity recorded yet.
          </div>
        ) : (
          <div className="log-list">
            {activity.map((entry) => (
              <div key={entry.id} className="log-item">
                <span>
                  <strong>{entry.action}</strong> • {entry.entity_type}:{entry.entity_id}
                </span>
                <span style={{ color: "var(--text-muted)" }}>{new Date(entry.timestamp).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
