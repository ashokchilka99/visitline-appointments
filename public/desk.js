import { updateQueue, watchQueue } from './client.js';

const $ = (id) => document.getElementById(id);
const form = $('registration-form');
const nameField = $('patient-name');
const mobileField = $('patient-mobile');
const errors = $('form-error');
const receipt = $('form-receipt');
const table = $('queue-rows');
const search = $('queue-search');
const removal = $('remove-dialog');
const statusNames = { waiting: 'Waiting', called: 'Called', completed: 'Completed' };
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
let snapshot;
let active;
let filter = 'all';
let editingId;
let removingId;
let connection = 'connecting';
let busy = false;

function make(tag, cssClass, text) {
  const node = document.createElement(tag);
  if (cssClass) node.className = cssClass;
  if (text) node.textContent = text;
  return node;
}

function setError(message = '') {
  errors.textContent = message;
  errors.hidden = !message;
}

function announce(message) {
  $('announcement').textContent = message;
}

function setConnection(state) {
  const labels = { connecting: 'Connecting', online: 'Connected', offline: 'Connection lost' };
  connection = state;
  $('connection-label').dataset.state = state;
  $('connection-label').textContent = labels[state];
  renderAvailability();
}

function renderAvailability() {
  const disabled = busy || connection !== 'online' || !snapshot;
  $('register-button').disabled = disabled;
  $('call-next').disabled = disabled || Boolean(active) || !snapshot?.entries.some((entry) => entry.status === 'waiting');
  $('complete-current').disabled = disabled || !active;
  if ($('return-current')) $('return-current').disabled = disabled || !active;
  for (const button of table.querySelectorAll('[data-row-action]')) {
    button.disabled = disabled || (button.dataset.rowAction === 'call' && Boolean(active));
  }
}

function hours(isoTime) {
  const day = new Date(isoTime);
  return (day.toDateString() === new Date().toDateString() ? timeFormat : dateFormat).format(day);
}

function actionButton(entry, action, text) {
  const button = make('button', 'row-action row-action--' + action, text);
  button.type = 'button';
  button.dataset.rowAction = action;
  button.dataset.id = entry.id;
  button.setAttribute('aria-label', text + ' ' + entry.number);
  return button;
}

function makeRow(entry) {
  const row = make('tr');
  const number = make('th', 'queue-number', entry.number);
  number.scope = 'row';
  const patient = make('td');
  patient.append(make('span', 'patient-name', entry.name), make('span', 'patient-mobile', entry.mobile));
  const statusCell = make('td');
  const status = make('span', 'status-pill', statusNames[entry.status]);
  status.dataset.status = entry.status;
  statusCell.append(status);
  const date = make('td', 'queue-time');
  const time = make('time', '', hours(entry.createdAt));
  time.dateTime = entry.createdAt;
  date.append(time);
  const actions = make('td');
  if (entry.status === 'waiting') {
    const controls = make('div', 'row-actions');
    controls.append(actionButton(entry, 'call', 'Call'), actionButton(entry, 'edit', 'Edit'), actionButton(entry, 'remove', 'Remove'));
    actions.append(controls);
  } else {
    actions.append(make('span', 'queue-time', '—'));
  }
  row.append(number, patient, statusCell, date, actions);
  return row;
}

function renderRows() {
  const entries = snapshot?.entries ?? [];
  const term = search.value.trim().toLocaleLowerCase();
  const results = entries.filter((entry) => (filter === 'all' || entry.status === filter) && (
    !term || [entry.name, entry.number, entry.mobile].some((value) => value.toLocaleLowerCase().includes(term))
  ));
  const focused = document.activeElement?.dataset;
  table.replaceChildren(...results.map(makeRow));
  $('queue-empty').hidden = Boolean(results.length);
  if (!results.length) {
    $('queue-empty-title').textContent = entries.length ? 'No matching appointments' : 'No appointments yet';
    $('queue-empty-description').textContent = entries.length ? 'Try a different search or status.' : 'Register a patient to add them to the queue.';
  }
  if ($('queue-count')) {
    $('queue-count').textContent = results.length + (results.length === 1 ? ' appointment' : ' appointments');
  }
  renderAvailability();
  if (focused?.rowAction) {
    const match = [...table.querySelectorAll('[data-row-action]')].find((button) => (
      button.dataset.id === focused.id && button.dataset.rowAction === focused.rowAction
    ));
    match?.focus({ preventScroll: true });
  }
}

