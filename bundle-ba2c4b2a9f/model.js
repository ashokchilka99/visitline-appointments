export class QueueError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function emptyQueue() {
  return { version: 0, nextNumber: 1, lastCallSequence: 0, lastChangedId: null, entries: [] };
}

function patientDetails(input) {
  if (!input || typeof input.name !== 'string' || typeof input.mobile !== 'string') {
    throw new QueueError(400, 'Enter a patient name and mobile number.');
  }
  const name = input.name.trim().replace(/\s+/g, ' ');
  const mobile = input.mobile.trim();
  if (name.length < 2 || name.length > 80 || !/\p{L}/u.test(name)) {
    throw new QueueError(400, 'Enter a patient name between 2 and 80 characters.');
  }
  const digits = mobile.replace(/\D/g, '');
  if (!/^\+?[\d\s().-]+$/.test(mobile) || mobile.length > 25 || digits.length < 10 || digits.length > 15) {
    throw new QueueError(400, 'Enter a mobile number with 10 to 15 digits.');
  }
  return { name, mobile: (mobile.startsWith('+') ? '+' : '') + digits };
}

export function changeQueue(state, operation, now = new Date().toISOString()) {
  const next = structuredClone(state);
  const { type, id, patient } = operation;
  const active = next.entries.find((entry) => entry.status === 'called');
  const selected = type === 'call-next' ? next.entries.find((entry) => entry.status === 'waiting')
    : next.entries.find((entry) => entry.id === id);
  let entry = selected;

  switch (type) {
    case 'register': {
      const details = patientDetails(patient);
      const number = 'A-' + String(next.nextNumber).padStart(3, '0');
      entry = { id: number, number, ...details, status: 'waiting', createdAt: now, calledAt: null, completedAt: null };
      next.nextNumber += 1;
      next.entries.push(entry);
      break;
    }
    case 'edit':
    case 'remove': {
      if (!entry) throw new QueueError(404, 'This appointment could not be found.');
      if (entry.status !== 'waiting') throw new QueueError(409, 'Only waiting appointments can be changed.');
      if (type === 'edit') Object.assign(entry, patientDetails(patient));
      else next.entries.splice(next.entries.indexOf(entry), 1);
      break;
    }
    case 'call':
    case 'call-next':
      if (active) throw new QueueError(409, 'Complete or return the current appointment before calling another.');
      if (!entry) throw new QueueError(type === 'call-next' ? 409 : 404, type === 'call-next'
        ? 'There are no waiting appointments.' : 'This appointment could not be found.');
      if (entry.status !== 'waiting') throw new QueueError(409, 'Only waiting appointments can be called.');
      Object.assign(entry, { status: 'called', calledAt: now });
      next.lastCallSequence += 1;
      break;
    case 'complete':
    case 'return':
      if (!entry) throw new QueueError(404, 'This appointment could not be found.');
      if (entry.status !== 'called') throw new QueueError(409, 'This appointment is no longer being called.');
      if (type === 'complete') Object.assign(entry, { status: 'completed', completedAt: now });
      else Object.assign(entry, { status: 'waiting', calledAt: null });
      break;
    default:
      throw new QueueError(400, 'Choose a valid appointment action.');
  }

  next.version += 1;
  if (type !== 'remove') {
    next.lastChangedId = entry.id;
    entry.updatedAt = now;
  }
  else if (next.lastChangedId === entry.id) next.lastChangedId = next.entries.at(-1)?.id ?? null;
  return { state: next, entry };
}

export function deskState(state, demo = false) {
  return { demo, version: state.version, entries: state.entries, lastCallSequence: state.lastCallSequence };
}

function publicEntry(entry) {
  if (!entry) return null;
  const { id, number, name, status, createdAt, calledAt, completedAt, updatedAt } = entry;
  return { id, number, name, status, createdAt, calledAt, completedAt, updatedAt };
}

export function displayState(state) {
  return {
    active: publicEntry(state.entries.find((entry) => entry.status === 'called')),
    latest: publicEntry(state.entries.find((entry) => entry.id === state.lastChangedId)),
    waitingCount: state.entries.filter((entry) => entry.status === 'waiting').length,
    version: state.version,
    lastCallSequence: state.lastCallSequence,
  };
}

export function demoQueue() {
  const demoTime = new Date();
  let state = emptyQueue();
  for (const [index, name] of ['Maya Patel', 'Noah Williams', 'Iris Chen', 'Avery Brooks', 'Eli Morgan'].entries()) {
    const at = new Date(demoTime.getTime() - (42 - index * 7) * 60_000).toISOString();
    state = changeQueue(state, { type: 'register', patient: { name, mobile: '+1 202 555 01' + (20 + index) } }, at).state;
  }
  const at = new Date(demoTime.getTime() - 7 * 60_000).toISOString();
  state = changeQueue(state, { type: 'call-next' }, at).state;
  state = changeQueue(state, { type: 'complete', id: 'A-001' }, at).state;
  return changeQueue(state, { type: 'call-next' }, demoTime.toISOString()).state;
}
