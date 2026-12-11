import { changeQueue, demoQueue, deskState, displayState } from './model.js';
import { mode } from './deployment.js';

const browserMode = mode === 'browser';
const endpoint = new URL('./api/', location.href);
const demoKey = 'visitline:assessment-demo:v1';
const demoEvent = 'visitline:queue-updated';

function loadDemo() {
  const raw = localStorage.getItem(demoKey);
  if (raw) return JSON.parse(raw);
  const seeded = demoQueue();
  localStorage.setItem(demoKey, JSON.stringify(seeded));
  return seeded;
}

async function request(path, options) {
  const response = await fetch(new URL(path, endpoint), { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || body?.message || 'The appointment service could not complete that request.');
  return body;
}

export async function updateQueue(operation) {
  if (browserMode) {
    const write = () => {
      const { state, entry } = changeQueue(loadDemo(), operation);
      localStorage.setItem(demoKey, JSON.stringify(state));
      window.dispatchEvent(new Event(demoEvent));
      return { state: deskState(state, true), entry };
    };
    return navigator.locks ? navigator.locks.request(demoKey, write) : write();
  }

  const { type, id, patient } = operation;
  const record = id ? 'appointments/' + encodeURIComponent(id) : 'appointments';
  if (type === 'call-next') return request('call-next', { method: 'POST' });
  if (type === 'remove') return request(record, { method: 'DELETE' });
  if (type === 'register' || type === 'edit') {
    return request(record, {
      method: type === 'register' ? 'POST' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patient),
    });
  }
  return request(record + '/' + type, { method: 'POST' });
}

export function watchQueue(view, { state, status }) {
  let lastVersion = -1;
  let lastStatus;
  let stopped = false;

  function reportStatus(value) {
    if (!stopped && value !== lastStatus) {
      lastStatus = value;
      status(value);
    }
  }

  function reportState(snapshot) {
    if (!stopped && Number.isInteger(snapshot?.version) && snapshot.version > lastVersion) {
      lastVersion = snapshot.version;
      state(snapshot);
    }
  }

  reportStatus('connecting');
  if (browserMode) {
    function refresh() {
      try {
        const snapshot = loadDemo();
        reportState(view === 'display' ? displayState(snapshot) : deskState(snapshot, true));
        reportStatus('online');
      } catch {
        reportStatus('offline');
      }
    }
    function onStorage(event) {
      if (event.key === demoKey || event.key === null) refresh();
    }
    refresh();
    addEventListener('storage', onStorage);
    addEventListener(demoEvent, refresh);
    return () => {
      stopped = true;
      removeEventListener('storage', onStorage);
      removeEventListener(demoEvent, refresh);
    };
  }

  let source;
  let inFlight = false;
  async function refresh() {
    if (stopped || inFlight) return;
    inFlight = true;
    try {
      reportState(await request(view, { signal: AbortSignal.timeout(6000) }));
      reportStatus('online');
    } catch {
      reportStatus('offline');
    } finally {
      inFlight = false;
    }
  }

  refresh();
  if (typeof EventSource === 'function') {
    source = new EventSource(new URL('events?view=' + view, endpoint));
    source.addEventListener('state', (event) => {
      try {
        reportState(JSON.parse(event.data));
        reportStatus('online');
      } catch {
        refresh();
      }
    });
    source.onerror = refresh;
  }
  const timer = setInterval(() => {
    if (!source || source.readyState !== EventSource.OPEN) refresh();
  }, 2500);

  return () => {
    stopped = true;
    source?.close();
    clearInterval(timer);
  };
}