function render(state) {
  if (snapshot && state.version <= snapshot.version) return;
  snapshot = state;
  active = state.entries.find((entry) => entry.status === 'called');
  const counts = { waiting: 0, called: 0, completed: 0 };
  for (const entry of state.entries) counts[entry.status] += 1;
  for (const [status, count] of Object.entries(counts)) $(status + '-count').textContent = count;
  $('current-empty').hidden = Boolean(active);
  $('current-panel').hidden = !active;
  if (active) {
    $('current-name').textContent = active.name;
    $('current-number').textContent = active.number;
    if ($('current-time')) $('current-time').textContent = 'Called at ' + hours(active.calledAt);
  }
  if ($('demo-notice')) $('demo-notice').hidden = !state.demo;
  renderRows();
}

function setEditor(entry) {
  editingId = entry?.id;
  $('form-heading').textContent = entry ? 'Edit ' + entry.number : 'Register patient';
  $('register-label').textContent = entry ? 'Save changes' : 'Add to queue';
  $('cancel-edit').hidden = !entry;
  if (entry) {
    nameField.value = entry.name;
    mobileField.value = entry.mobile;
    nameField.focus();
  } else {
    form.reset();
  }
  setError();
}

async function perform(operation, report) {
  if (busy || connection !== 'online') return false;
  busy = true;
  setError();
  renderAvailability();
  try {
    const result = await updateQueue(operation);
    render(result.state);
    announce(report(result.entry));
    return true;
  } catch (error) {
    setError(error.message);
    return false;
  } finally {
    busy = false;
    renderAvailability();
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const patient = { name: nameField.value, mobile: mobileField.value };
  const isEditing = Boolean(editingId);
  receipt.hidden = true;
  const success = await perform({ type: isEditing ? 'edit' : 'register', id: editingId, patient }, (entry) => {
    const message = (isEditing ? 'Saved ' : 'Registered ') + entry.number + ' for ' + entry.name + '.';
    receipt.textContent = message;
    receipt.hidden = false;
    return message;
  });
  if (success) {
    setEditor();
    nameField.focus();
  }
});

$('cancel-edit').addEventListener('click', () => {
  setEditor();
  nameField.focus();
});
search.addEventListener('input', renderRows);
$('status-filters').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  filter = button.dataset.filter;
  for (const item of $('status-filters').querySelectorAll('[data-filter]')) {
    item.setAttribute('aria-pressed', String(item === button));
  }
  renderRows();
});

async function callAppointment(operation) {
  const success = await perform(operation, (entry) => 'Calling ' + entry.name + ', ' + entry.number + '.');
  if (success) $('complete-current').focus({ preventScroll: true });
}

table.addEventListener('click', (event) => {
  const button = event.target.closest('[data-row-action]');
  if (!button) return;
  const entry = snapshot?.entries.find((item) => item.id === button.dataset.id);
  if (!entry) return;
  if (button.dataset.rowAction === 'edit') setEditor(entry);
  if (button.dataset.rowAction === 'call') callAppointment({ type: 'call', id: entry.id });
  if (button.dataset.rowAction === 'remove') {
    removingId = entry.id;
    $('remove-description').textContent = 'Remove ' + entry.number + ' for ' + entry.name + ' from the waiting queue?';
    removal.showModal();
    $('cancel-remove').focus();
  }
});

$('cancel-remove').addEventListener('click', () => removal.close());
$('confirm-remove').addEventListener('click', async () => {
  const id = removingId;
  removal.close();
  if (await perform({ type: 'remove', id }, (entry) => 'Removed ' + entry.number + '.')) {
    if (editingId === id) setEditor();
    search.focus({ preventScroll: true });
  }
});

$('call-next').addEventListener('click', () => callAppointment({ type: 'call-next' }));
for (const [id, type, message] of [['complete-current', 'complete', 'Completed '], ['return-current', 'return', 'Returned to waiting ']]) {
  $(id)?.addEventListener('click', async () => {
    const success = await perform({ type, id: active?.id }, (entry) => message + entry.number + '.');
    if (success) ($('call-next').disabled ? search : $('call-next')).focus({ preventScroll: true });
  });
}

watchQueue('desk', { state: render, status: setConnection });
