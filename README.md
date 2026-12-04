# DoppelPay — Monthly Staff & Bills Reminder Prototype

A working **zero-dependency Node.js** prototype (no database — in-memory hardcoded defaults) for managing monthly staff salaries (**Cook, Cleaner, Driver, Dog-Walker**) and monthly bills (**Rent, Electricity**), featuring:

- **Full In-Memory CRUD** (`GET / POST / PATCH / DELETE /api/reminders`) + Reset Defaults
- **3-Second Backend Notification Scheduler** (`POST /api/notifications/schedule` -> real-time Server-Sent Events push via `GET /api/notifications/stream` within 3 seconds)
- **End-to-End Multi-Step Payment Flow + Hosted Payment Link API** (`POST /api/payments/intents` -> `/pay/:linkId` -> `POST /api/payments/intents/:id/confirm` -> Final Receipt + Reminder marked `PAID`)
- **Validation, Idempotency & Error Handling** (`400`, `402`, `404`, `409`, `422` structured error payloads)

## Run Locally

```bash
npm start
# Open http://localhost:3000
```

## Run Tests

```bash
npm test
```
