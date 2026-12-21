/**
 * SQLite database module for Home Assistant storage.
 * Provides persistent storage for preferences, automations, device snapshots, and more.
 */

import { statSync } from "node:fs";
import Database from "better-sqlite3";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { logger } from "../util/logger.js";
import type {
  Preference,
  PreferenceInput,
  DeviceRecord,
  DeviceInput,
  DeviceSnapshot,
  DeviceSnapshotInput,
  AutomationRecord,
  AutomationInput,
  AutomationAction,
  AutomationHistory,
  RoomRecord,
  RoomInput,
  SceneRecord,
  SceneInput,
  ActivityLog,
  ActivityLogInput,
  DatabaseStats,
} from "./types.js";

// Get the directory of the current module
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Database singleton
let db: Database.Database | null = null;

/**
 * Get or create the database instance.
 */
export function getDatabase(): Database.Database {
  if (!db) {
    const dbPath = process.env.GOVEE_DB_PATH || join(__dirname, "../../data/home-assistant.db");
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    initializeDatabase(db);
    logger.info({ path: dbPath }, "Database initialized");
  }
  return db;
}

/**
 * Close the database connection.
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    logger.info("Database closed");
  }
}

/**
 * Initialize database with schema.
 */
function initializeDatabase(database: Database.Database): void {
  // Create tables
  database.exec(`
    -- Preferences table
    CREATE TABLE IF NOT EXISTS preferences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Devices registry table
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL UNIQUE,
      model TEXT NOT NULL,
      name TEXT,
      room TEXT,
      capabilities TEXT,
      settings TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Device snapshots (state history)
    CREATE TABLE IF NOT EXISTS device_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id TEXT NOT NULL,
      power TEXT,
      brightness INTEGER,
      color_r INTEGER,
      color_g INTEGER,
      color_b INTEGER,
      color_temp INTEGER,
      scene TEXT,
      timestamp TEXT DEFAULT (datetime('now')),
      source TEXT DEFAULT 'manual',
      FOREIGN KEY (device_id) REFERENCES devices(device_id) ON DELETE CASCADE
    );

    -- Create index for faster device snapshot queries
    CREATE INDEX IF NOT EXISTS idx_snapshots_device ON device_snapshots(device_id);
    CREATE INDEX IF NOT EXISTS idx_snapshots_timestamp ON device_snapshots(timestamp);

    -- Automations table
    CREATE TABLE IF NOT EXISTS automations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      trigger_type TEXT NOT NULL,
      trigger_config TEXT NOT NULL,
      actions TEXT NOT NULL,
      enabled INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      last_run TEXT,
      next_run TEXT
    );

    -- Automation execution history
    CREATE TABLE IF NOT EXISTS automation_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      automation_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      result TEXT,
      executed_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (automation_id) REFERENCES automations(id) ON DELETE CASCADE
    );

    -- Create index for automation history queries
    CREATE INDEX IF NOT EXISTS idx_automation_history_id ON automation_history(automation_id);

    -- Rooms table
    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      device_ids TEXT DEFAULT '[]',
      icon TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Custom scenes table
    CREATE TABLE IF NOT EXISTS scenes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      settings TEXT NOT NULL,
      room_id INTEGER,
      icon TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE SET NULL
    );

    -- Activity log table
    CREATE TABLE IF NOT EXISTS activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      details TEXT,
      timestamp TEXT DEFAULT (datetime('now'))
    );

    -- Create index for activity log queries
    CREATE INDEX IF NOT EXISTS idx_activity_log_entity ON activity_log(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_activity_log_timestamp ON activity_log(timestamp);
  `);

  // Run migrations
  runMigrations(database);
}

/**
 * Run database migrations.
 */
