# Visitline

Visitline is an appointment registration and notification system for the KeshavSoft practical assessment. Staff can register patients, correct or remove waiting records, call a ticket, return it to the queue, or complete the visit. A separate waiting-room display updates when the desk changes the queue.

[Open the appointment desk demo](https://ashokchilka99.github.io/visitline-appointments/) · [Open the waiting-room display](https://ashokchilka99.github.io/visitline-appointments/display.html)

## Run the Node.js application

Use Node.js 22 or later, npm, and Git.

```sh
git clone https://github.com/ashokchilka99/visitline-appointments.git
cd visitline-appointments
npm ci
npm start
```

Open the desk at `http://127.0.0.1:3000/` and the display at `http://127.0.0.1:3000/display`. The default queue is empty. Run `npm run demo` instead to start with fictional records. The regular server stores its queue in `data/queue.json` and the seeded server uses `data-demo/queue.json`. Both files are created at startup and ignored by Git. `PORT`, `HOST`, and `VISITLINE_DATA_DIR` can override the defaults.

The public GitHub Pages demo uses the same screens and queue rules with browser storage. Open both links in the same browser profile to see live updates across tabs. Its data persists across refreshes in that browser. Running the Node application gives separate devices on the same trusted network a shared queue and saves changes to the JSON file. Use fictional details for demonstrations.

## Two-minute walkthrough

1. Open the desk and waiting-room display in separate tabs. In the seeded demo, complete the current visit to free the queue.
2. Register a fictional patient with a name and mobile number such as `202 555 0142`. The confirmation shows the new ticket number. Search the queue to find and edit it while it is waiting.
3. Call that ticket or choose **Call next patient** for the oldest waiting ticket. The display shows the ticket number and patient name. Turn on **Chime** or **Voice** on the display before a call to try the optional announcements.
4. Refresh the display while a ticket is called. It restores the current ticket. Complete the visit at the desk and watch the display show the completed status. **Return to queue** puts a called ticket back in the waiting list.

## Architecture

| Layer | Responsibility |
| --- | --- |
| [`public/model.js`](public/model.js) | Validates patient details, assigns increasing ticket numbers, and enforces appointment transitions |
| [`server.js`](server.js) | Serves the interfaces, handles HTTP actions, writes the queue through KSchema, and publishes server-sent events |
| [`public/client.js`](public/client.js) | Connects both interfaces through the Node API, or syncs the public demo between tabs |
| [`public/desk.js`](public/desk.js) and [`public/display.js`](public/display.js) | Bind the shared queue to the desk and waiting-room screens |

The desk submits HTTP actions. The server validates each action then stages the KSchema JSON write beside the existing file and replaces it before broadcasting the saved state. Keeping ticket counters and records in one snapshot prevents a partially applied queue update. One Node server owns the JSON file. The display receives a separate read-only view with patient names and tickets. Mobile numbers are kept on the desk. The display loads a fresh snapshot on connection and uses HTTP polling while events are unavailable.

Only one ticket can be called at a time. New registrations join the end of the queue. Returning a called ticket preserves its original queue position, and deleted ticket numbers are never reused.

## KeshavSoft package

[**KSchema `@keshavsoft/kschema@1.18.1`**](https://github.com/keshavsoft/kschema) is the sole npm runtime dependency. The server configures the [queue schema](schemas/queue.json) and uses KSchema's `query.findByPk`, `mutate.insertWithChecks`, and `mutate.updateWithChecks` to read and write the JSON snapshot. The remaining functionality uses built-in Node.js and browser APIs.

## Verification

Run `npm test` for the HTTP integration tests. They cover validation, editing and removal, FIFO ordering, concurrent calls, live display events, and JSON persistence across a server restart. Run `npm run build:demo` to generate the static preview under `dist-demo/`.

The desk queue is available through `GET /api/desk`. Use `GET /api/display` to inspect the mobile-free display payload and `GET /api/events?view=display` to inspect the live event stream. Only use sample data when inspecting desk responses.

## Screenshots

### Appointment desk

![Visitline appointment desk with registration, the current call, and a filterable queue](docs/appointment-desk.png)

### Waiting-room display

![Visitline waiting-room display showing the active ticket, patient name, waiting count, and last status](docs/waiting-room.png)
