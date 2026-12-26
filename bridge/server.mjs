import http from 'node:http';
import { open } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 8787;
const OLLAMA_PORT = 11434;
const MAX_REQUEST_BYTES = 56 * 1024;
const MAX_PROVIDER_BYTES = 512 * 1024;
const MAX_STATIC_BYTES = 2 * 1024 * 1024;
export const MAX_PROMPT_BYTES = 8192;
const MAX_RESULT_BYTES = 48 * 1024;
const INTENT = 'local-ollama';
const APP_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UTF8 = new TextDecoder('utf-8', { fatal: true });

const PUBLIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/assets/rainline-hero.jpg', ['assets/rainline-hero.jpg', 'image/jpeg; charset=utf-8']],
  ['/assets/rainline-loop.webp', ['assets/rainline-loop.webp', 'image/webp; charset=utf-8']],
  ['/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
  ['/core.mjs', ['core.mjs', 'text/javascript; charset=utf-8']],
  ['/assets/mark.svg', ['assets/mark.svg', 'image/svg+xml']],
  ['/assets/signal.svg', ['assets/signal.svg', 'image/svg+xml']],
]);
const BASE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:", "connect-src 'self'", "font-src 'self'",
    "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
  ].join('; '),
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
});

class Failure extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code, message) => new Failure(status, code, message);
const invalid = () => fail(400, 'INVALID_INPUT', 'Choose a listed model, enter a valid prompt, and confirm the local request.');
const providerResponse = () => fail(502, 'PROVIDER_RESPONSE', 'Ollama did not return a valid response.');
const providerTimeout = () => fail(504, 'PROVIDER_TIMEOUT', 'Ollama did not respond before the local time limit.');
const providerOffline = () => fail(503, 'PROVIDER_OFFLINE', 'Could not reach Ollama at 127.0.0.1:11434.');
const requestTooLarge = () => fail(413, 'BODY_TOO_LARGE', 'The local request is too large.');

function reply(res, status, value, { close = false } = {}) {
  if (res.destroyed || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length, ...(close ? { Connection: 'close' } : {}),
  });
  res.end(body);
}
function reject(res, error) {
  const err = error instanceof Failure
    ? error : fail(500, 'INTERNAL', 'The local bridge could not complete this request.');
  // Never send upstream bodies, stacks, paths, request text, or headers in errors.
  reply(res, err.status, { ok: false, error: { code: err.code, message: err.message } }, { close: true });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function exactKeys(value, keys) {
  return isRecord(value) && Object.keys(value).length === keys.length
    && keys.every(key => Object.hasOwn(value, key));
}
function safeModelName(value) {
  // Official Ollama model names can include registries, namespaces, and tags.
  // Never use the value as a pathname, host, command, or log string.
  return typeof value === 'string' && value.length <= 160
    && /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value);
}
// Ollama can route to its cloud even through localhost. Exclude cloud-like
// tags/aliases and service-reported remote metadata; the user must separately
// disable Ollama's cloud features. Metadata from the trusted process is not
// proof of the underlying process configuration.
function localName(value) {
  return safeModelName(value) && !/(?:^|[.:/_-])cloud(?:$|[.:/_-])/i.test(value);
}
function reportsRemote(value) {
  return isRecord(value) && Object.entries(value).some(([key, info]) =>
    /^(remote|cloud)/.test(key.toLowerCase().replace(/[^a-z]/g, ''))
      && info !== null && info !== false && info !== '' && info !== undefined);
}
const jsonContent = /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i;

function validatePost(req, origin) {
  if (req.headers.origin !== origin || (req.headers['sec-fetch-site'] !== undefined
    && req.headers['sec-fetch-site'] !== 'same-origin')) {
    throw fail(403, 'ORIGIN_REQUIRED', 'The request must originate from the local Agent Desk page.');
  }
  if (req.headers['x-oncilla-intent'] !== INTENT) {
    throw fail(403, 'INTENT_REQUIRED', 'An explicit local Ollama request is required.');
  }
  if (!jsonContent.test(req.headers['content-type'] ?? '')
    || ![undefined, 'identity'].includes(req.headers['content-encoding'])) {
    throw fail(415, 'CONTENT_TYPE', 'Send an uncompressed UTF-8 JSON request.');
  }
}