function runMigrations(database: Database.Database): void {
  // Migration 1: Add settings column to devices if not exists
  try {
    const columns = database.prepare("PRAGMA table_info(devices)").all() as { name: string }[];
    if (!columns.find((c) => c.name === "settings")) {
      database.exec("ALTER TABLE devices ADD COLUMN settings TEXT");
      logger.info("Migration: Added settings column to devices table");
    }
  } catch {
    // Column already exists or table doesn't exist yet
  }

  // Migration 2: Add next_run column to automations if not exists
  try {
    const columns = database.prepare("PRAGMA table_info(automations)").all() as { name: string }[];
    if (!columns.find((c) => c.name === "next_run")) {
      database.exec("ALTER TABLE automations ADD COLUMN next_run TEXT");
      logger.info("Migration: Added next_run column to automations table");
    }
  } catch {
    // Column already exists or table doesn't exist yet
  }
}

// ==================== PREFERENCES ====================

/**
 * Get a preference by key.
 */
export function getPreference(key: string): Preference | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM preferences WHERE key = ?").get(key) as Preference | undefined;
}

/**
 * Get all preferences, optionally filtered by category.
 */
export function getAllPreferences(category?: string): Preference[] {
  const database = getDatabase();
  if (category) {
    return database.prepare("SELECT * FROM preferences WHERE category = ? ORDER BY key").all(category) as Preference[];
  }
  return database.prepare("SELECT * FROM preferences ORDER BY category, key").all() as Preference[];
}

/**
 * Set a preference (insert or update).
 */
export function setPreference(input: PreferenceInput): Preference {
  const database = getDatabase();
  const now = new Date().toISOString();
  const category = input.category || "general";

  const stmt = database.prepare(`
    INSERT INTO preferences (key, value, category, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = ?, category = ?, updated_at = ?
  `);

  stmt.run(input.key, input.value, category, now, now, input.value, category, now);
  return getPreference(input.key)!;
}

/**
 * Delete a preference by key.
 */
export function deletePreference(key: string): boolean {
  const database = getDatabase();
  const result = database.prepare("DELETE FROM preferences WHERE key = ?").run(key);
  return result.changes > 0;
}

// ==================== DEVICES ====================

/**
 * Get a device by device_id.
 */
export function getDevice(deviceId: string): DeviceRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM devices WHERE device_id = ?").get(deviceId) as DeviceRecord | undefined;
}

/**
 * Get all devices, optionally filtered by room.
 */
export function getAllDevices(room?: string): DeviceRecord[] {
  const database = getDatabase();
  if (room) {
    return database.prepare("SELECT * FROM devices WHERE room = ? ORDER BY name").all(room) as DeviceRecord[];
  }
  return database.prepare("SELECT * FROM devices ORDER BY room, name").all() as DeviceRecord[];
}

/**
 * Register or update a device.
 */
export function registerDevice(input: DeviceInput): DeviceRecord {
  const database = getDatabase();
  const now = new Date().toISOString();
  const capabilities = input.capabilities ? JSON.stringify(input.capabilities) : null;
  const settings = input.settings ? JSON.stringify(input.settings) : null;

  const stmt = database.prepare(`
    INSERT INTO devices (device_id, model, name, room, capabilities, settings, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(device_id) DO UPDATE SET 
      model = ?, name = ?, room = ?, capabilities = ?, settings = ?, updated_at = ?
  `);

  stmt.run(
    input.device_id, input.model, input.name || null, input.room || null, capabilities, settings, now, now,
    input.model, input.name || null, input.room || null, capabilities, settings, now
  );

  return getDevice(input.device_id)!;
}

/**
 * Update device settings.
 */
export function updateDeviceSettings(deviceId: string, settings: Record<string, unknown>): DeviceRecord | undefined {
  const database = getDatabase();
  const device = getDevice(deviceId);
  if (!device) return undefined;

  const currentSettings = device.settings ? JSON.parse(device.settings) : {};
  const mergedSettings = { ...currentSettings, ...settings };
  const now = new Date().toISOString();

  database.prepare("UPDATE devices SET settings = ?, updated_at = ? WHERE device_id = ?").run(
    JSON.stringify(mergedSettings), now, deviceId
  );

  return getDevice(deviceId);
}

