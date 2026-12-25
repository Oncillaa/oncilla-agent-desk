# Agent Desk · Optional local Ollama bridge

[Русская версия](README.ru.md)

The **static web app requires no server, accounts or model**. It supports the task desk and manually reviewed Codex and Claude plan handoffs. This optional zero-dependency Node.js server serves a separate local copy of the interface. In the enabled mode, it sends a selected prompt to an already-running, trusted Ollama process on the **same desktop** and returns text.

## Run locally

Requires **Node.js 20+**. From the project root:

```sh
node bridge/server.mjs
```

Open [http://127.0.0.1:8787/](http://127.0.0.1:8787/) in a browser. If the port is occupied, add `--port 8788` and use the exact printed address. Stop the bridge with Ctrl+C. On Windows, double-click `bridge/Start.cmd` and pick **1** (default); open the printed browser address. The launcher installs nothing, changes no firewall settings, and does not start or configure Ollama.

### Opt in to local inference

1. Install Ollama yourself, select and install a locally runnable text model before use, and keep the service on its default IPv4 loopback endpoint `127.0.0.1:11434`.
2. **Disable Ollama's cloud features and restart Ollama**. Follow the [official Ollama local-only instructions](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features): use `OLLAMA_NO_CLOUD=1` for the **Ollama process**, or set `"disable_ollama_cloud": true` in its `server.json`. Check the Ollama log for `Ollama cloud disabled: true`. Setting the variable for this Node server alone does not configure Ollama.
3. Start the bridge using `node bridge/server.mjs --ollama` or option **2** in the Windows launcher. In the locally served version of Agent Desk, explicitly request the list of models, pick one, review the prompt text and confirm the run. The server never downloads models. Keep the tool disabled if the Ollama setup cannot be verified.

Ollama itself may keep model contexts in memory according to its own configuration. This server does not read or modify its installation, settings, log or model files. The hosted interface never connects to this local server or discovers your models. The phone can open the static desk, but it does not remotely control the desktop or sync drafts; transfer permitted project exports manually. **Do not run behind a public proxy/tunnel or expose either local port on your LAN.** There is no remote authentication. Cross-device remote control, cloud providers and background execution are not part of this release.

## API version 1

Same origin as the served interface, using its literal `127.0.0.1` origin and port (not the hostname `localhost`). There is no CORS access.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/health` | None | `{ "ok": true, "version": 1, "ollama": { "enabled": false } }` or `enabled: true` when opted in |
| `POST /api/ollama/models` | `{ "consent": true }` | `{ "ok": true, "models": [{ "name": "...", "size": 123 }] }` |
| `POST /api/ollama/run` | `{ "consent": true, "model": "...", "prompt": "..." }` | `{ "ok": true, "result": { "model": "...", "text": "...", "durationMs": 123 } }` |

POST uses matching `Origin` (sent by the same-origin browser), `Content-Type: application/json`, and `X-Oncilla-Intent: local-ollama`. Failure always returns `{ "ok": false, "error": { "code": "...", "message": "..." } }` when an HTTP response can be sent. `/api/health` reports the bridge's opt-in flag, not proof of Ollama availability, configuration or offline inference.

One provider operation at a time; model listing times out after 5 seconds and generation after 120 seconds. Prompts are capped at 8,192 UTF-8 bytes, transport payloads at 56 KiB, provider bodies at 512 KiB, returned text at 48 KiB. No streaming, tool calls, attachments or multi-turn history; generation is bounded to 512 output tokens and requests a 4,096-token context. A smaller/slow or unsuitable model can return empty output or time out. Start with a short prompt and an appropriately sized installed model.

## Trust boundaries

- **Intended environment:** one person, their browser, trusted local processes, literal IPv4 loopback. The server verifies peer IP, Host, exact browser Origin, Fetch Metadata when supplied, JSON content type, and an explicit intent header for writes. Content security policy, frame denial, cross-origin resource policy, disabled caching, a fixed static file allowlist and fixed HTTP provider routes provide separate safeguards. No CORS, cookies, user tokens or shell execution.
- **Not authentication:** native software running under the same OS, or an exposed reverse proxy, can forge HTTP headers. This application does not defend against an already-compromised computer, hostile browser extension, replaced application files or untrusted process impersonating Ollama on port 11434. Do not expose it to other devices.
- **Provider:** the bridge **only** contacts the fixed loopback process via `GET /api/tags` and `POST /api/chat`, with no redirects, credentials or user-controlled target. It drops models with zero/unknown installed size or detectable cloud labels/remote metadata. It rechecks the list before sending each run. These are conservative rejection checks, **not an attestation of Ollama's offline configuration**. Local-only Ollama setup is required, and you should not submit sensitive text if unsure. See Ollama's [list-models](https://docs.ollama.com/api/tags) and [chat](https://docs.ollama.com/api/chat) documentation.
- **Data:** no prompt, generated text, filesystem data, or model names are logged or persistently stored by the bridge. Request processing is in memory. The UI can keep job/result data in its own browser storage and user-requested exports. Handle those files as private. Provider output is untrusted text, not an instruction to execute.
- **Scope:** Codex and Claude are manually reviewed plan exports. The bridge cannot access your accounts, run their CLIs, approve prompts for you, read your repo, operate apps or run shell commands.

## Verification

```sh
node --test bridge/server.test.mjs
```

Tests run real HTTP against a synthetic loopback Ollama fixture. No live model, credentials, Windows hardware or external provider is used.

For the optional browser smoke test with Python Playwright and its installed Chromium:

```sh
python3 bridge/browser_smoke.py
```

Set `CHROMIUM_PATH` to an existing Chromium binary if needed. This drives the actual interface at 1,440 px desktop and 360 px touch widths, exercises the required approval, verifies exactly the reviewed prompt traveled through the real local HTTP server, checks response markup is rendered as text, and confirms a separate browser origin cannot submit inference.