function readJson(req, timeoutMs) {
  const size = req.headers['content-length'];
  if (size !== undefined && (!/^\d+$/.test(size) || Number(size) > MAX_REQUEST_BYTES)) {
    req.resume();
    return Promise.reject(requestTooLarge());
  }
  return new Promise((resolveBody, rejectBody) => {
    let count = 0;
    let chunks = [];
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('aborted', onAborted);
      // The response closes its connection on rejection; drain any pending bytes.
      if (error) req.resume();
      chunks = [];
      error ? rejectBody(error) : resolveBody(value);
    };
    const onData = chunk => {
      count += chunk.length;
      if (count > MAX_REQUEST_BYTES) return finish(requestTooLarge());
      chunks.push(chunk);
    };
    const onEnd = () => {
      let body;
      try { body = JSON.parse(UTF8.decode(Buffer.concat(chunks, count))); }
      catch { return finish(fail(400, 'INVALID_JSON', 'Send a valid UTF-8 JSON object.')); }
      finish(null, body);
    };
    const onAborted = () => finish(fail(400, 'BODY_ABORTED', 'The request was not received completely.'));
    const timer = setTimeout(() => finish(fail(408, 'BODY_TIMEOUT', 'The local request body did not arrive in time.')), timeoutMs);
    timer.unref();
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('aborted', onAborted);
    req.once('error', onAborted);
  });
}

