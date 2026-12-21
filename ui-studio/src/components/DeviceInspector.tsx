import React, { useMemo, useState } from "react";
import { Palette, Sliders, Sparkles, X, Radio } from "lucide-react";
import {
  hexToRgb,
  interpolateColor,
  kelvinToPreviewHex,
  rgbToHex,
  RgbColor,
  StudioDevice,
} from "../types";

const COLOR_PRESETS = [
  "#ff4d4f",
  "#ff8c1a",
  "#ffd43b",
  "#2ecc71",
  "#00d2d3",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#fff2dc",
  "#f4f8ff",
];

const GRADIENT_PRESETS: Array<{ name: string; start: string; end: string }> = [
  { name: "Aurora", start: "#00f5a0", end: "#00d9f5" },
  { name: "Sunset", start: "#ff512f", end: "#f09819" },
  { name: "Cyberpunk", start: "#ff00cc", end: "#333399" },
  { name: "Ocean", start: "#2193b0", end: "#6dd5ed" },
  { name: "Cozy", start: "#ff9a44", end: "#fc6076" },
];

interface Props {
  device: StudioDevice;
  onClose: () => void;
  onCallTool: (name: string, args: Record<string, unknown>) => Promise<any>;
  onToast: (msg: string, isError?: boolean) => void;
  onStatePatch: (deviceId: string, patch: Record<string, unknown>) => void;
}

