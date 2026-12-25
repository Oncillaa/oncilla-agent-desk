![Oncilla Digital Archive — Agent Desk, illustrative cover](docs/brand/cover.jpg)

[**Open the live desk →**](https://oncillaa.github.io/flagships/agent-desk/) · [Русский](README.ru.md) · [Local bridge](bridge/README.md) · [MIT](LICENSE)

Plan the work, prepare an assignment for your AI tool, and keep the result with the task. Agent Desk runs without an account, API key, build step or external runtime dependencies. The hosted demo starts in Russian; **EN** at the top switches the interface and sample tasks to English.

![Real Chromium capture of the desktop work queue](docs/desktop.png)

## From a brief to a result
1. Click **New task**. Add the objective, choose a provider and write a checklist. Each task has a reference (for example, AD-105), priority and manual work status. Search or filter the queue on desktop; tap a row to open it on mobile.
2. **Codex / Claude:** choose **Handoff**, review the actual prompt and copy or download the Markdown. Paste it into your own tool. No login, code execution or completed run is simulated. Private operator notes are excluded.
3. **Ollama:** on your own computer, connect the optional bridge. Select an installed model, review exactly which text will leave the browser and explicitly approve **Send to Ollama**. A successful response is filed under **Runs**. Completion of a task is a human decision.
4. Save observations in **Notes** and review the **Journal**. Use **Connections → Export JSON** for a full backup, or **Review pack** on a task to prepare a partial one-task JSON. On the other device, choose **Connections → Merge JSON** to keep both desks.

## What's new in 1.1
- **Task transfer pack.** Review the exact JSON before downloading it. The selected task's title, assignment, checklist, priority, profile, status and timestamps are included; private operator notes and model results are opt-in. The journal and other tasks are always excluded. Received tasks show a **Partial import** badge and indicate which optional fields were included. This is a manual transfer, not a model API call.
- **Non-destructive merge.** Choose a workspace backup or a task pack, preview the actions and explicitly confirm. New tasks receive fresh local reference numbers. Identical records are skipped; a competing version of the same task becomes its own stable conflict copy. The added variant is marked Conflict copy. Reimporting the same conflicting file does not create endless duplicates, and subsequent edits to an already imported copy are kept. Partial packets never replace the whole desk; omitted notes and results do not count as deletions. The source journal is not replayed; imported tasks are added to the existing journal (the usual 200-event cap still applies). If the resulting desk would exceed 200 tasks or 2 MB, the entire merge is refused.
- **Stale-tab protection.** The app compares the saved workspace before writing; where Web Locks are available it also serializes writes from different tabs on the same origin. A stale tab keeps its changes in memory without overwriting newer saved data. Export that tab, reopen the saved desk and merge the rescued JSON. The fallback check in older browsers is not atomic; use one editing tab if Web Locks are unavailable. Close old 1.0 tabs before updating: they do not have the write guard.
- **Replace from backup** still exists for an intentional full restore and requires confirmation. Use Agent Desk 1.1 on the receiving device: older schema-1 readers can parse a task packet but do not distinguish it from a full backup.

|                 | Hosted / phone | Loopback bridge on your computer |
|-----------------|:-------------:|:--------------------------------:|
| Queue, plans, notes, journal, Markdown, task packs and JSON merge | Yes | Yes |
| Codex / Claude login or automatic execution | No | No |
| Generate with an installed local Ollama model | No | Explicit opt-in |
| Remote control, LAN service, device sync | No | No |

<img src="docs/mobile.png" width="285" alt="390 px mobile workspace with the assignment queue">

## Run locally
Requires **Node.js 20+**. No `npm install` is needed.
```sh
git clone https://github.com/Oncillaa/oncilla-agent-desk.git
cd oncilla-agent-desk
npm start
```
Open **http://127.0.0.1:8787/**. The default bridge cannot invoke a model. Windows users can also run **bridge/Start.cmd**.

For inference, first install Ollama and a local model of your choice. Configure **the Ollama process** with `OLLAMA_NO_CLOUD=1` and restart Ollama ([upstream instructions](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)). Then start `npm run start:ollama`. In **Connections**, click **Check bridge** and **List models**. The bridge only contacts loopback, rejects cloud-like model metadata and does not download models. It **cannot attest the provider configuration**: don't send confidential prompts until you have verified it yourself. See the [security and API contract](bridge/README.md) for limits.

## Data and limits
- Stored unencrypted in this browser's local storage; no analytics, accounts, remote assets or CDN. Use on a trusted device. Clearing site data removes the workspace. A backup can include private note and prompt content: review before sharing.
- GitHub Pages apps from the same owner can share an origin. Use the loopback copy or a dedicated origin for real project notes. Never treat a public demo as a secret vault.
- Each device, browser profile and origin has separate storage. Opening the demo on Android does not control the PC; move data manually using JSON. To keep the page available without internet, serve the included files locally. The public web demo is not an installable offline PWA.
- Four clearly identified sample tasks, no prefilled model responses. Remove samples in Connections for a clean workspace.
- Up to 200 tasks, 50 checklist steps and 50 notes per task, 15 most recent model responses per task, 200 journal events, 2 MB per workspace backup, 8,192 UTF-8 bytes per generation prompt. Runs are ordinary editable local records, not signed proof of model provenance.

## Test and release
```sh
npm test
npm run release:check
```
Core and bridge tests use Node's built-in runner. For interaction tests: install Python Playwright (`python -m pip install playwright`), then `python -m playwright install chromium` and run `python tests/browser.py`. Set `CHROMIUM_PATH` to use an existing compatible Chromium. `--screenshots` regenerates both real captures. The browser suite tests CRUD, handoffs, persistence, single-task pack privacy, merge preview/cancel, conflicts and repeat imports, recovery from two stale tabs and invalid saved data, 320/390 px mobile layouts, keyboard skip navigation, a provider-disabled real bridge, and the approval flow with a labelled provider fixture. No live model benchmark, cloud account or physical-phone result is claimed.

The static runtime is six files: `index.html`, `style.css`, `app.mjs`, `core.mjs`, `assets/mark.svg` and `assets/signal.svg`. Publish **only those files** for a static demo, preserving directories. The local server is a separate opt-in component. [Release manifest](release-files.json) · [License](LICENSE)