function requestOllama({ port, path, body, timeoutMs, signal }) {
  // Paths are internal constants. Literal IP, no DNS, proxies, redirects,
  // user-controlled headers, shell commands, or outbound credentials.
  const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
  return new Promise((resolveResult, rejectResult) => {
    let done = false;
    let response;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) {
        response?.destroy();
        request.destroy();
        rejectResult(error);
      } else {
        resolveResult(value);
      }
    };
    const request = http.request({
      hostname: HOST, port, path, method: data ? 'POST' : 'GET',
      agent: false, signal, maxHeaderSize: 8192,
      headers: {
        Accept: 'application/json', 'Accept-Encoding': 'identity',
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}),
      },
    }, incoming => {
      response = incoming;
      const length = incoming.headers['content-length'];
      if (incoming.statusCode !== 200 || !jsonContent.test(incoming.headers['content-type'] ?? '')
        || ![undefined, 'identity'].includes(incoming.headers['content-encoding'])) {
        return finish(providerResponse());
      }
      if (length !== undefined && Number(length) > MAX_PROVIDER_BYTES) {
        return finish(fail(502, 'PROVIDER_TOO_LARGE', 'The local provider response exceeded the size limit.'));
      }
      let count = 0;
      const chunks = [];
      incoming.on('data', chunk => {
        if (done) return;
        count += chunk.length;
        if (count > MAX_PROVIDER_BYTES) {
          finish(fail(502, 'PROVIDER_TOO_LARGE', 'The local provider response exceeded the size limit.'));
        } else {
          chunks.push(chunk);
        }
      });
      incoming.on('error', () => finish(providerResponse()));
      incoming.on('aborted', () => finish(providerResponse()));
      incoming.on('end', () => {
        if (done) return;
        let result;
        try { result = JSON.parse(UTF8.decode(Buffer.concat(chunks, count))); }
        catch { return finish(providerResponse()); }
        if (!isRecord(result)) return finish(providerResponse());
        finish(null, result);
      });
    });
    const timer = setTimeout(() => finish(providerTimeout()), timeoutMs);
    timer.unref();
    request.on('error', () => finish(providerOffline()));
    request.end(data);
  });
}
function activeModels(upstream) {
  if (!Array.isArray(upstream.models)) throw providerResponse();
  const found = new Map();
  for (const item of upstream.models) {
    if (!isRecord(item) || !localName(item.name) || found.has(item.name)
      || (Object.hasOwn(item, 'model') && !localName(item.model))
      || !Number.isSafeInteger(item.size) || item.size <= 0
      || reportsRemote(item) || reportsRemote(item.details)) continue;
    found.set(item.name, { name: item.name, size: item.size });
    if (found.size >= 100) break;
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

async function serveFile(req, res, directory, entry) {
  const [file, type] = entry;
  let handle;
  let bytes;
  try {
    handle = await open(join(directory, file), 'r');
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_STATIC_BYTES) throw Error();
    // Read exactly the stat'd size so a concurrent change cannot exceed the limit.
    const dest = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < dest.length) {
      const { bytesRead } = await handle.read(dest, offset, dest.length - offset, offset);
      if (!bytesRead) throw Error();
      offset += bytesRead;
    }
    bytes = dest;
  } catch {
    throw fail(404, 'NOT_FOUND', 'The requested local app file was not found.');
  } finally {
    if (handle) await handle.close();
  }
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(200, {
    ...BASE_HEADERS, 'Content-Type': type, 'Content-Length': bytes.length,
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

// Factory returns an unbound server for tests or server.mjs's CLI. Only the
// trusted JS caller may change internal fixture options; the CLI always uses
// the constant local Ollama host/port, and the HTTP API never accepts either.
export function createBridge({
  ollamaEnabled = false,
  directory = APP_DIRECTORY,
  ollamaPort = OLLAMA_PORT,
  modelTimeoutMs = 5000,
  generationTimeoutMs = 120_000,
  bodyTimeoutMs = 6000,
} = {}) {
  let activeOperation = false;
  const server = http.createServer({
    requestTimeout: 15_000, headersTimeout: 8000, keepAliveTimeout: 3500,
    maxHeaderSize: 8192,
  }, (req, res) => {
    // Don't retain the connection if there is an unexpected error.
    void handle(req, res).catch(error => reject(res, error));
  });
  server.maxHeadersCount = 40;
  server.maxConnections = 32;
  server.on('checkContinue', (_req, res) => reject(res, fail(417, 'EXPECTATION', 'Expect is not supported.')));
  server.on('checkExpectation', (_req, res) => reject(res, fail(417, 'EXPECTATION', 'Expect is not supported.')));

  async function handle(req, res) {
    const port = server.address()?.port;
    const host = `${HOST}:${port}`;
    const origin = `http://${host}`;
    if (!port || req.socket.remoteAddress !== HOST || req.headers.host !== host) {
      throw fail(403, 'HOST_REJECTED', 'Open the bridge using its exact 127.0.0.1 address.');
    }
    if (req.headers.origin !== undefined && req.headers.origin !== origin) {
      throw fail(403, 'ORIGIN_REQUIRED', 'The request must originate from the local Agent Desk page.');
    }
    if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.length > 2048) {
      throw fail(404, 'NOT_FOUND', 'This local endpoint does not exist.');
    }
    const route = req.url.split('?', 1)[0];
    const asset = PUBLIC_FILES.get(route);
    const health = route === '/api/health';
    const discover = route === '/api/ollama/models';
    const run = route === '/api/ollama/run';
    if (!(asset || health || discover || run)) {
      throw fail(404, 'NOT_FOUND', 'This local endpoint does not exist.');
    }
    if (asset) {
      if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, 'METHOD', 'Only GET and HEAD are supported here.');
      return serveFile(req, res, directory, asset);
    }
    if (health) {
      if (req.method !== 'GET') throw fail(405, 'METHOD', 'Only GET is supported here.');
      return reply(res, 200, { ok: true, version: 1, ollama: { enabled: ollamaEnabled === true } });
    }
    if (req.method !== 'POST') throw fail(405, 'METHOD', 'Only POST is supported here.');
    validatePost(req, origin);
    if (ollamaEnabled !== true) throw fail(403, 'DISABLED', 'Restart the local bridge with --ollama to enable Ollama.');
    const body = await readJson(req, bodyTimeoutMs);
    const keys = discover ? ['consent'] : ['consent', 'model', 'prompt'];
    if (!exactKeys(body, keys) || body.consent !== true) throw invalid();
    if (run && (!localName(body.model) || typeof body.prompt !== 'string'
      || !body.prompt.trim() || Buffer.byteLength(body.prompt, 'utf8') > MAX_PROMPT_BYTES
      || /[\u0000]/.test(body.prompt))) throw invalid();
    if (res.destroyed) return;
    if (activeOperation) throw fail(409, 'BUSY', 'Another local Ollama request is in progress.');
    activeOperation = true;
    const controller = new AbortController();
    const disconnect = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once('close', disconnect);
    try {
      const models = activeModels(await requestOllama({
        port: ollamaPort, path: '/api/tags', timeoutMs: modelTimeoutMs, signal: controller.signal,
      }));
      if (discover) return reply(res, 200, { ok: true, models });
      if (!models.some(item => item.name === body.model)) {
        throw fail(404, 'MODEL_NOT_FOUND', 'That model is not in the installed local model list. Refresh the list.');
      }
      const started = performance.now();
      const generated = await requestOllama({
        port: ollamaPort, path: '/api/chat', timeoutMs: generationTimeoutMs, signal: controller.signal,
        body: {
          model: body.model,
          messages: [{ role: 'user', content: body.prompt }],
          stream: false,
          options: { num_predict: 512, num_ctx: 4096 },
        },
      });
      if (generated.done !== true || !isRecord(generated.message)
        || generated.message.role !== 'assistant' || typeof generated.message.content !== 'string'
        || !generated.message.content.trim()) throw providerResponse();
      if (Buffer.byteLength(generated.message.content, 'utf8') > MAX_RESULT_BYTES) {
        throw fail(502, 'PROVIDER_TOO_LARGE', 'The local model output exceeded the size limit.');
      }
      return reply(res, 200, {
        ok: true, result: {
          model: body.model, text: generated.message.content,
          durationMs: Math.max(0, Math.round(performance.now() - started)),
        },
      });
    } finally {
      activeOperation = false;
      res.off('close', disconnect);
    }
  }
  return server;
}

export function parseArgs(args) {
  let port = DEFAULT_PORT;
  let ollamaEnabled = false;
  let hasPort = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--ollama' && !ollamaEnabled) ollamaEnabled = true;
    else if (arg === '--port' && !hasPort) {
      const raw = args[++i];
      if (!/^\d{4,5}$/.test(raw ?? '') || Number(raw) < 1024 || Number(raw) > 65535) throw Error('Invalid port.');
      port = Number(raw);
      hasPort = true;
    } else throw Error('Unsupported or duplicate option.');
  }
  return { port, ollamaEnabled };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const usage = 'Usage: node bridge/server.mjs [--ollama] [--port 8787]';
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
  } else {
    try {
      const { port, ollamaEnabled } = parseArgs(args);
      const server = createBridge({ ollamaEnabled });
      server.once('error', error => {
        console.error(error.code === 'EADDRINUSE' ? 'The local bridge port is already in use.' : 'The local bridge could not start.');
        process.exitCode = 1;
      });
      server.listen(port, HOST, () => {
        console.log(`Agent Desk: http://${HOST}:${port}/ (Ollama ${ollamaEnabled ? 'enabled' : 'disabled'})`);
        if (ollamaEnabled) console.log('Use only a trusted Ollama process at 127.0.0.1:11434 with its cloud features disabled.');
      });
    } catch {
      console.error(usage);
      process.exitCode = 1;
    }
  }
}