/**
 * Delete a device.
 */
export function deleteDevice(deviceId: string): boolean {
  const database = getDatabase();
  const result = database.prepare("DELETE FROM devices WHERE device_id = ?").run(deviceId);
  return result.changes > 0;
}

// ==================== DEVICE SNAPSHOTS ====================

/**
 * Create a device state snapshot.
 */
export function createSnapshot(input: DeviceSnapshotInput): DeviceSnapshot {
  const database = getDatabase();
  const stmt = database.prepare(`
    INSERT INTO device_snapshots (device_id, power, brightness, color_r, color_g, color_b, color_temp, scene, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    input.device_id,
    input.power || null,
    input.brightness || null,
    input.color?.r || null,
    input.color?.g || null,
    input.color?.b || null,
    input.color_temp || null,
    input.scene || null,
    input.source || "manual"
  );

  return database.prepare("SELECT * FROM device_snapshots WHERE id = ?").get(result.lastInsertRowid) as DeviceSnapshot;
}

/**
 * Get the latest snapshot for a device.
 */
export function getLatestSnapshot(deviceId: string): DeviceSnapshot | undefined {
  const database = getDatabase();
  return database.prepare(
    "SELECT * FROM device_snapshots WHERE device_id = ? ORDER BY timestamp DESC LIMIT 1"
  ).get(deviceId) as DeviceSnapshot | undefined;
}

/**
 * Get snapshot history for a device.
 */
export function getSnapshotHistory(deviceId: string, limit: number = 50): DeviceSnapshot[] {
  const database = getDatabase();
  return database.prepare(
    "SELECT * FROM device_snapshots WHERE device_id = ? ORDER BY timestamp DESC LIMIT ?"
  ).all(deviceId, limit) as DeviceSnapshot[];
}

/**
 * Get all latest snapshots (current state of all devices).
 */
export function getAllLatestSnapshots(): DeviceSnapshot[] {
  const database = getDatabase();
  return database.prepare(`
    SELECT s.* FROM device_snapshots s
    INNER JOIN (
      SELECT device_id, MAX(timestamp) as max_ts
      FROM device_snapshots
      GROUP BY device_id
    ) latest ON s.device_id = latest.device_id AND s.timestamp = latest.max_ts
  `).all() as DeviceSnapshot[];
}

/**
 * Create snapshots for all devices from their current state.
 */
export function snapshotAllDevices(states: Map<string, DeviceSnapshotInput>): DeviceSnapshot[] {
  const database = getDatabase();
  const snapshots: DeviceSnapshot[] = [];
  
  const insertMany = database.transaction((inputs: DeviceSnapshotInput[]) => {
    for (const input of inputs) {
      const snapshot = createSnapshot(input);
      snapshots.push(snapshot);
    }
  });

  insertMany(Array.from(states.values()));
  return snapshots;
}

/**
 * Clean old snapshots (keep last N per device).
 */
export function cleanOldSnapshots(keepCount: number = 100): number {
  const database = getDatabase();
  const result = database.prepare(`
    DELETE FROM device_snapshots WHERE id NOT IN (
      SELECT id FROM device_snapshots ORDER BY timestamp DESC LIMIT ?
    )
  `).run(keepCount);
  return result.changes;
}

// ==================== AUTOMATIONS ====================

/**
 * Get an automation by ID.
 */
export function getAutomation(id: number): AutomationRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM automations WHERE id = ?").get(id) as AutomationRecord | undefined;
}

/**
 * Get all automations, optionally filtered by enabled status.
 */
export function getAllAutomations(enabled?: boolean): AutomationRecord[] {
  const database = getDatabase();
  if (enabled !== undefined) {
    return database.prepare("SELECT * FROM automations WHERE enabled = ? ORDER BY name").all(enabled ? 1 : 0) as AutomationRecord[];
  }
  return database.prepare("SELECT * FROM automations ORDER BY name").all() as AutomationRecord[];
}

/**
 * Create a new automation.
 */
export function createAutomation(input: AutomationInput): AutomationRecord {
  const database = getDatabase();
  const stmt = database.prepare(`
    INSERT INTO automations (name, description, trigger_type, trigger_config, actions, enabled)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    input.name,
    input.description || null,
    input.trigger_type,
    JSON.stringify(input.trigger_config),
    JSON.stringify(input.actions),
    input.enabled !== false ? 1 : 0
  );

  return getAutomation(result.lastInsertRowid as number)!;
}

