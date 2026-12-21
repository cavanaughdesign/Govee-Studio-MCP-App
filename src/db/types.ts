/**
 * Database types for the Home Assistant SQLite storage.
 */

// ==================== PREFERENCES ====================

/**
 * User preference entry.
 */
export interface Preference {
  /** Unique identifier */
  id: number;
  /** Preference key (e.g., "default_brightness", "auto_off_delay") */
  key: string;
  /** Preference value (JSON-encoded for complex types) */
  value: string;
  /** Category for grouping (e.g., "general", "lighting", "automation") */
  category: string;
  /** Creation timestamp */
  created_at: string;
  /** Last update timestamp */
  updated_at: string;
}

/**
 * Input type for creating/updating preferences.
 */
export interface PreferenceInput {
  key: string;
  value: string;
  category?: string;
}

// ==================== DEVICES ====================

/**
 * Device registry entry with metadata.
 */
export interface DeviceRecord {
  /** Unique identifier */
  id: number;
  /** Govee device ID (MAC-like format) */
  device_id: string;
  /** Govee model number */
  model: string;
  /** Human-readable device name */
  name: string | null;
  /** Room/location assignment */
  room: string | null;
  /** Device capabilities as JSON array */
  capabilities: string | null;
  /** Custom device settings as JSON */
  settings: string | null;
  /** Creation timestamp */
  created_at: string;
  /** Last update timestamp */
  updated_at: string;
}

/**
 * Input type for creating/updating devices.
 */
export interface DeviceInput {
  device_id: string;
  model: string;
  name?: string;
  room?: string;
  capabilities?: string[];
  settings?: Record<string, unknown>;
}

// ==================== DEVICE SNAPSHOTS ====================

/**
 * Device state snapshot for history/memory.
 */
export interface DeviceSnapshot {
  /** Unique identifier */
  id: number;
  /** Associated device ID */
  device_id: string;
  /** Power state */
  power: string | null;
  /** Brightness level (0-100) */
  brightness: number | null;
  /** Red color channel (0-255) */
  color_r: number | null;
  /** Green color channel (0-255) */
  color_g: number | null;
  /** Blue color channel (0-255) */
  color_b: number | null;
  /** Color temperature in Kelvin */
  color_temp: number | null;
  /** Active scene name */
  scene: string | null;
  /** Snapshot timestamp */
  timestamp: string;
  /** Snapshot type (manual, scheduled, automation) */
  source: string;
}

/**
 * Input type for creating device snapshots.
 */
export interface DeviceSnapshotInput {
  device_id: string;
  power?: "on" | "off";
  brightness?: number;
  color?: { r: number; g: number; b: number };
  color_temp?: number;
  scene?: string;
  source?: string;
}

// ==================== AUTOMATIONS ====================

/**
 * Automation trigger types.
 */
export type TriggerType = "schedule" | "device_event" | "time_based" | "manual";

/**
 * Automation record.
 */
export interface AutomationRecord {
  /** Unique identifier */
  id: number;
  /** Automation name */
  name: string;
  /** Description */
  description: string | null;
  /** Trigger type */
  trigger_type: TriggerType;
  /** Trigger configuration as JSON */
  trigger_config: string;
  /** Actions to execute as JSON array */
  actions: string;
  /** Whether automation is enabled */
  enabled: number;
  /** Creation timestamp */
  created_at: string;
  /** Last update timestamp */
  updated_at: string;
  /** Last execution timestamp */
  last_run: string | null;
  /** Next scheduled run */
  next_run: string | null;
}

/**
 * Input type for creating/updating automations.
 */
export interface AutomationInput {
  name: string;
  description?: string;
  trigger_type: TriggerType;
  trigger_config: Record<string, unknown>;
  actions: AutomationAction[];
  enabled?: boolean;
}

/**
 * Single automation action.
 */
export interface AutomationAction {
  device_id: string;
  model: string;
  cmd: {
    name: "turn" | "brightness" | "color" | "colorTem" | "scene";
    value: string | number | { r: number; g: number; b: number };
  };
  delay_ms?: number;
}

// ==================== AUTOMATION HISTORY ====================

/**
 * Automation execution history entry.
 */
export interface AutomationHistory {
  /** Unique identifier */
  id: number;
  /** Associated automation ID */
  automation_id: number;
  /** Execution status */
  status: "success" | "failed" | "partial";
  /** Execution result/details */
  result: string | null;
  /** Execution timestamp */
  executed_at: string;
}

// ==================== ROOMS ====================

/**
 * Room/group definition.
 */
export interface RoomRecord {
  /** Unique identifier */
  id: number;
  /** Room name */
  name: string;
  /** Room description */
  description: string | null;
  /** Device IDs as JSON array */
  device_ids: string;
  /** Room icon */
  icon: string | null;
  /** Creation timestamp */
  created_at: string;
  /** Last update timestamp */
  updated_at: string;
}

/**
 * Input type for creating/updating rooms.
 */
export interface RoomInput {
  name: string;
  description?: string;
  device_ids: string[];
  icon?: string;
}

// ==================== SCENES ====================

/**
 * Custom scene definition.
 */
export interface SceneRecord {
  /** Unique identifier */
  id: number;
  /** Scene name */
  name: string;
  /** Scene description */
  description: string | null;
  /** Scene settings as JSON (device states) */
  settings: string;
  /** Room association */
  room_id: number | null;
  /** Scene icon */
  icon: string | null;
  /** Creation timestamp */
  created_at: string;
  /** Last update timestamp */
  updated_at: string;
}

/**
 * Input type for creating/updating scenes.
 */
export interface SceneInput {
  name: string;
  description?: string;
  settings: Record<string, DeviceSnapshotInput>;
  room_id?: number;
  icon?: string;
}

// ==================== ACTIVITY LOG ====================

/**
 * Activity log entry for tracking changes.
 */
export interface ActivityLog {
  /** Unique identifier */
  id: number;
  /** Action type */
  action: string;
  /** Entity type (device, automation, scene, etc.) */
  entity_type: string;
  /** Entity ID */
  entity_id: string;
  /** Action details as JSON */
  details: string | null;
  /** Action timestamp */
  timestamp: string;
}

/**
 * Input type for creating activity logs.
 */
export interface ActivityLogInput {
  action: string;
  entity_type: string;
  entity_id: string;
  details?: Record<string, unknown>;
}

// ==================== DATABASE STATISTICS ====================

/**
 * Database statistics for observability.
 */
export interface DatabaseStats {
  devices: number;
  snapshots: number;
  automations: number;
  automations_enabled: number;
  rooms: number;
  scenes: number;
  preferences: number;
  activity_logs: number;
  database_size_bytes: number;
}
