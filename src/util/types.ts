/**
 * RGB color representation with values ranging from 0-255.
 */
export interface RgbColor {
  /** Red channel (0-255) */
  r: number;
  /** Green channel (0-255) */
  g: number;
  /** Blue channel (0-255) */
  b: number;
}

/**
 * Capability option for ENUM parameters from Govee OpenAPI v1.
 */
export interface CapabilityOption {
  name: string;
  value: unknown;
}

/**
 * Numeric range specification for INTEGER parameters.
 */
export interface CapabilityRange {
  min: number;
  max: number;
  precision?: number;
}

/**
 * Field specification for STRUCT parameters.
 */
export interface CapabilityField {
  fieldName: string;
  dataType: string;
  required?: boolean;
  unit?: string;
  range?: CapabilityRange;
  options?: CapabilityOption[];
  elementRange?: CapabilityRange;
}

/**
 * Parameter schema attached to a Govee capability.
 */
export interface CapabilityParameters {
  dataType: "ENUM" | "INTEGER" | "STRUCT" | string;
  unit?: string;
  range?: CapabilityRange;
  options?: CapabilityOption[];
  fields?: CapabilityField[];
}

/**
 * Full Govee OpenAPI v1 capability descriptor.
 */
export interface DeviceCapability {
  type: string;
  instance: string;
  parameters?: CapabilityParameters;
}

/**
 * Resolved scene option (from static capabilities, /device/scenes, or /device/diy-scenes).
 */
export interface SceneOption {
  name: string;
  value: unknown;
  instance: "lightScene" | "diyScene" | "snapshot";
  type: "devices.capabilities.dynamic_scene";
}

/**
 * Reference to a Govee device, containing the minimum information needed to identify it.
 */
export interface DeviceRef {
  /** Unique device identifier (MAC-like format) */
  deviceId: string;
  /** Govee model/SKU number (e.g., "H6076", "H7094") */
  model: string;
}

/**
 * Extended device information including name, type, full capability descriptors, and LAN metadata.
 */
export interface DeviceInfo extends DeviceRef {
  /** Human-readable device name */
  name?: string;
  /** Govee device type (e.g., "devices.types.light", "devices.types.air_purifier") */
  deviceType?: string;
  /** List of supported capability type strings (backward compatible) */
  capabilities?: string[];
  /** Full parsed capability descriptors including instances and parameter schemas */
  capabilityDetails?: DeviceCapability[];
  /** Whether the device is currently reachable via LAN control */
  lanAvailable?: boolean;
  /** Last known LAN IP address if discovered */
  lanIp?: string;
}

/**
 * Raw capability state entry from Govee /device/state.
 */
export interface RawCapabilityState {
  type: string;
  instance: string;
  value: unknown;
}

/**
 * Current state of a Govee device.
 */
export interface State {
  /** Power state */
  power?: "on" | "off";
  /** Brightness level (0-100) */
  brightness?: number;
  /** Current RGB color */
  color?: RgbColor;
  /** Color temperature in Kelvin */
  colorTem?: number;
  /** Active scene name */
  scene?: string;
  /** Online status if reported by API */
  online?: boolean;
  /** Toggle states (e.g. gradientToggle, nightlightToggle, oscillationToggle) */
  toggles?: Record<string, boolean>;
  /** Raw capability states for non-light appliances or advanced controls */
  rawCapabilities?: RawCapabilityState[];
  /** Transport that produced this state */
  transport?: "lan" | "cloud" | "cache" | "dry-run";
}

/**
 * Segment RGB update payload.
 */
export interface SegmentColorCmd {
  segments: number[];
  color: RgbColor;
}

/**
 * Segment brightness update payload.
 */
export interface SegmentBrightnessCmd {
  segments: number[];
  brightness: number;
}

/**
 * Music mode payload matching Govee OpenAPI v1 struct.
 */
export interface MusicModeCmd {
  musicMode: number;
  sensitivity: number;
  autoColor?: 0 | 1;
  rgb?: RgbColor;
}

/**
 * Generic capability payload for toggles, workMode, targetTemperature, gearMode, etc.
 */
export interface RawCapabilityCmd {
  type: string;
  instance: string;
  value: unknown;
}

/**
 * Control command discriminated union.
 * Each command type has a specific value format.
 */
export type ControlCmd =
  | { name: "turn"; value: "on" | "off" }
  | { name: "brightness"; value: number }
  | { name: "color"; value: RgbColor }
  | { name: "colorTem"; value: number }
  | { name: "scene"; value: string | number; instance?: "lightScene" | "diyScene" | "snapshot"; rawValue?: unknown }
  | { name: "segmentColor"; value: SegmentColorCmd }
  | { name: "segmentBrightness"; value: SegmentBrightnessCmd }
  | { name: "musicMode"; value: MusicModeCmd }
  | { name: "capability"; value: RawCapabilityCmd };

/**
 * Batch item combining a device reference with a control command.
 */
export interface BatchItem extends DeviceRef {
  /** The command to execute on this device */
  cmd: ControlCmd;
}

/**
 * Custom error class for Govee API errors with HTTP status code.
 * Used to determine if a request should be retried.
 */
export class GoveeApiError extends Error {
  /** HTTP status code from the API response */
  readonly statusCode: number;
  /** Whether this error is likely transient and should be retried */
  readonly isRetryable: boolean;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = "GoveeApiError";
    this.statusCode = statusCode;
    // Retryable status codes: 429 (rate limited), 503 (service unavailable), 5xx (server errors)
    this.isRetryable = statusCode === 429 || statusCode === 503 || (statusCode >= 500 && statusCode < 600);
  }
}

/** Convert RGB (0-255 each) to packed 24-bit integer. */
export function rgbToInt(color: RgbColor): number {
  const r = Math.max(0, Math.min(255, Math.round(color.r)));
  const g = Math.max(0, Math.min(255, Math.round(color.g)));
  const b = Math.max(0, Math.min(255, Math.round(color.b)));
  return (r << 16) | (g << 8) | b;
}

/** Convert packed 24-bit integer to RGB object. */
export function intToRgb(value: number): RgbColor {
  const safe = Math.max(0, Math.min(0xffffff, Math.round(value)));
  return {
    r: (safe >> 16) & 255,
    g: (safe >> 8) & 255,
    b: safe & 255,
  };
}

/** Parse a CSS hex string (#ff8800 or ff8800 or #f80) into RGB. */
export function hexToRgb(hex: string): RgbColor | null {
  const cleaned = hex.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned[0] + cleaned[0], 16),
      g: parseInt(cleaned[1] + cleaned[1], 16),
      b: parseInt(cleaned[2] + cleaned[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16),
    };
  }
  return null;
}

/** Convert RGB to lowercase #rrggbb hex string. */
export function rgbToHex(color: RgbColor): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}
