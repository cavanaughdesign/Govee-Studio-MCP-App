export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface CapabilityOption {
  name: string;
  value: unknown;
}

export interface DeviceCapability {
  type: string;
  instance: string;
  parameters?: {
    dataType?: string;
    unit?: string;
    range?: { min: number; max: number; precision?: number };
    options?: CapabilityOption[];
    fields?: Array<{
      fieldName: string;
      dataType: string;
      required?: boolean;
      range?: { min: number; max: number };
      options?: CapabilityOption[];
    }>;
  };
}

export interface DeviceState {
  power?: "on" | "off";
  brightness?: number;
  color?: RgbColor;
  colorTem?: number;
  scene?: string;
  online?: boolean;
  toggles?: Record<string, boolean>;
  transport?: string;
}

export interface StudioDevice {
  deviceId: string;
  model: string;
  name?: string;
  deviceType?: string;
  capabilities?: string[];
  capabilityDetails?: DeviceCapability[];
  lanAvailable?: boolean;
  lanIp?: string;
  cachedState?: DeviceState | null;
}

export interface StudioRoom {
  id: number;
  name: string;
  description: string | null;
  icon: string | null;
  deviceIds: string[];
}

export interface StudioCustomScene {
  id: number;
  name: string;
  description: string | null;
  roomId?: number | null;
  icon: string | null;
  settings: Record<string, unknown>;
}

export interface StudioAutomation {
  id: number;
  name: string;
  description: string | null;
  triggerType: string;
  trigger: Record<string, unknown>;
  actions: Array<Record<string, unknown>>;
  enabled: boolean;
  lastRun?: string | null;
}

export interface ActivityEntry {
  id: number;
  action: string;
  entity_type: string;
  entity_id: string;
  details: string | null;
  timestamp: string;
}

export interface StudioMetrics {
  uptimeSeconds: number;
  pid: number;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
  allowlistCount: number;
  lastDevicesFetch: string | null;
  lastDevicesCount: number;
  limiter: {
    capacity: number;
    tokens: number;
    refillRatePerSec: number;
    totalAcquired: number;
    totalWaitedMs: number;
  };
  dryRun: boolean;
  lanEnabled: boolean;
  lanDiscoveredCount: number;
  generatedAt: string;
}

export interface SceneOption {
  name: string;
  value: unknown;
  instance: "lightScene" | "diyScene" | "snapshot";
}

export interface BootstrapPayload {
  devices: StudioDevice[];
  deviceError?: string | null;
  rooms: StudioRoom[];
  customScenes: StudioCustomScene[];
  automations: StudioAutomation[];
  activity: ActivityEntry[];
  metrics: StudioMetrics;
  config: {
    dryRun: boolean;
    lanEnabled: boolean;
    apiConfigured: boolean;
    allowlistCount: number;
  };
  standaloneUrl: string | null;
}

export type StudioTab = "devices" | "scenes" | "rooms" | "automations" | "monitor";

export function rgbToHex(c?: RgbColor | null): string {
  if (!c) return "#ffb347";
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((ch) => ch + ch).join("") : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 255, g: 255, b: 255 };
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

export function kelvinToPreviewHex(k: number): string {
  if (k <= 2400) return "#ff9f43";
  if (k <= 3200) return "#ffd28a";
  if (k <= 4500) return "#fff2dc";
  if (k <= 6000) return "#f4f8ff";
  return "#cfe3ff";
}

export function interpolateColor(a: RgbColor, b: RgbColor, t: number): RgbColor {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  };
}