/**
 * Update an automation.
 */
export function updateAutomation(id: number, input: Partial<AutomationInput>): AutomationRecord | undefined {
  const database = getDatabase();
  const automation = getAutomation(id);
  if (!automation) return undefined;

  const updates: string[] = [];
  const values: (string | number | null)[] = [];

  if (input.name !== undefined) {
    updates.push("name = ?");
    values.push(input.name);
  }
  if (input.description !== undefined) {
    updates.push("description = ?");
    values.push(input.description || null);
  }
  if (input.trigger_type !== undefined) {
    updates.push("trigger_type = ?");
    values.push(input.trigger_type);
  }
  if (input.trigger_config !== undefined) {
    updates.push("trigger_config = ?");
    values.push(JSON.stringify(input.trigger_config));
  }
  if (input.actions !== undefined) {
    updates.push("actions = ?");
    values.push(JSON.stringify(input.actions));
  }
  if (input.enabled !== undefined) {
    updates.push("enabled = ?");
    values.push(input.enabled ? 1 : 0);
  }

  if (updates.length > 0) {
    updates.push("updated_at = datetime('now')");
    values.push(id);
    database.prepare(`UPDATE automations SET ${updates.join(", ")} WHERE id = ?`).run(...values);
  }

  return getAutomation(id);
}

/**
 * Delete an automation.
 */
export function deleteAutomation(id: number): boolean {
  const database = getDatabase();
  const result = database.prepare("DELETE FROM automations WHERE id = ?").run(id);
  return result.changes > 0;
}

/**
 * Enable/disable an automation.
 */
export function setAutomationEnabled(id: number, enabled: boolean): AutomationRecord | undefined {
  return updateAutomation(id, { enabled });
}

/**
 * Record automation execution.
 */
export function recordAutomationRun(id: number, status: "success" | "failed" | "partial", result?: string): void {
  const database = getDatabase();
  const now = new Date().toISOString();

  // Update automation last_run
  database.prepare("UPDATE automations SET last_run = ? WHERE id = ?").run(now, id);

  // Add history entry
  database.prepare(`
    INSERT INTO automation_history (automation_id, status, result)
    VALUES (?, ?, ?)
  `).run(id, status, result || null);
}

/**
 * Get automation execution history.
 */
export function getAutomationHistory(id: number, limit: number = 50): AutomationHistory[] {
  const database = getDatabase();
  return database.prepare(
    "SELECT * FROM automation_history WHERE automation_id = ? ORDER BY executed_at DESC LIMIT ?"
  ).all(id, limit) as AutomationHistory[];
}

/**
 * Parse automation actions from JSON.
 */
export function parseAutomationActions(actionsJson: string): AutomationAction[] {
  return JSON.parse(actionsJson) as AutomationAction[];
}

// ==================== ROOMS ====================

/**
 * Get a room by ID.
 */
export function getRoom(id: number): RoomRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM rooms WHERE id = ?").get(id) as RoomRecord | undefined;
}

/**
 * Get a room by name.
 */
export function getRoomByName(name: string): RoomRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM rooms WHERE name = ?").get(name) as RoomRecord | undefined;
}

/**
 * Get all rooms.
 */
export function getAllRooms(): RoomRecord[] {
  const database = getDatabase();
  return database.prepare("SELECT * FROM rooms ORDER BY name").all() as RoomRecord[];
}

/**
 * Create a new room.
 */