export const DeviceInspector: React.FC<Props> = ({
  device,
  onClose,
  onCallTool,
  onToast,
  onStatePatch,
}) => {
  const caps = device.capabilityDetails ?? [];
  const segCap = caps.find((c) => c.instance === "segmentedColorRgb");
  const segCount = useMemo(() => {
    const segField = segCap?.parameters?.fields?.find((f) => f.fieldName === "segment");
    return segField?.options?.length || (segCap ? 15 : 0);
  }, [segCap]);

  const toggleCaps = caps.filter((c) => c.type === "devices.capabilities.toggle");
  const workModeCap = caps.find((c) => c.instance === "workMode" || c.type === "device.capabilities.work_mode");
  const musicCap = caps.find((c) => c.instance === "musicMode");

  const [colorHex, setColorHex] = useState(rgbToHex(device.cachedState?.color));
  const [kelvin, setKelvin] = useState(device.cachedState?.colorTem || 3200);
  const [brightness, setBrightness] = useState(device.cachedState?.brightness ?? 80);

  // Segment painter state
  const [selectedSegs, setSelectedSegs] = useState<Set<number>>(() => new Set([0, 1, 2]));
  const [segColors, setSegColors] = useState<string[]>(() =>
    Array.from({ length: Math.max(segCount, 15) }, (_, i) => (i % 2 === 0 ? "#3b82f6" : "#8b5cf6"))
  );
  const [paintHex, setPaintHex] = useState("#ec4899");
  const [gradStart, setGradStart] = useState("#ff512f");
  const [gradEnd, setGradEnd] = useState("#6366f1");

  // Music mode state
  const [musicModeVal, setMusicModeVal] = useState(5);
  const [sensitivity, setSensitivity] = useState(65);
  const [autoColor, setAutoColor] = useState(true);

  const toggleSegment = (idx: number) => {
    setSelectedSegs((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const applyColor = async (hex: string) => {
    setColorHex(hex);
    const rgb = hexToRgb(hex);
    try {
      await onCallTool("govee_set_color", { deviceId: device.deviceId, model: device.model, ...rgb });
      onStatePatch(device.deviceId, { color: rgb, colorTem: undefined });
      onToast(`Set ${device.name || device.deviceId} to ${hex}`);
    } catch (e: any) {
      onToast(e.message || "Failed to set color", true);
    }
  };

  const applyKelvin = async (val: number) => {
    setKelvin(val);
    try {
      await onCallTool("govee_set_color_temp", { deviceId: device.deviceId, model: device.model, kelvin: val });
      onStatePatch(device.deviceId, { colorTem: val });
      onToast(`Set color temperature to ${val}K`);
    } catch (e: any) {
      onToast(e.message || "Failed to set Kelvin", true);
    }
  };

  const applyBrightness = async (val: number) => {
    setBrightness(val);
    try {
      await onCallTool("govee_set_brightness", { deviceId: device.deviceId, model: device.model, percent: val });
      onStatePatch(device.deviceId, { brightness: val });
    } catch (e: any) {
      onToast(e.message || "Failed to set brightness", true);
    }
  };

  const paintSelectedSegments = async () => {
    const indices = Array.from(selectedSegs).sort((a, b) => a - b);
    if (indices.length === 0) {
      onToast("Select at least one segment", true);
      return;
    }
    const rgb = hexToRgb(paintHex);
    try {
      await onCallTool("govee_set_segments", {
        deviceId: device.deviceId,
        model: device.model,
        segments: indices,
        color: rgb,
      });
      setSegColors((prev) => prev.map((c, idx) => (selectedSegs.has(idx) ? paintHex : c)));
      onToast(`Painted ${indices.length} segment(s) ${paintHex}`);
    } catch (e: any) {
      onToast(e.message || "Failed to paint segments", true);
    }
  };

  const applyGradient = async (startHex: string, endHex: string) => {
    setGradStart(startHex);
    setGradEnd(endHex);
    const total = Math.max(segCount, 15);
    const a: RgbColor = hexToRgb(startHex);
    const b: RgbColor = hexToRgb(endHex);
    const updated = Array.from({ length: total }, (_, i) =>
      rgbToHex(interpolateColor(a, b, total > 1 ? i / (total - 1) : 0))
    );
    setSegColors(updated);

    const items = updated.map((hex, idx) => ({
      deviceId: device.deviceId,
      model: device.model,
      cmd: { name: "segmentColor", value: { segments: [idx], color: hexToRgb(hex) } },
    }));
    try {
      await onCallTool("govee_batch", { items });
      onToast(`Applied gradient across ${total} segments`);
    } catch (e: any) {
      onToast(e.message || "Gradient failed", true);
    }
  };

  const applyToggle = async (instance: string, current: boolean) => {
    const nextVal = current ? 0 : 1;
    try {
      await onCallTool("govee_set_capability", {
        deviceId: device.deviceId,
        model: device.model,
        type: "devices.capabilities.toggle",
        instance,
        value: nextVal,
      });
      onStatePatch(device.deviceId, {
        toggles: { ...(device.cachedState?.toggles || {}), [instance]: !current },
      });
      onToast(`${instance} ${nextVal ? "enabled" : "disabled"}`);
    } catch (e: any) {
      onToast(e.message || "Toggle failed", true);
    }
  };

  const applyMusicMode = async () => {
    try {
      await onCallTool("govee_set_music_mode", {
        deviceId: device.deviceId,
        model: device.model,
        musicMode: musicModeVal,
        sensitivity,
        autoColor,
        color: hexToRgb(paintHex),
      });
      onToast("Music mode updated");
    } catch (e: any) {
      onToast(e.message || "Music mode failed", true);
    }
  };

  return (
    <div className="inspector-panel">
      <div className="toolbar" style={{ marginBottom: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            {device.name || device.deviceId}{" "}
            <span className="badge" style={{ marginLeft: 6 }}>
              {device.model}
            </span>
          </h3>
          <div style={{ fontSize: 11.5, color: "var(--text-muted)", marginTop: 3 }}>
            {device.deviceId} {device.deviceType ? `• ${device.deviceType.replace("devices.types.", "")}` : ""}
          </div>
        </div>
        <button className="btn icon-only" onClick={onClose} aria-label="Close inspector">
          <X size={15} />
        </button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
        {/* Core Color & White Balance */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 10 }}>
            <Palette size={14} /> Color &amp; Brightness
          </div>

          <div className="slider-row" style={{ marginTop: 0 }}>
            <div className="slider-label">
              <span>Brightness</span>
              <span>{brightness}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={brightness}
              onChange={(e) => setBrightness(Number(e.target.value))}
              onMouseUp={() => void applyBrightness(brightness)}
              onTouchEnd={() => void applyBrightness(brightness)}
            />
          </div>

          <div className="slider-row">
            <div className="slider-label">
              <span>Color Temperature</span>
              <span style={{ color: kelvinToPreviewHex(kelvin) }}>{kelvin}K</span>
            </div>
            <input
              type="range"
              className="kelvin-slider"
              min={2000}
              max={9000}
              step={100}
              value={kelvin}
              onChange={(e) => setKelvin(Number(e.target.value))}
              onMouseUp={() => void applyKelvin(kelvin)}
              onTouchEnd={() => void applyKelvin(kelvin)}
            />
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12 }}>
            <input
              type="color"
              value={colorHex}
              onChange={(e) => void applyColor(e.target.value)}
              style={{ width: 38, height: 32, border: "none", background: "transparent", cursor: "pointer" }}
              aria-label="Pick RGB color"
            />
            <input
              className="text-input"
              value={colorHex}
              onChange={(e) => setColorHex(e.target.value)}
              onBlur={() => /^#?[0-9a-fA-F]{6}$/.test(colorHex) && void applyColor(colorHex)}
              style={{ width: 92 }}
            />
          </div>

          <div className="swatch-row">
            {COLOR_PRESETS.map((hex) => (
              <button
                key={hex}
                className="swatch"
                style={{ background: hex }}
                onClick={() => void applyColor(hex)}
                aria-label={`Apply color ${hex}`}
              />
            ))}
          </div>
        </div>

        {/* Toggle & Appliance Capabilities */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 10 }}>
            <Sliders size={14} /> Capabilities &amp; Toggles
          </div>

          {toggleCaps.length === 0 && !workModeCap && !musicCap ? (
            <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0 }}>
              Standard power, brightness, RGB, and Kelvin controls available.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {toggleCaps.map((tc) => {
                const isOn = Boolean(device.cachedState?.toggles?.[tc.instance]);
                return (
                  <div key={tc.instance} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12.5 }}>{tc.instance}</span>
                    <button
                      className={`btn ${isOn ? "primary" : ""}`}
                      onClick={() => void applyToggle(tc.instance, isOn)}
                    >
                      {isOn ? "On" : "Off"}
                    </button>
                  </div>
                );
              })}

              {musicCap && (
                <div style={{ borderTop: "1px solid var(--border-secondary)", paddingTop: 10, marginTop: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                    <Radio size={13} /> Music Mode
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      className="select-input"
                      value={musicModeVal}
                      onChange={(e) => setMusicModeVal(Number(e.target.value))}
                    >
                      <option value={5}>Energic</option>
                      <option value={3}>Rhythm</option>
                      <option value={6}>Spectrum</option>
                      <option value={4}>Rolling</option>
                    </select>
                    <label style={{ fontSize: 11.5, display: "flex", alignItems: "center", gap: 4 }}>
                      <input type="checkbox" checked={autoColor} onChange={(e) => setAutoColor(e.target.checked)} />
                      Auto color
                    </label>
                    <button className="btn primary" onClick={() => void applyMusicMode()}>
                      Apply
                    </button>
                  </div>
                  <div className="slider-row">
                    <div className="slider-label">
                      <span>Sensitivity</span>
                      <span>{sensitivity}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={sensitivity}
                      onChange={(e) => setSensitivity(Number(e.target.value))}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* RGBIC Segment Painter */}
      {segCount > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="toolbar" style={{ marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 12.5 }}>
              <Sparkles size={14} /> RGBIC Segment Painter ({segCount} zones)
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button
                className="btn"
                onClick={() => setSelectedSegs(new Set(Array.from({ length: segCount }, (_, i) => i)))}
              >
                All
              </button>
              <button className="btn" onClick={() => setSelectedSegs(new Set())}>
                Clear
              </button>
              <input
                type="color"
                value={paintHex}
                onChange={(e) => setPaintHex(e.target.value)}
                style={{ width: 30, height: 28, border: "none", background: "transparent", cursor: "pointer" }}
              />
              <button className="btn primary" onClick={() => void paintSelectedSegments()}>
                Paint Selected ({selectedSegs.size})
              </button>
            </div>
          </div>

          <div className="segment-strip">
            {Array.from({ length: segCount }, (_, idx) => (
              <button
                key={idx}
                className={`segment-cell ${selectedSegs.has(idx) ? "selected" : ""}`}
                style={{ background: segColors[idx] || "#334155" }}
                onClick={() => toggleSegment(idx)}
                title={`Segment ${idx}`}
              >
                {idx}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 10 }}>
            <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>Gradient:</span>
            <input type="color" value={gradStart} onChange={(e) => setGradStart(e.target.value)} style={{ width: 28, height: 24, border: "none", background: "transparent" }} />
            <span style={{ fontSize: 11 }}>→</span>
            <input type="color" value={gradEnd} onChange={(e) => setGradEnd(e.target.value)} style={{ width: 28, height: 24, border: "none", background: "transparent" }} />
            <button className="btn" onClick={() => void applyGradient(gradStart, gradEnd)}>
              Apply Gradient
            </button>
            {GRADIENT_PRESETS.map((p) => (
              <button
                key={p.name}
                className="pill"
                style={{ background: `linear-gradient(90deg, ${p.start}, ${p.end})`, color: "#fff", borderColor: "transparent" }}
                onClick={() => void applyGradient(p.start, p.end)}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
