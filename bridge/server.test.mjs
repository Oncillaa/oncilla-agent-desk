import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createBridge, MAX_PROMPT_BYTES, parseArgs } from './server.mjs';

const HOST = '127.0.0.1';
const DEFAULT_MODELS = [
  { name: 'qwen3:4b', size: 2_500_000_000 },
  { name: 'hf.co/demo/example:tiny', size: 100 },
];
const ACCEPT = { 'Content-Type': 'application/json', 'X-Oncilla-Intent': 'local-ollama' };
const ready = async (server, t) => {
  server.listen(0, HOST);
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return server.address().port;
};
const create = async (t, options) => {
  const server = createBridge(options);
  const port = await ready(server, t);
  return { port, origin: `http://${HOST}:${port}` };
};
async function call({ port, origin }, route, {
  method = 'GET', headers = {}, body, authorized = false, chunks, skipEnd = false,
} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: HOST, port, path: route, method, agent: false,
      headers: { ...(authorized ? { ...ACCEPT, Origin: origin } : {}), ...headers },
    }, res => {
      const received = [];
      res.on('data', chunk => received.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(received).toString('utf8');
        let json;
        try { json = JSON.parse(text); } catch {}
        if (skipEnd) req.destroy();
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (chunks) for (const chunk of chunks) req.write(chunk);
    if (!skipEnd) req.end(body === undefined || typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
}
const discover = (config, body = { consent: true }, headers) => call(config, '/api/ollama/models', {
  method: 'POST', authorized: true, body, headers,
});
const run = (config, body = { consent: true, model: 'qwen3:4b', prompt: 'Сделай краткий список.' }, headers) => call(config, '/api/ollama/run', {
  method: 'POST', authorized: true, body, headers,
});
function out(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
function expectError(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.json.ok, false);
  assert.equal(result.json.error.code, code);
  assert.equal(typeof result.json.error.message, 'string');
  assert.equal(result.headers['access-control-allow-origin'], undefined);
}
async function provider(t, intercept) {
  const operations = [];
  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const request = { path: req.url, method: req.method, headers: req.headers, raw };
      operations.push(request);
      if (intercept && await intercept(req, res, request)) return;
      if (req.url === '/api/tags' && req.method === 'GET') return out(res, { models: DEFAULT_MODELS });
      if (req.url === '/api/chat' && req.method === 'POST') {
        return out(res, { done: true, message: { role: 'assistant', content: '1. Проверить задачу.\n2. Выполнить.' } });
      }
      out(res, { error: 'invalid mock endpoint' }, 404);
    } catch { if (!res.destroyed) out(res, { error: 'mock error' }, 500); }
  });
  const port = await ready(server, t);
  return { port, operations };
}

test('CLI only accepts explicit enable and unprivileged loopback ports', () => {
  assert.deepEqual(parseArgs([]), { port: 8787, ollamaEnabled: false });
  assert.deepEqual(parseArgs(['--port', '9999', '--ollama']), { port: 9999, ollamaEnabled: true });
  for (const args of [
    ['--host', '0.0.0.0'], ['--host=127.0.0.1'], ['--ollama', '--ollama'],
    ['--ollama-url', 'http://example.test'], ['--port'], ['--port', '0'],
    ['--port', '00000'], ['--port', '1023'], ['--port', '65536'],
    ['--port', '9999', '--port', '9998'], ['--port', '123e4'], ['--port', ' 9999'],
  ]) assert.throws(() => parseArgs(args), args.join(' '));
});

