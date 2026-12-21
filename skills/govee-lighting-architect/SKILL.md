---
name: govee-lighting-architect
description: Design cohesive multi-room Govee smart lighting scenes, circadian schedules, RGBIC segment gradients, and safe batch controls using the Govee MCP v2 server.
---

# Govee Lighting Architect

Use this workflow when designing, tuning, or automating Govee smart lighting across rooms.

## 1. Discover Capabilities First

1. Call `govee_list_devices` to inspect each device's `deviceType` and `capabilityDetails`.
2. Check whether each light supports:
   - `colorRgb` vs `colorTemperatureK` (some bulbs support one or the other, not both simultaneously).
   - `segmentedColorRgb` / `segmentedBrightness` for RGBIC strip gradients.
   - `lightScene`, `diyScene`, or `snapshot` dynamic scenes via `govee_list_scenes`.
   - `musicMode` structs (`Energic`, `Rhythm`, `Spectrum`, `Rolling`).
   - Appliance capabilities (`workMode`, `targetTemperature`, `oscillationToggle`, `nightlightToggle`).

## 2. Lighting Design Presets

| Goal | Kelvin / Color | Brightness | Notes |
| --- | --- | --- | --- |
| Morning Wake | 2000K → 4500K | 10% → 75% | Schedule gradual steps with `govee_automations` |
| Deep Work | 5000K–6000K | 75%–90% | Crisp neutral/cool white |
| Movie Night | Amber `#ff6b1a` / Deep Indigo `#1d2b64` | 15%–25% | Apply low-glare segments or `Movie` scene |
| Evening Wind-down | 2200K–2700K | 25%–35% | Avoid blue-rich tones after sunset |
| Party / Gaming | Complementary RGBIC gradients | 70%–100% | Pair with `musicMode` sensitivity 60–80% |

## 3. Safe Execution Practices

- Batch multiple updates with `govee_batch` so rapid commands coalesce and respect Govee OpenAPI v1 rate limits (12 req/s account, 2 req/s per device).
- Capture a rollback point with `govee_snapshots` before experimenting on an entire room.
- For interactive visual control (segment painting, live telemetry, scene browsing), call `govee_open_studio`.
