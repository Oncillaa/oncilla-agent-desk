"""Opt-in true Chromium/HTTP local-bridge test. Requires Playwright + Chromium."""
import json
import os
from pathlib import Path
import subprocess
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright, expect

APP = Path(__file__).resolve().parents[1]
MOCK = r"""
import http from 'node:http';
import { once } from 'node:events';
import { createBridge } from './bridge/server.mjs';
const model = 'mock-fixture:tiny';
const mock = http.createServer(async (req, res) => {
  if(req.url === '/fixture-origin') {
    res.setHeader('content-type', 'text/html');
    return res.end('<title>Separate loopback origin</title>');
  }
  if(req.url === '/fixture-events') {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify(events));
  }
  let raw = '';
  for await (const chunk of req) raw += chunk;
  events.push({ path: req.url, body: raw && JSON.parse(raw) });
  res.setHeader('content-type', 'application/json');
  if(req.url === '/api/tags') return res.end(JSON.stringify({
    models: [{ name: model, size: 1024 }, { name: 'proxy-model:cloud', size: 100 }],
  }));
  if(req.url === '/api/chat') return res.end(JSON.stringify({
    done: true, message: { role: 'assistant', content: 'Synthetic result <img src=x onerror=alert(1)>.' },
  }));
  res.writeHead(404);
  res.end('{}');
});
const events = [];
mock.listen(0, '127.0.0.1');
await once(mock, 'listening');
const bridge = createBridge({ ollamaEnabled: true, ollamaPort: mock.address().port });
bridge.listen(0, '127.0.0.1');
await once(bridge, 'listening');
console.log(JSON.stringify({bridge: bridge.address().port, mock: mock.address().port}));
"""


def smoke():
    chromium = os.getenv("CHROMIUM_PATH")
    with subprocess.Popen(
        ["node", "--input-type=module", "-e", MOCK],
        cwd=APP, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    ) as server:
        try:
            greeting = server.stdout.readline()
            assert greeting, server.stderr.read()
            ports = json.loads(greeting)
            origin = f"http://127.0.0.1:{ports['bridge']}"
            mock = f"http://127.0.0.1:{ports['mock']}"
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=chromium)
                for width in (1440, 360):
                    context = browser.new_context(viewport={"width": width, "height": 900}, has_touch=(width == 360))
                    page = context.new_page()
                    page.set_default_timeout(5000)
                    errors, dialogs, requests = [], [], []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.dismiss()))
                    page.on("request", lambda request: requests.append(request.url))
                    events_url = mock + "/fixture-events"
                    previous_events = context.request.get(events_url).json()
                    response = page.goto(origin)
                    assert response and response.ok
                    expect(page.get_by_role("button", name="Подключения", exact=True)).to_be_visible()
                    assert context.request.get(events_url).json() == previous_events
                    page.get_by_role("button", name="Подключения", exact=True).click()
                    page.get_by_role("button", name="Проверить мост", exact=True).click()
                    expect(page.get_by_text("Мост подключён", exact=True)).to_be_visible()
                    assert context.request.get(events_url).json() == previous_events
                    page.get_by_role("button", name="Показать модели", exact=True).click()
                    expect(page.get_by_text("mock-fixture:tiny", exact=True)).to_be_visible()
                    expect(page.get_by_text("proxy-model:cloud", exact=True)).to_have_count(0)
                    page.get_by_role("button", name="Стол", exact=True).click()
                    page.locator('button[data-a="sel"][data-id="sample-2"]').click()
                    page.get_by_role("button", name="Проверить запрос", exact=True).click()
                    dialog = page.get_by_role("dialog")
                    expected_prompt = dialog.locator("pre.output").inner_text()
                    dialog.get_by_role("button", name="Отправить в Ollama", exact=True).click()
                    expect(dialog).to_be_visible()
                    assert [x["path"] for x in context.request.get(events_url).json()[len(previous_events):]] == ["/api/tags"]
                    dialog.get_by_role("checkbox").check()
                    dialog.get_by_role("button", name="Отправить в Ollama", exact=True).click()
                    expect(page.get_by_text("Synthetic result <img src=x onerror=alert(1)>.", exact=True)).to_be_visible()
                    events = context.request.get(events_url).json()[len(previous_events):]
                    assert [x["path"] for x in events] == ["/api/tags", "/api/tags", "/api/chat"], events
                    assert events[2]["body"]["model"] == "mock-fixture:tiny"
                    assert events[2]["body"]["messages"] == [{"role": "user", "content": expected_prompt}]
                    assert not errors and not dialogs, (errors, dialogs)
                    assert all(urlparse(url).netloc == urlparse(origin).netloc for url in requests), requests
                    assert page.evaluate("document.documentElement.scrollWidth") == width
                    foreign = context.new_page()
                    foreign.goto(mock + "/fixture-origin")
                    blocked = foreign.evaluate(
                        """async endpoint => { try { await fetch(endpoint, {method: 'POST',
                         headers: {'Content-Type':'application/json','X-Oncilla-Intent':'local-ollama'},
                         body:JSON.stringify({consent:true})}); return false; } catch { return true; } }""",
                        origin + "/api/ollama/models",
                    )
                    assert blocked and context.request.get(events_url).json()[len(previous_events):] == events
                    print(f"{width}px: no implicit provider traffic, explicit local run, escaped text, foreign origin blocked")
                    context.close()
                browser.close()
        finally:
            server.terminate()
            server.wait(timeout=5)


if __name__ == "__main__":
    smoke()