export function createRoom(input: RoomInput): RoomRecord {
  const database = getDatabase();
  const stmt = database.prepare(`
    INSERT INTO rooms (name, description, device_ids, icon)
    VALUES (?, ?, ?, ?)
  `);

  const result = stmt.run(
    input.name,
    input.description || null,
    JSON.stringify(input.device_ids),
    input.icon || null
  );

  return getRoom(result.lastInsertRowid as number)!;
}

/**
 * Update a room.
 */
export function updateRoom(id: number, input: Partial<RoomInput>): RoomRecord | undefined {
  const database = getDatabase();
  const room = getRoom(id);
  if (!room) return undefined;

  const updates: string[] = [];
  const values: (string | number | null)[] = [];

  if (input.name !== undefined) {
    updates.push("name = ?");
    values.push(input.name);
  }
  if (input.description !== undefined) {
    updates.push("description = ?");
    values.push(input.description || null);
  }
  if (input.device_ids !== undefined) {
    updates.push("device_ids = ?");
    values.push(JSON.stringify(input.device_ids));
  }
  if (input.icon !== undefined) {
    updates.push("icon = ?");
    values.push(input.icon || null);
  }

  if (updates.length > 0) {
    updates.push("updated_at = datetime('now')");
    values.push(id);
    database.prepare(`UPDATE rooms SET ${updates.join(", ")} WHERE id = ?`).run(...values);
  }

  return getRoom(id);
}

/**
 * Delete a room.
 */
export function deleteRoom(id: number): boolean {
  const database = getDatabase();
  const result = database.prepare("DELETE FROM rooms WHERE id = ?").run(id);
  return result.changes > 0;
}

/**
 * Get devices in a room.
 */
export function getRoomDevices(roomId: number): DeviceRecord[] {
  const database = getDatabase();
  const room = getRoom(roomId);
  if (!room) return [];

  const deviceIds = JSON.parse(room.device_ids) as string[];
  const placeholders = deviceIds.map(() => "?").join(",");
  
  if (deviceIds.length === 0) return [];
  
  return database.prepare(`SELECT * FROM devices WHERE device_id IN (${placeholders})`).all(...deviceIds) as DeviceRecord[];
}

// ==================== SCENES ====================

/**
 * Get a scene by ID.
 */
export function getScene(id: number): SceneRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM scenes WHERE id = ?").get(id) as SceneRecord | undefined;
}

/**
 * Get a scene by name.
 */
export function getSceneByName(name: string): SceneRecord | undefined {
  const database = getDatabase();
  return database.prepare("SELECT * FROM scenes WHERE name = ?").get(name) as SceneRecord | undefined;
}

/**
 * Get all scenes, optionally filtered by room.
 */
export function getAllScenes(roomId?: number): SceneRecord[] {
  const database = getDatabase();
  if (roomId !== undefined) {
    return database.prepare("SELECT * FROM scenes WHERE room_id = ? ORDER BY name").all(roomId) as SceneRecord[];
  }
  return database.prepare("SELECT * FROM scenes ORDER BY name").all() as SceneRecord[];
}

/**
 * Create a new scene.
 */
