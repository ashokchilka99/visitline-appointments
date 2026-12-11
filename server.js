import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { kschema } from '@keshavsoft/kschema';
import { changeQueue, demoQueue, deskState, displayState, emptyQueue, QueueError } from './public/model.js';

const projectDir = dirname(fileURLToPath(import.meta.url));
const publicDir = join(projectDir, 'public');
const schemaDir = join(projectDir, 'schemas');
const snapshotId = 1;
const bodyLimit = 8_192;
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

function queueTable(dataDir) {
  kschema.loadConfig({ DataPath: dataDir, SchemaPath: schemaDir });
  return kschema.table('queue');
}

function openQueue(dataDir, demo) {
  mkdirSync(dataDir, { recursive: true });
  const filename = join(dataDir, 'queue.json');
  const existing = queueTable(dataDir).query.findByPk(snapshotId);

  function save(state, initialize = false) {
    // KSchema writes a complete JSON array. Stage it beside the live file so an interrupted write leaves the previous snapshot intact.
    const stagingDir = mkdtempSync(join(dataDir, '.queue-'));
    const stagedFile = join(stagingDir, 'queue.json');
    try {
      const snapshot = { pk: snapshotId, state };
      if (initialize) {
        queueTable(stagingDir).mutate.insertWithChecks(snapshot);
      } else {
        copyFileSync(filename, stagedFile);
        queueTable(stagingDir).mutate.updateWithChecks(snapshotId, snapshot);
      }
      renameSync(stagedFile, filename);
    } finally {
      try {
        unlinkSync(stagedFile);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      rmdirSync(stagingDir);
    }
  }

  if (existing) return { initialState: existing.state, save };
  const initialState = demo ? demoQueue() : emptyQueue();
  save(initialState, true);
  return { initialState, save };
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readPatient(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new QueueError(415, 'Send patient details as JSON.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= bodyLimit) chunks.push(chunk);
  }
  if (size > bodyLimit) throw new QueueError(413, 'Patient details are too large.');
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new QueueError(400, 'Send a valid JSON object.');
  }
}

async function servePublic(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const page = { '/': '/index.html', '/operator': '/index.html', '/desk': '/index.html', '/display': '/display.html' }[pathname];
  const asset = page ?? pathname;
  if (!/^\/(?:[\w-]+\/)*[\w.-]+$/.test(asset)) return false;
  const contentType = contentTypes[extname(asset)];
  if (!contentType) return false;

  let body;
  try {
    body = await readFile(join(publicDir, asset));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return false;
    throw error;
  }
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
  return true;
}

export function createVisitlineServer({
  demo = process.env.VISITLINE_DEMO === '1',
  dataDir = process.env.VISITLINE_DATA_DIR || join(projectDir, demo ? 'data-demo' : 'data'),
} = {}) {
  const store = openQueue(resolve(dataDir), demo);
  let state = store.initialState;
  const streams = new Map();

  function snapshot(view) {
    return view === 'display' ? displayState(state) : deskState(state, demo);
  }

  function stateEvent(view) {
    return `event: state\ndata: ${JSON.stringify(snapshot(view))}\n\n`;
  }

  function subscribe(response, view) {
    if (view !== 'desk' && view !== 'display') throw new QueueError(400, 'Choose a desk or display view.');
    response.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    response.on('close', () => streams.delete(response));
    streams.set(response, view);
    response.write(`retry: 2000\n\n${stateEvent(view)}`);
  }

  function mutate(response, operation) {
    const result = changeQueue(state, operation);
    store.save(result.state);
    state = result.state;

    const events = { desk: stateEvent('desk'), display: stateEvent('display') };
    for (const [stream, view] of streams) {
      if (stream.writableLength > 1_048_576) stream.destroy();
      else if (!stream.destroyed) stream.write(events[view]);
    }
    sendJson(response, operation.type === 'register' ? 201 : 200, { state: snapshot('desk'), entry: result.entry });
  }

  async function handle(request, response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const method = request.method;

    if (method === 'GET') {
      if (pathname === '/api/health') return sendJson(response, 200, { ok: true });
      if (pathname === '/api/desk') return sendJson(response, 200, snapshot('desk'));
      if (pathname === '/api/display') return sendJson(response, 200, snapshot('display'));
      if (pathname === '/api/events') return subscribe(response, searchParams.get('view'));
    }

    if (method === 'POST' && pathname === '/api/appointments') {
      return mutate(response, { type: 'register', patient: await readPatient(request) });
    }
    if (method === 'POST' && pathname === '/api/call-next') {
      return mutate(response, { type: 'call-next' });
    }
    const appointment = /^\/api\/appointments\/(A-\d+)(?:\/(call|complete|return))?$/.exec(pathname);
    if (appointment) {
      const [, id, action] = appointment;
      if (action && method === 'POST') return mutate(response, { type: action, id });
      if (!action && method === 'PATCH') {
        return mutate(response, { type: 'edit', id, patient: await readPatient(request) });
      }
      if (!action && method === 'DELETE') return mutate(response, { type: 'remove', id });
    }

    if (await servePublic(request, response, pathname)) return;
    sendJson(response, 404, { error: 'This page or action does not exist.' });
  }

  const server = createServer({ requestTimeout: 30_000 }, (request, response) => {
    handle(request, response).catch((error) => {
      if (!(error instanceof QueueError)) console.error(error);
      if (response.destroyed) return;
      if (response.headersSent) return response.destroy();
      if (error instanceof QueueError) return sendJson(response, error.status, { error: error.message });
      sendJson(response, 500, { error: 'The server could not process the request.' });
    });
  });
  const heartbeat = setInterval(() => {
    for (const stream of streams.keys()) {
      if (!stream.destroyed && !stream.writableNeedDrain) stream.write(': heartbeat\n\n');
    }
  }, 15_000).unref();
  server.on('close', () => clearInterval(heartbeat));
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT ?? 3000);
  const server = createVisitlineServer({ demo: process.argv.includes('--demo') || process.env.VISITLINE_DEMO === '1' });
  server.listen(port, host, () => {
    console.log(`Visitline listening on http://${host}:${server.address().port}`);
  });
}
