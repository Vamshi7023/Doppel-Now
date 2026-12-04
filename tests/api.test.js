const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createServer } = require('../server');
const { resetStore } = require('../src/store');
const { clearAllTimers } = require('../src/scheduler');

let server;
let baseUrl;

async function reqJson(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, headers: res.headers, body };
}

describe('Monthly Reminders & Payment Prototype API', () => {
  before(async () => {
    server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    clearAllTimers();
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    resetStore();
  });

  it('loads all 6 hardcoded monthly reminders (4 staff + 2 bills)', async () => {
    const { status, body } = await reqJson('/api/reminders');
    assert.equal(status, 200);
    assert.equal(body.items.length, 6);
    const roles = body.items.map((r) => r.roleOrProvider);
    assert.deepEqual(roles, ['Cook', 'Cleaner', 'Driver', 'Dog-Walker', 'Rent', 'Electricity']);
    assert.equal(body.summary.pendingCount, 6);
    assert.equal(body.summary.paidCount, 0);
  });

  it('supports full CRUD operations on reminders', async () => {
    // Create
    const created = await reqJson('/api/reminders', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Gardener Salary',
        payeeName: 'Mohan Lal',
        roleOrProvider: 'Gardener',
        category: 'STAFF_SALARY',
        amount: 2500,
        dueDay: 10,
        payeeDetails: { upiId: 'mohan@upi' },
      }),
    });
    assert.equal(created.status, 201);
    const id = created.body.item.id;
    assert.ok(id.startsWith('rem_'));

    // Read
    const fetched = await reqJson(`/api/reminders/${id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.item.payeeName, 'Mohan Lal');

    // Update
    const updated = await reqJson(`/api/reminders/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ amount: 3000, dueDay: 12 }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.item.amount, 3000);
    assert.equal(updated.body.item.dueDay, 12);

    // Delete
    const deleted = await reqJson(`/api/reminders/${id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);

    const afterDelete = await reqJson(`/api/reminders/${id}`);
    assert.equal(afterDelete.status, 404);
    assert.equal(afterDelete.body.error.code, 'REMINDER_NOT_FOUND');
  });

  it('enforces validation rules and structured error responses', async () => {
    const badAmount = await reqJson('/api/reminders', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Bad Entry',
        payeeName: 'Test Payee',
        roleOrProvider: 'Cook',
        category: 'STAFF_SALARY',
        amount: -50,
        dueDay: 5,
      }),
    });
    assert.equal(badAmount.status, 422);
    assert.equal(badAmount.body.error.code, 'VALIDATION_ERROR');
    assert.equal(badAmount.body.error.field, 'amount');

    const badDueDay = await reqJson('/api/reminders', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Bad Day',
        payeeName: 'Test Payee',
        roleOrProvider: 'Cook',
        category: 'STAFF_SALARY',
        amount: 1000,
        dueDay: 32,
      }),
    });
    assert.equal(badDueDay.status, 422);
    assert.equal(badDueDay.body.error.field, 'dueDay');
  });

  it('schedules a notification and delivers it over SSE within ~3 seconds', async () => {
    const sseDelivered = new Promise((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/notifications/stream`, (res) => {
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk.toString();
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop();
          for (const block of blocks) {
            if (block.includes('event: notification_delivered')) {
              const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
              if (dataLine) {
                const parsed = JSON.parse(dataLine.slice(6));
                req.destroy();
                resolve(parsed);
              }
            }
          }
        });
      });
      req.on('error', reject);
      setTimeout(() => {
        req.destroy();
        reject(new Error('Timed out waiting for 3s SSE notification'));
      }, 4500);
    });

    // Small pause so SSE connection is registered before scheduling
    await new Promise((r) => setTimeout(r, 50));

    const sched = await reqJson('/api/notifications/schedule', {
      method: 'POST',
      body: JSON.stringify({ reminderId: 'rem_cook_01', delayMs: 3000 }),
    });
    assert.equal(sched.status, 202);
    assert.equal(sched.body.job.status, 'SCHEDULED');
    assert.equal(sched.body.job.delayMs, 3000);

    const deliveredJob = await sseDelivered;
    assert.equal(deliveredJob.id, sched.body.job.id);
    assert.equal(deliveredJob.status, 'DELIVERED');
    assert.ok(deliveredJob.latencyMs >= 2900 && deliveredJob.latencyMs <= 3600, `Unexpected latency ${deliveredJob.latencyMs}`);
  });

  it('runs end-to-end payment intent, hosted payment link, and final confirmation with idempotency', async () => {
    // Step 2: Create payment intent + payment link
    const idemKey = 'test-key-001';
    const intentRes = await reqJson('/api/payments/intents', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify({
        reminderId: 'rem_rent_05',
        paymentMethod: 'UPI',
        payerUpiId: 'tenant@okaxis',
        note: 'Monthly Rent Payment',
      }),
    });
    assert.equal(intentRes.status, 201);
    const { paymentIntent, paymentLink } = intentRes.body;
    assert.equal(paymentIntent.status, 'REQUIRES_CONFIRMATION');
    assert.ok(paymentLink.shortPath.startsWith('/pay/lnk_'));

    // Verify Idempotency replay returns same payment intent
    const replayRes = await reqJson('/api/payments/intents', {
      method: 'POST',
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify({
        reminderId: 'rem_rent_05',
        paymentMethod: 'UPI',
        payerUpiId: 'tenant@okaxis',
      }),
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.paymentIntent.id, paymentIntent.id);

    // Fetch payment link details + hosted HTML route
    const linkLookup = await reqJson(`/api/payments/links/${paymentLink.id}`);
    assert.equal(linkLookup.status, 200);
    assert.equal(linkLookup.body.paymentLink.basicDetails.payeeName, 'Prestige Residences LLP');

    const htmlRes = await fetch(`${baseUrl}${paymentLink.shortPath}`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('DoppelPay Reminders'));

    // Simulated decline test
    const declineRes = await reqJson(`/api/payments/intents/${paymentIntent.id}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ simulateFailure: true }),
    });
    assert.equal(declineRes.status, 402);
    assert.equal(declineRes.body.error.code, 'GATEWAY_DECLINED');

    // Final Step: Authorize & settle payment
    const confirmRes = await reqJson(`/api/payments/intents/${paymentIntent.id}/confirm`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'confirm-001' },
      body: JSON.stringify({}),
    });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.paymentIntent.status, 'SUCCEEDED');
    assert.equal(confirmRes.body.paymentLink.status, 'PAID');
    assert.equal(confirmRes.body.reminder.status, 'PAID');
    assert.ok(confirmRes.body.transaction.receiptNumber.startsWith('RCPT-'));

    // Double-pay guard on already-paid reminder
    const doublePay = await reqJson('/api/payments/intents', {
      method: 'POST',
      body: JSON.stringify({
        reminderId: 'rem_rent_05',
        paymentMethod: 'UPI',
        payerUpiId: 'tenant@okaxis',
      }),
    });
    assert.equal(doublePay.status, 409);
    assert.equal(doublePay.body.error.code, 'ALREADY_PAID');
  });
});
