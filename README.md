# Govee Studio MCP App

Control Govee lights and appliances from any MCP client, with a built-in interactive **Govee Studio** UI.

Built on the **MCP TypeScript SDK v2** (protocol `2026-07-28`, with `2025-11-25` fallback for older clients).

## Features

- **Full Govee OpenAPI v1 support**: power, brightness, RGB, Kelvin, dynamic/DIY scenes, snapshots, RGBIC segments, music mode, toggles, and generic appliance capabilities.
- **Real LAN control** (UDP discovery and control) with automatic per-device Cloud fallback.
- **Govee Studio MCP App**: one self-contained UI with five views: Devices & RGBIC painter, Scenes & Music, Rooms & Sync, Automations, Telemetry.
- **SQLite persistence**: rooms, custom scenes, snapshots, automations, activity log. An in-process runner executes scheduled automations.
- **Safety**: device allowlist, dry-run mode, rate limiting, batch coalescing, redacted config, confirmation (elicitation) before deleting rooms.
- **Skills over MCP**: bundled `govee-lighting-architect` skill.

## Quick start

Requires Node.js 20+ and a Govee API key ([Apply Govee-API-Key](https://developer.govee.com/reference/apply-you-govee-api-key)).

```bash
npm install
cp .env.example .env     # set GOVEE_API_KEY
npm run build            # builds the Studio UI (dist/ui/studio.html) and the server
npm start                # loads .env, runs dist/server.js over stdio
```

### Add to an MCP client

```json
{
  "mcpServers": {
    "govee": {
      "command": "node",
      "args": ["C:/path/govee-mcp-main/dist/server.js"],
      "env": {
        "GOVEE_API_KEY": "your-key",
        "GOVEE_ALLOWLIST": "device-id-1,device-id-2"
      }
    }
  }
}
```

Claude Code: `claude mcp add govee node dist/server.js -e GOVEE_API_KEY=your-key`

Logs go to **stderr** only; stdout is reserved for JSON-RPC.

### Optional HTTP mode

```bash
npm run start:http       # http://127.0.0.1:3477/mcp  (loopback only, Host/Origin validated)
```

Also serves `/healthz` and `/studio` (standalone Studio page used as the fullscreen pop-out fallback).

## Govee Studio

Call `govee_open_studio` (optional `tab`, `deviceId`, `roomId`), or open **Govee Studio** from the Antigravity side-pane "+" menu / sidebar. The old tools `govee_control_devices`, `govee_apply_scenes`, `govee_manage_groups`, `govee_build_automations`, and `govee_monitor_devices` remain as deep-link aliases.

Fullscreen uses the host display mode, then falls back to opening the loopback pop-out URL, then shows a copyable URL.

Set `GOVEE_STUDIO_HTML` to a file path to iterate on the UI without rebuilding the server. UI source is in `ui-studio/` (`npm run build:ui`).

## Tools

| Group | Tools |
| --- | --- |
| Discovery | `govee_list_devices`, `govee_get_state`, `govee_list_scenes` |
| Control | `govee_set_power`, `govee_set_brightness`, `govee_set_color` (RGB or hex), `govee_set_color_temp`, `govee_set_scene`, `govee_set_segments`, `govee_set_music_mode`, `govee_set_capability`, `govee_batch` |
| Organization | `govee_rooms`, `govee_snapshots`, `govee_automations` |
| UI | `govee_open_studio` plus the aliases above |

`app_*` tools are app-only (hidden from the model) and back the Studio UI.

**Resources**: `govee://devices`, `govee://devices/{deviceId}`, `govee://rooms`, `govee://automations`, `govee://metrics`, `govee://config` (redacted), `govee://health`, `govee://help`, `ui://govee/studio.html`.

**Prompts**: `govee_setup_morning`, `govee_setup_evening`, `govee_create_scene`, `govee_troubleshoot`, `govee_energy_saving`, `govee_party_mode`, `govee_work_focus`.

## Configuration

| Variable | Description | Default |
| --- | --- | --- |
| `GOVEE_API_KEY` | **Required.** Govee API key | - |
| `GOVEE_API_BASE` | API base URL | `https://openapi.api.govee.com/router/api/v1` |
| `GOVEE_ALLOWLIST` | Comma-separated device IDs (recommended) | all devices |
| `GOVEE_DRY_RUN` | Log commands without sending | `false` |
| `GOVEE_RATE_RPS` | Requests per second | `5` |
| `GOVEE_BATCH_WINDOW_MS` | Batch coalescing window | `120` |
| `GOVEE_LAN_ENABLED` | Enable UDP LAN control (enable "LAN Control" per device in the Govee app) | `false` |
| `GOVEE_LAN_TIMEOUT_MS` | LAN discovery/status timeout | `1500` |
| `GOVEE_API_TIMEOUT_MS` | Cloud request timeout | `15000` |
| `GOVEE_DB_PATH` | SQLite file path | `data/home-assistant.db` |
| `GOVEE_STUDIO_PORT` | Loopback pop-out port (`0` = random) | `0` |
| `GOVEE_HTTP_PORT` | Port for `start:http` | `3477` |
| `GOVEE_DISABLE_POPOUT` | Disable the loopback pop-out server | `false` |
| `LOG_LEVEL` | pino log level | `info` |

## Security notes

- Always set `GOVEE_ALLOWLIST`; the server controls physical devices.
- HTTP/pop-out servers bind `127.0.0.1` only and reject unexpected Host/Origin headers. They have no authentication, so do not expose them remotely.
- The old `govee://env` resource was removed; use `govee://config` (no secrets).
- Logs redact API keys.

## Development

```bash
npm run build:ui      # Studio bundle only
npm run build:server  # tsc only
npm test              # vitest (87 tests)
npm run verify        # build + test
npm run test:api      # check your API key against the live Govee API
```

Layout:

```
src/factory.ts        MCP server factory (tools, resources, prompts, UI)
src/stdio.ts, http.ts transports
src/domain/           GoveeService, AutomationRunner
src/adapters/         cloud.ts, lan.ts
src/db/               SQLite store
ui-studio/            React Studio source -> dist/ui/studio.html
skills/               Skills over MCP catalog
```

The legacy `ui-apps/` and `dashboard/` folders are no longer used by the server.

## License

MIT
