# Claude Code Development Guide - Govee MCP Server v2

Development notes for working on this repo with Claude Code. The server works with any MCP client (Claude Desktop, Claude Code, Antigravity, custom clients).

## Project Overview

- **What**: MCP server (TypeScript SDK v2, protocol `2026-07-28` with `2025-11-25` fallback) for Govee lights/appliances, plus the **Govee Studio** MCP App UI.
- **Repository**: <https://github.com/joeynyc/Govee-MCP.git>
- **Runtime**: Node.js 20+, ESM
- **Persistence**: SQLite (`better-sqlite3`) in `data/home-assistant.db`

## Commands

```bash
npm install
npm run build          # build:ui (Vite single file -> dist/ui/studio.html) + build:server (tsc)
npm run build:ui       # Studio UI only
npm run build:server   # TypeScript only
npm start              # loads .env, runs dist/server.js over stdio
npm run start:http     # loopback HTTP: http://127.0.0.1:3477/mcp, /studio, /healthz
npm test               # vitest
npm run verify         # build + test
npm run test:api       # check API key against live Govee API
```

Safe testing: set `GOVEE_DRY_RUN=true` (commands are logged, not sent).

Register with Claude Code:

```bash
claude mcp add govee node dist/server.js -e GOVEE_API_KEY=your-key -e GOVEE_ALLOWLIST=id1,id2
claude mcp list
```

Rebuild after code changes, then remove/re-add the server or restart the client.

## Configuration

See `.env.example` for every variable. Key ones:

- `GOVEE_API_KEY` (required), `GOVEE_ALLOWLIST` (strongly recommended), `GOVEE_DRY_RUN`
- `GOVEE_RATE_RPS`, `GOVEE_BATCH_WINDOW_MS`
- `GOVEE_LAN_ENABLED` (UDP LAN control with Cloud fallback)
- `GOVEE_STUDIO_PORT`, `GOVEE_HTTP_PORT`, `GOVEE_DISABLE_POPOUT`, `GOVEE_STUDIO_HTML`

Known devices (from earlier setup; verify with `govee_list_devices`):

- Floor Lamp `CB:74:D1:35:33:33:02:47` (H6076)
- Outdoor Spotlights `21:70:DD:6E:03:46:5F:74` (H7094)
- Left Outdoor Spotlight `12:1E:DD:6E:04:46:69:43` (H7093)
- Basic Group Control `12349045` (BaseGroup)

## MCP Surface

**Tools (model-facing)**

- Discovery: `govee_list_devices`, `govee_get_state`, `govee_list_scenes`
- Control: `govee_set_power`, `govee_set_brightness`, `govee_set_color` (RGB or hex), `govee_set_color_temp`, `govee_set_scene`, `govee_set_segments`, `govee_set_music_mode`, `govee_set_capability`, `govee_batch`
- Organization: `govee_rooms`, `govee_snapshots`, `govee_automations`
- UI: `govee_open_studio` (+ aliases `govee_control_devices`, `govee_apply_scenes`, `govee_manage_groups`, `govee_build_automations`, `govee_monitor_devices`)

**App-only tools** (`app_*`, hidden from the model): bootstrap, room/scene/automation CRUD, telemetry. They back the Studio UI.

**Resources**: `govee://devices`, `govee://devices/{deviceId}`, `govee://rooms`, `govee://automations`, `govee://metrics`, `govee://config` (redacted), `govee://health`, `govee://help`, `ui://govee/studio.html`.

**Prompts**: `govee_setup_morning`, `govee_setup_evening`, `govee_create_scene`, `govee_troubleshoot`, `govee_energy_saving`, `govee_party_mode`, `govee_work_focus`.

## Project Structure

```
src/
├── server.ts            # stdio entry (delegates to stdio.ts)
├── stdio.ts             # serveStdio, shutdown, optional pop-out server
├── http.ts              # createMcpHandler, Host/Origin guards, /studio, /healthz
├── factory.ts           # createServer(deps): tools, resources, prompts, UI registration
├── domain/
│   ├── govee-service.ts     # allowlist, caching, scenes, batch coalescing, metrics
│   └── automation-runner.ts # runs scheduled SQLite automations
├── adapters/
│   ├── cloud.ts         # Govee OpenAPI v1 (full capability schemas)
│   ├── lan.ts           # UDP discovery/control + Cloud fallback
│   └── types.ts
├── db/                  # SQLite store
└── util/                # types, limiter, retry, logger (stderr only)
ui-studio/               # React Studio source -> dist/ui/studio.html
skills/                  # Skills over MCP (govee-lighting-architect)
tests/                   # vitest (unit + MCP v2 protocol integration)
```

`ui-apps/` and `dashboard/` are legacy and unused by the server.

## Rules When Editing

- **Never write to stdout** in server code. stdout is JSON-RPC only. Use `logger` (stderr) or `console.error`.
- Tools use Zod v4 (`zod/v4`), an `outputSchema`, and matching `structuredContent` plus readable `content`.
- Domain failures: return `isError: true` with a safe message. Never leak API keys or raw upstream bodies.
- Enforce the allowlist through `GoveeService` (`assertAllowed`), not in individual tools.
- Annotations are hints only; real policy lives in code.
- New UI RPCs go in as `app_*` tools with `_meta.ui.visibility: ["app"]`.
- Studio must stay one self-contained HTML file (no CDN scripts; the host CSP blocks them). Keep browser storage out; persist via app-only tools.
- Don't expose HTTP beyond `127.0.0.1` without adding authentication.

### Adding a tool

1. Register it in `src/factory.ts` with `inputSchema`, `outputSchema`, annotations.
2. Put logic in `GoveeService` (or an adapter), not the handler.
3. Add a protocol test in `tests/server/mcp-v2.test.ts`.
4. Update `README.md` and this file.

## Govee API Notes

- Base URL: `https://openapi.api.govee.com/router/api/v1`; auth header `Govee-API-Key`.
- `GET /user/devices`, `POST /device/state`, `POST /device/control`, `POST /device/scenes`.
- Control payload: `{ requestId, payload: { sku, device, capability: { type, instance, value } } }`.
- Scenes need the option **value** from the device's capability options or `/device/scenes`, not just the name. `govee_set_scene` resolves names automatically.
- Some devices support RGB or color temperature, not both at once.
- Govee's docs contain a typo, `reauired`, on some models (e.g. H605C); the adapter normalizes it.

## Troubleshooting

- **"Device not in GOVEE_ALLOWLIST"**: add the ID or clear the allowlist.
- **401/403**: check `GOVEE_API_KEY`.
- **Studio shows "UI bundle not found"**: run `npm run build:ui`.
- **Client shows protocol/parse errors**: something wrote to stdout; check recent changes.
- **LAN not working**: enable LAN Control per device in the Govee app, same subnet, `GOVEE_LAN_ENABLED=true`. Unsupported commands use Cloud automatically.

## Security Checklist

- [ ] API key only in environment, `.env` gitignored
- [ ] `GOVEE_ALLOWLIST` set
- [ ] HTTP/pop-out kept on loopback
- [ ] No secrets in logs, resources, or tool results

**Last Updated**: 2026-12-21
