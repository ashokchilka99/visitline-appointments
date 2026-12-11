import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createVisitlineServer } from '../server.js';

const patient = { name: 'Jamie Example', mobile: '+12025550199' };

async function testDirectory(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'visitline-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

async function startServer(dataDir) {
  const server = createVisitlineServer({ dataDir, demo: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = 'http://127.0.0.1:' + server.address().port;

  return {
    request(method, path, body) {
      return fetch(baseUrl + path, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}

async function register(api, details = patient) {
  const response = await api.request('POST', '/api/appointments', details);
  assert.equal(response.status, 201);
  return (await response.json()).entry;
}

async function openDisplayEvents(api) {
  const response = await api.request('GET', '/api/events?view=display');
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';

  return {
    async nextState() {
      for (;;) {
        const boundary = pending.indexOf('\n\n');
        if (boundary !== -1) {
          const message = pending.slice(0, boundary);
          pending = pending.slice(boundary + 2);
          if (message.startsWith('event: state\n')) return JSON.parse(message.split('\ndata: ')[1]);
        } else {
          const { done, value } = await reader.read();
          assert.equal(done, false, 'The server closed the event stream before delivering a state.');
          pending += decoder.decode(value, { stream: true });
        }
      }
    },
  };
}

test('validates patient registration, then edits and deletes a waiting ticket', async (t) => {
  const api = await startServer(await testDirectory(t));
  try {
    const invalid = await api.request('POST', '/api/appointments', { ...patient, mobile: '123' });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /10 to 15 digits/);

    const entry = await register(api);
    assert.equal(entry.number, 'A-001');
    const edit = await api.request('PATCH', '/api/appointments/' + entry.id, { ...patient, name: 'Jamie Edited' });
    assert.equal(edit.status, 200);
    assert.equal((await edit.json()).entry.name, 'Jamie Edited');
    assert.equal((await api.request('DELETE', '/api/appointments/' + entry.id)).status, 200);
    assert.deepEqual((await (await api.request('GET', '/api/desk')).json()).entries, []);
  } finally {
    await api.close();
  }
});

test('takes the first waiting ticket, rejects a parallel call, and sends no mobile to the display', async (t) => {
  const api = await startServer(await testDirectory(t));
  try {
    const events = await openDisplayEvents(api);
    assert.equal((await events.nextState()).waitingCount, 0);
    const first = await register(api);
    const registration = await events.nextState();
    assert.equal(registration.waitingCount, 1);
    assert.equal(Object.hasOwn(registration.latest, 'mobile'), false);

    const second = await register(api, { ...patient, name: 'Taylor Example' });
    assert.equal((await events.nextState()).waitingCount, 2);
    const attempts = await Promise.all([
      api.request('POST', '/api/call-next'),
      api.request('POST', '/api/call-next'),
    ]);
    assert.deepEqual(attempts.map((response) => response.status).sort(), [200, 409]);
    const called = await events.nextState();
    assert.equal(called.active.id, first.id);
    assert.equal(called.waitingCount, 1);
    assert.equal(Object.hasOwn(called.active, 'mobile'), false);

    const display = await (await api.request('GET', '/api/display')).json();
    assert.equal(display.active.id, first.id);
    assert.equal(Object.hasOwn(display.active, 'mobile'), false);
    assert.equal((await api.request('POST', '/api/appointments/' + first.id + '/complete')).status, 200);
    const next = await api.request('POST', '/api/call-next');
    assert.equal((await next.json()).entry.id, second.id);
  } finally {
    await api.close();
  }
});

test('stores the queue and ticket sequence in KSchema JSON across a restart', async (t) => {
  const dataDir = await testDirectory(t);
  const before = await startServer(dataDir);
  try {
    const entry = await register(before);
    assert.equal((await before.request('POST', '/api/appointments/' + entry.id + '/call')).status, 200);
  } finally {
    await before.close();
  }

  const saved = JSON.parse(await readFile(join(dataDir, 'queue.json'), 'utf8'));
  assert.equal(saved[0].pk, 1);
  assert.equal(saved[0].state.nextNumber, 2);
  assert.equal(saved[0].state.lastCallSequence, 1);

  const after = await startServer(dataDir);
  try {
    const display = await (await after.request('GET', '/api/display')).json();
    assert.equal(display.active.number, 'A-001');
    assert.equal(display.lastCallSequence, 1);
    assert.equal((await register(after)).number, 'A-002');
  } finally {
    await after.close();
  }
});