test('static app entry and only the allowlisted assets are accessible', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'oncilla bridge тест '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'assets'));
  await writeFile(join(directory, 'index.html'), '<!doctype html><title>Agent Desk</title>');
  await writeFile(join(directory, 'app.mjs'), 'export const v=1;');
  await writeFile(join(directory, 'assets', 'mark.svg'), '<svg/>');
  await writeFile(join(directory, '.env'), 'KEY=do-not-expose');
  await writeFile(join(directory, 'assets', 'private.txt'), 'do-not-expose');
  const app = await create(t, { directory });
  const home = await call(app, '/?lang=ru');
  assert.equal(home.status, 200);
  assert.match(home.text, /Agent Desk/);
  assert.equal(home.headers['cache-control'], 'no-store');
  assert.match(home.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal(home.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(home.headers['x-frame-options'], 'DENY');
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  const head = await call(app, '/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  assert.equal(head.headers['content-length'], home.headers['content-length']);
  assert.match((await call(app, '/app.mjs')).headers['content-type'], /^text\/javascript/);
  assert.equal((await call(app, '/assets/mark.svg')).text, '<svg/>');
  for (const path of ['/.env', '/assets/private.txt', '/bridge/server.mjs', '/assets/../.env', '/assets/%2e%2e/.env', '/..%2f.env', '//example.test/app.mjs', 'http://example.test/app.mjs']) {
    const result = await call(app, path);
    expectError(result, 404, 'NOT_FOUND');
    assert.doesNotMatch(result.text, /do-not-expose/);
  }
  expectError(await call(app, '/', { method: 'POST' }), 405, 'METHOD');
});

test('health defaults to disabled and no consent request reaches the provider', async t => {
  const mock = await provider(t);
  const app = await create(t, { ollamaPort: mock.port });
  assert.deepEqual((await call(app, '/api/health')).json, { ok: true, version: 1, ollama: { enabled: false } });
  expectError(await discover(app), 403, 'DISABLED');
  expectError(await run(app), 403, 'DISABLED');
  assert.deepEqual(mock.operations, []);
});

test('rejects remote Host, remote/missing Origin, cross-site, preflight, and non-JSON requests', async t => {
  const mock = await provider(t);
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  expectError(await call(app, '/api/health', { headers: { Host: `evil.test:${app.port}` } }), 403, 'HOST_REJECTED');
  expectError(await call(app, '/api/health', { headers: { Host: `localhost:${app.port}` } }), 403, 'HOST_REJECTED');
  expectError(await discover(app, undefined, { Origin: 'https://evil.test' }), 403, 'ORIGIN_REQUIRED');
  expectError(await discover(app, undefined, { Origin: 'null' }), 403, 'ORIGIN_REQUIRED');
  expectError(await call(app, '/api/ollama/models', { method: 'POST', headers: ACCEPT, body: { consent: true } }), 403, 'ORIGIN_REQUIRED');
  expectError(await discover(app, undefined, { 'Sec-Fetch-Site': 'cross-site' }), 403, 'ORIGIN_REQUIRED');
  expectError(await discover(app, undefined, { 'X-Oncilla-Intent': 'other' }), 403, 'INTENT_REQUIRED');
  expectError(await discover(app, undefined, { 'Content-Type': 'text/plain' }), 415, 'CONTENT_TYPE');
  expectError(await discover(app, undefined, { 'Content-Encoding': 'gzip' }), 415, 'CONTENT_TYPE');
  expectError(await discover(app, undefined, { 'Content-Type': 'application/json; charset=utf-16' }), 415, 'CONTENT_TYPE');
  expectError(await call(app, '/api/ollama/run', { method: 'OPTIONS', headers: { Origin: 'https://evil.test' } }), 403, 'ORIGIN_REQUIRED');
  expectError(await call(app, '/api/ollama/run', { method: 'GET' }), 405, 'METHOD');
  assert.deepEqual(mock.operations, []);
});

test('explicit consent and exact request shape; bounds measured in UTF-8 bytes', async t => {
  const mock = await provider(t);
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  for (const body of [null, [], {}, { consent: false }, { consent: 'true' }, { consent: true, url: 'https://evil.test' }]) {
    expectError(await discover(app, body), 400, 'INVALID_INPUT');
  }
  for (const body of [
    { consent: false, model: 'qwen3:4b', prompt: 'Hi' },
    { consent: true, model: 'qwen3:4b', prompt: ' ' },
    { consent: true, model: 'qwen3:4b', prompt: 'пр'.repeat(Math.floor(MAX_PROMPT_BYTES / 4) + 1) },
    { consent: true, model: 'qwen3:4b', prompt: 'hi\u0000bye' },
    { consent: true, model: '<script>', prompt: 'Hi' },
    { consent: true, model: 'x'.repeat(161), prompt: 'Hi' },
    { consent: true, model: 'qwen3:4b', prompt: 'Hi', stream: true },
  ]) expectError(await run(app, body), 400, 'INVALID_INPUT');
  expectError(await discover(app, '{oops'), 400, 'INVALID_JSON');
  expectError(await call(app, '/api/ollama/models', { method: 'POST', authorized: true, body: Buffer.from([255]) }), 400, 'INVALID_JSON');
  assert.deepEqual(mock.operations, []);
});

test('discovery sanitizes shape, preserves original listed model IDs, does not disclose upstream data', async t => {
  const mock = await provider(t, (_req, res) => {
    out(res, {
      models: [...DEFAULT_MODELS,
        { name: 'qwen3:4b', size: 0 },
        { name: 'zero:latest', size: -1, hidden: 'SECRET_SENTINEL' },
        { name: 'bad\nname', size: 10 }, null,
      ],
      hidden: 'SECRET_SENTINEL',
    });
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  const result = await discover(app);
  assert.deepEqual(result.json, { ok: true, models: [DEFAULT_MODELS[1], DEFAULT_MODELS[0]] });
  assert.doesNotMatch(result.text, /SECRET_SENTINEL/);
  assert.equal(mock.operations.length, 1);
  assert.equal(mock.operations[0].path, '/api/tags');
  assert.equal(mock.operations[0].method, 'GET');
});

test('cloud tags, aliases, remote metadata and models with unknown/zero size are never sent for inference', async t => {
  const mock = await provider(t, (_req, res, request) => {
    if (request.path !== '/api/tags') return false;
    out(res, { models: [...DEFAULT_MODELS,
      { name: 'gemma4:cloud', size: 115_000 },
      { name: 'gpt-oss:120b-cloud', size: 115_000 },
      { name: 'alias:latest', model: 'gemma4:CLOUD', size: 115_000 },
      { name: 'remote:latest', remote_host: 'https://example.test', size: 115_000 },
      { name: 'remotealias:latest', remoteModel: 'gemma4', size: 115_000 },
      { name: 'remoteinfo:latest', details: { cloud_model: true }, size: 115_000 },
      { name: 'zero:latest', size: 0 },
      { name: 'unknown:latest' },
    ] });
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  assert.deepEqual((await discover(app)).json.models, [DEFAULT_MODELS[1], DEFAULT_MODELS[0]]);
  for (const model of ['gemma4:cloud', 'gpt-oss:120b-cloud']) {
    expectError(await run(app, { consent: true, model, prompt: 'Hi' }), 400, 'INVALID_INPUT');
  }
  for (const model of ['alias:latest', 'remote:latest', 'remotealias:latest', 'remoteinfo:latest', 'zero:latest', 'unknown:latest']) {
    expectError(await run(app, { consent: true, model, prompt: 'Hi' }), 404, 'MODEL_NOT_FOUND');
  }
  assert.equal(mock.operations.filter(r => r.path === '/api/chat').length, 0);
});

test('actual generation uses only installed models and fixed bounded text payload', async t => {
  const mock = await provider(t);
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  expectError(await run(app, { consent: true, model: 'absent:latest', prompt: 'Hi' }), 404, 'MODEL_NOT_FOUND');
  assert.deepEqual(mock.operations.map(r => [r.method, r.path]), [['GET', '/api/tags']]);
  const prompt = 'Сделай краткий список.';
  const result = await run(app, { consent: true, model: 'qwen3:4b', prompt }, {
    Cookie: 'NOT_FOR_UPSTREAM', Authorization: 'Bearer NOT_FOR_UPSTREAM',
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json.result.text, '1. Проверить задачу.\n2. Выполнить.');
  assert.equal(result.json.result.model, 'qwen3:4b');
  assert.equal(Number.isInteger(result.json.result.durationMs), true);
  assert.deepEqual(mock.operations.map(r => [r.method, r.path]), [
    ['GET', '/api/tags'], ['GET', '/api/tags'], ['POST', '/api/chat'],
  ]);
  assert.deepEqual(JSON.parse(mock.operations[2].raw), {
    model: 'qwen3:4b', messages: [{ role: 'user', content: prompt }],
    stream: false, options: { num_predict: 512, num_ctx: 4096 },
  });
  assert.equal(mock.operations[2].headers.cookie, undefined);
  assert.equal(mock.operations[2].headers.authorization, undefined);
  assert.doesNotMatch((await call(app, '/api/health')).text, /Сделай|Проверить/);
});

test('requests larger than the fixed transport cap, and slow request bodies, are rejected early', async t => {
  const mock = await provider(t);
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port, bodyTimeoutMs: 100 });
  expectError(await call(app, '/api/ollama/models', {
    method: 'POST', authorized: true, headers: { 'Content-Length': '999999' }, body: '{}',
  }), 413, 'BODY_TOO_LARGE');
  expectError(await call(app, '/api/ollama/models', {
    method: 'POST', authorized: true, chunks: ['x'.repeat(30_000), 'x'.repeat(30_000)],
  }), 413, 'BODY_TOO_LARGE');
  expectError(await call(app, '/api/ollama/models', {
    method: 'POST', authorized: true, chunks: ['{"consent":'], skipEnd: true,
  }), 408, 'BODY_TIMEOUT');
  assert.deepEqual(mock.operations, []);
});

test('redirects and error bodies from model service are never followed or exposed', async t => {
  const mock = await provider(t, (_req, res) => {
    res.writeHead(302, { Location: 'http://example.test/not-allowed' });
    res.end('UPSTREAM_SECRET');
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  const result = await discover(app);
  expectError(result, 502, 'PROVIDER_RESPONSE');
  assert.doesNotMatch(result.text, /UPSTREAM_SECRET|example\.test/);
  assert.equal(mock.operations.length, 1);
});

test('invalid provider MIME, malformed JSON, and large chunked responses are bounded', async t => {
  let index = 0;
  const mock = await provider(t, (_req, res) => {
    const step = index++;
    if (step === 0) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('UNSAFE'); }
    else if (step === 1) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{malformed'); }
    else {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      for (let i = 0; i < 10; i++) res.write('x'.repeat(64 * 1024));
      res.end();
    }
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port });
  expectError(await discover(app), 502, 'PROVIDER_RESPONSE');
  expectError(await discover(app), 502, 'PROVIDER_RESPONSE');
  expectError(await discover(app), 502, 'PROVIDER_TOO_LARGE');
});

test('timeouts stop the provider request and release the one-operation lock', async t => {
  let started;
  const startedPromise = new Promise(resolve => { started = resolve; });
  let providerClosed;
  const closedPromise = new Promise(resolve => { providerClosed = resolve; });
  const mock = await provider(t, (_req, res, request) => {
    if (request.path !== '/api/chat') return false;
    res.once('close', providerClosed);
    started();
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port, generationTimeoutMs: 300 });
  const pending = run(app);
  await startedPromise;
  expectError(await run(app), 409, 'BUSY');
  expectError(await discover(app), 409, 'BUSY');
  expectError(await pending, 504, 'PROVIDER_TIMEOUT');
  await closedPromise;
  assert.equal((await discover(app)).status, 200);
});

test('a disconnect cancels upstream generation without retaining provider details', async t => {
  let markStarted;
  let markClosed;
  const started = new Promise(resolve => { markStarted = resolve; });
  const closed = new Promise(resolve => { markClosed = resolve; });
  const mock = await provider(t, (_req, res, r) => {
    if (r.path !== '/api/chat') return false;
    res.once('close', markClosed);
    markStarted();
    return true;
  });
  const app = await create(t, { ollamaEnabled: true, ollamaPort: mock.port, generationTimeoutMs: 2000 });
  const req = http.request({
    hostname: HOST, port: app.port, path: '/api/ollama/run', method: 'POST', agent: false,
    headers: { ...ACCEPT, Origin: app.origin },
  });
  req.on('error', () => {});
  req.end(JSON.stringify({ consent: true, model: 'qwen3:4b', prompt: 'Disconnect demo' }));
  await started;
  req.destroy();
  await closed;
  assert.equal((await discover(app)).status, 200);
});

test('missing provider is an honest no-service result', async t => {
  const temporary = http.createServer();
  temporary.listen(0, HOST);
  await once(temporary, 'listening');
  const absentPort = temporary.address().port;
  await new Promise(resolve => temporary.close(resolve));
  const app = await create(t, { ollamaEnabled: true, ollamaPort: absentPort });
  expectError(await discover(app), 503, 'PROVIDER_OFFLINE');
});