export function createScene(input: SceneInput): SceneRecord {
  const database = getDatabase();
  const stmt = database.prepare(`
    INSERT INTO scenes (name, description, settings, room_id, icon)
    VALUES (?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    input.name,
    input.description || null,
    JSON.stringify(input.settings),
    input.room_id || null,
    input.icon || null
  );

  return getScene(result.lastInsertRowid as number)!;
}

/**
 * Update a scene.
 */
export function updateScene(id: number, input: Partial<SceneInput>): SceneRecord | undefined {
  const database = getDatabase();
  const scene = getScene(id);
  if (!scene) return undefined;

  const updates: string[] = [];
  const values: (string | number | null)[] = [];

  if (input.name !== undefined) {
    updates.push("name = ?");
    values.push(input.name);
  }
  if (input.description !== undefined) {
    updates.push("description = ?");
    values.push(input.description || null);
  }
  if (input.settings !== undefined) {
    updates.push("settings = ?");
    values.push(JSON.stringify(input.settings));
  }
  if (input.room_id !== undefined) {
    updates.push("room_id = ?");
    values.push(input.room_id || null);
  }
  if (input.icon !== undefined) {
    updates.push("icon = ?");
    values.push(input.icon || null);
  }

  if (updates.length > 0) {
    updates.push("updated_at = datetime('now')");
    values.push(id);
    database.prepare(`UPDATE scenes SET ${updates.join(", ")} WHERE id = ?`).run(...values);
  }

  return getScene(id);
}

/**
 * Delete a scene.
 */
export function deleteScene(id: number): boolean {
  const database = getDatabase();
  const result = database.prepare("DELETE FROM scenes WHERE id = ?").run(id);
  return result.changes > 0;
}

/**
 * Parse scene settings from JSON.
 */
export function parseSceneSettings(settingsJson: string): Record<string, DeviceSnapshotInput> {
  return JSON.parse(settingsJson) as Record<string, DeviceSnapshotInput>;
}

// ==================== ACTIVITY LOG ====================

/**
 * Log an activity.
 */
export function logActivity(input: ActivityLogInput): ActivityLog {
  const database = getDatabase();
  const stmt = database.prepare(`
    INSERT INTO activity_log (action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?)
  `);

  const result = stmt.run(
    input.action,
    input.entity_type,
    input.entity_id,
    input.details ? JSON.stringify(input.details) : null
  );

  return database.prepare("SELECT * FROM activity_log WHERE id = ?").get(result.lastInsertRowid) as ActivityLog;
}

/**
 * Get activity log, optionally filtered.
 */
export function getActivityLog(options: {
  entityType?: string;
  entityId?: string;
  action?: string;
  limit?: number;
  offset?: number;
}): ActivityLog[] {
  const database = getDatabase();
  const conditions: string[] = [];
  const values: (string | number)[] = [];

  if (options.entityType) {
    conditions.push("entity_type = ?");
    values.push(options.entityType);
  }
  if (options.entityId) {
    conditions.push("entity_id = ?");
    values.push(options.entityId);
  }
  if (options.action) {
    conditions.push("action = ?");
    values.push(options.action);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = options.limit || 100;
  const offset = options.offset || 0;

  values.push(limit, offset);

  return database.prepare(
    `SELECT * FROM activity_log ${whereClause} ORDER BY timestamp DESC LIMIT ? OFFSET ?`
  ).all(...values) as ActivityLog[];
}

/**
 * Clean old activity logs (older than N days).
 */
export function cleanOldActivityLogs(daysToKeep: number = 30): number {
  const database = getDatabase();
  const result = database.prepare(
    "DELETE FROM activity_log WHERE timestamp < datetime('now', ? || ' days')"
  ).run(`-${daysToKeep}`);
  return result.changes;
}

// ==================== STATISTICS ====================

/**
 * Get database statistics.
 */
export function getDatabaseStats(): DatabaseStats {
  const database = getDatabase();

  const stats = database.prepare(`
    SELECT
      (SELECT COUNT(*) FROM devices) as devices,
      (SELECT COUNT(*) FROM device_snapshots) as snapshots,
      (SELECT COUNT(*) FROM automations) as automations,
      (SELECT COUNT(*) FROM automations WHERE enabled = 1) as automations_enabled,
      (SELECT COUNT(*) FROM rooms) as rooms,
      (SELECT COUNT(*) FROM scenes) as scenes,
      (SELECT COUNT(*) FROM preferences) as preferences,
      (SELECT COUNT(*) FROM activity_log) as activity_logs
  `).get() as DatabaseStats;

  // Get database file size synchronously
  const dbPath = database.name;
  try {
    const stat = statSync(dbPath);
    stats.database_size_bytes = stat.size;
  } catch {
    stats.database_size_bytes = 0;
  }

  return stats;
}

// Re-export types
export * from "./types.js";