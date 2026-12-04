const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { store, resetStore, createId, getCurrentCycle } = require('./store');
const {
  AppError,
  VALID_CATEGORIES,
  VALID_STATUSES,
  validateReminderPayload,
  validateScheduleNotificationPayload,
  validatePaymentIntentPayload,
} = require('./validators');
const { addSseClient, removeSseClient, broadcastEvent, scheduleNotification } = require('./scheduler');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 1MB limit'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new AppError(400, 'INVALID_JSON', 'Malformed JSON request body'));
      }
    });
    req.on('error', () => reject(new AppError(400, 'READ_ERROR', 'Failed to read request body')));
  });
}

function computeSummary(reminders) {
  let totalMonthly = 0;
  let paidAmount = 0;
  let pendingAmount = 0;
  let paidCount = 0;
  let pendingCount = 0;

  for (const r of reminders) {
    totalMonthly += r.amount;
    if (r.status === 'PAID') {
      paidAmount += r.amount;
      paidCount += 1;
    } else {
      pendingAmount += r.amount;
      pendingCount += 1;
    }
  }

  return {
    totalMonthly,
    paidAmount,
    pendingAmount,
    totalCount: reminders.length,
    paidCount,
    pendingCount,
    cycle: getCurrentCycle(),
  };
}

function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(filePath, (err, content) => {
    if (err) {
      sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'Asset not found' } });
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  });
}

function maskDetail(method, payload) {
  if (method === 'UPI') {
    return payload.payerUpiId || 'user@okaxis';
  }
  if (method === 'CARD') {
    return `Card •••• ${payload.cardLast4 || '4242'}`;
  }
  return `Bank A/C •••• ${payload.accountLast4 || '8891'}`;
}

function buildPaymentLinkRecord(intent, reminder, origin) {
  const linkId = createId('lnk');
  return {
    id: linkId,
    paymentIntentId: intent.id,
    reminderId: reminder.id,
    shortPath: `/pay/${linkId}`,
    url: `${origin}/pay/${linkId}`,
    status: 'ACTIVE',
    amount: intent.amount,
    currency: intent.currency,
    cycle: reminder.cycle,
    basicDetails: {
      title: reminder.title,
      payeeName: reminder.payeeName,
      roleOrProvider: reminder.roleOrProvider,
      category: reminder.category,
      payeeUpiId: reminder.payeeDetails?.upiId || null,
      payeePhone: reminder.payeeDetails?.phone || null,
      paymentMethod: intent.paymentMethod,
      payerMaskedAccount: intent.payerMaskedAccount,
      note: intent.note,
    },
    createdAt: new Date().toISOString(),
    paidAt: null,
  };
}

async function handleRequest(req, res) {
  const host = req.headers.host || 'localhost:3000';
  const origin = `http://${host}`;
  const url = new URL(req.url, origin);
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  try {
    // Health check
    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        storage: 'in-memory (no-db prototype)',
        uptimeSec: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    // SSE Stream for real-time 3-second notifications & payment updates
    if (method === 'GET' && pathname === '/api/notifications/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      addSseClient(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearInterval(keepAlive);
        }
      }, 20000);
      if (typeof keepAlive.unref === 'function') {
        keepAlive.unref();
      }
      req.on('close', () => {
        clearInterval(keepAlive);
        removeSseClient(res);
      });
      return;
    }

    // GET /api/reminders
    if (method === 'GET' && pathname === '/api/reminders') {
      const category = url.searchParams.get('category');
      const status = url.searchParams.get('status');

      if (category && !VALID_CATEGORIES.has(category)) {
        throw new AppError(400, 'INVALID_QUERY', 'category must be STAFF_SALARY or UTILITY_BILL', 'category');
      }
      if (status && !VALID_STATUSES.has(status)) {
        throw new AppError(400, 'INVALID_QUERY', 'status must be PENDING or PAID', 'status');
      }

      const items = store.reminders.filter((item) => {
        if (category && item.category !== category) return false;
        if (status && item.status !== status) return false;
        return true;
      });

      sendJson(res, 200, {
        items,
        summary: computeSummary(store.reminders),
      });
      return;
    }

    // POST /api/reminders/reset
    if (method === 'POST' && pathname === '/api/reminders/reset') {
      const items = resetStore();
      broadcastEvent('reminders_reset', { count: items.length });
      sendJson(res, 200, { items, summary: computeSummary(items) });
      return;
    }

    // POST /api/reminders
    if (method === 'POST' && pathname === '/api/reminders') {
      const body = await readJsonBody(req);
      validateReminderPayload(body, { partial: false });

      const now = new Date().toISOString();
      const reminder = {
        id: createId('rem'),
        title: body.title.trim(),
        payeeName: body.payeeName.trim(),
        roleOrProvider: body.roleOrProvider.trim(),
        category: body.category,
        amount: body.amount,
        currency: 'INR',
        dueDay: body.dueDay,
        cycle: getCurrentCycle(),
        status: body.status || 'PENDING',
        active: body.active !== undefined ? body.active : true,
        payeeDetails: {
          phone: body.payeeDetails?.phone || '',
          upiId: body.payeeDetails?.upiId || '',
          preferredMethod: body.payeeDetails?.preferredMethod || 'UPI',
        },
        notes: typeof body.notes === 'string' ? body.notes.trim() : '',
        lastPaidAt: null,
        lastPaymentId: null,
        createdAt: now,
        updatedAt: now,
      };

      store.reminders.push(reminder);
      sendJson(res, 201, { item: reminder, summary: computeSummary(store.reminders) });
      return;
    }

    // GET / PATCH / DELETE /api/reminders/:id
    const reminderMatch = pathname.match(/^\/api\/reminders\/([^/]+)$/);
    if (reminderMatch) {
      const id = decodeURIComponent(reminderMatch[1]);
      const idx = store.reminders.findIndex((r) => r.id === id);
      if (idx === -1) {
        throw new AppError(404, 'REMINDER_NOT_FOUND', `Reminder ${id} does not exist`, 'id');
      }

      if (method === 'GET') {
        sendJson(res, 200, { item: store.reminders[idx] });
        return;
      }

      if (method === 'PATCH') {
        const body = await readJsonBody(req);
        validateReminderPayload(body, { partial: true });

        const current = store.reminders[idx];
        const updated = {
          ...current,
          ...(body.title !== undefined ? { title: body.title.trim() } : {}),
          ...(body.payeeName !== undefined ? { payeeName: body.payeeName.trim() } : {}),
          ...(body.roleOrProvider !== undefined ? { roleOrProvider: body.roleOrProvider.trim() } : {}),
          ...(body.category !== undefined ? { category: body.category } : {}),
          ...(body.amount !== undefined ? { amount: body.amount } : {}),
          ...(body.dueDay !== undefined ? { dueDay: body.dueDay } : {}),
          ...(body.status !== undefined ? { status: body.status } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
          ...(body.notes !== undefined ? { notes: String(body.notes).trim() } : {}),
          ...(body.payeeDetails !== undefined
            ? {
                payeeDetails: {
                  ...current.payeeDetails,
                  ...body.payeeDetails,
                },
              }
            : {}),
          updatedAt: new Date().toISOString(),
        };

        store.reminders[idx] = updated;
        sendJson(res, 200, { item: updated, summary: computeSummary(store.reminders) });
        return;
      }

      if (method === 'DELETE') {
        const [removed] = store.reminders.splice(idx, 1);
        sendJson(res, 200, { deleted: true, id: removed.id, summary: computeSummary(store.reminders) });
        return;
      }
    }

    // POST /api/notifications/schedule (defaults to 3000ms)
    if (method === 'POST' && pathname === '/api/notifications/schedule') {
      const body = await readJsonBody(req);
      const { delayMs } = validateScheduleNotificationPayload(body);

      let targetReminder = null;
      if (body.reminderId) {
        targetReminder = store.reminders.find((r) => r.id === body.reminderId);
        if (!targetReminder) {
          throw new AppError(404, 'REMINDER_NOT_FOUND', `Reminder ${body.reminderId} not found`, 'reminderId');
        }
      } else {
        targetReminder =
          store.reminders.find((r) => r.active && r.status === 'PENDING') || store.reminders[0] || null;
      }

      const pendingCount = store.reminders.filter((r) => r.status === 'PENDING').length;
      const title = targetReminder
        ? `Due Reminder: ${targetReminder.title}`
        : 'Monthly Reminders Digest';
      const message =
        body.customMessage ||
        (targetReminder
          ? `${targetReminder.payeeName} (${targetReminder.roleOrProvider}) — ₹${targetReminder.amount.toLocaleString('en-IN')} due on day ${targetReminder.dueDay} of ${targetReminder.cycle}. (${pendingCount} pending this month)`
          : 'You have no pending monthly payments.');

      const job = scheduleNotification({
        reminderId: targetReminder ? targetReminder.id : null,
        title,
        message,
        payeeName: targetReminder ? targetReminder.payeeName : null,
        amount: targetReminder ? targetReminder.amount : null,
        channel: body.channel || 'IN_APP',
        delayMs,
      });

      sendJson(res, 202, { job });
      return;
    }

    // GET /api/notifications
    if (method === 'GET' && pathname === '/api/notifications') {
      sendJson(res, 200, { items: store.notifications });
      return;
    }

    // GET /api/payments
    if (method === 'GET' && pathname === '/api/payments') {
      sendJson(res, 200, {
        paymentIntents: store.paymentIntents,
        paymentLinks: store.paymentLinks,
        transactions: store.transactions,
      });
      return;
    }

    // POST /api/payments/intents (Create Payment Intent + Shareable Payment Link)
    if (method === 'POST' && pathname === '/api/payments/intents') {
      const idempotencyKey = req.headers['idempotency-key'];
      if (idempotencyKey && store.idempotencyKeys.has(`intent:${idempotencyKey}`)) {
        sendJson(res, 200, store.idempotencyKeys.get(`intent:${idempotencyKey}`), {
          'X-Idempotency-Replayed': 'true',
        });
        return;
      }

      const body = await readJsonBody(req);
      validatePaymentIntentPayload(body);

      const reminder = store.reminders.find((r) => r.id === body.reminderId);
      if (!reminder) {
        throw new AppError(404, 'REMINDER_NOT_FOUND', `Reminder ${body.reminderId} not found`, 'reminderId');
      }
      if (reminder.status === 'PAID') {
        throw new AppError(
          409,
          'ALREADY_PAID',
          `${reminder.title} for cycle ${reminder.cycle} is already paid`,
          'reminderId'
        );
      }

      const paymentMethod = body.paymentMethod || reminder.payeeDetails?.preferredMethod || 'UPI';
      const amount = body.amount !== undefined ? body.amount : reminder.amount;
      const now = new Date().toISOString();

      const intent = {
        id: createId('pi'),
        reminderId: reminder.id,
        cycle: reminder.cycle,
        amount,
        currency: reminder.currency,
        paymentMethod,
        payerMaskedAccount: maskDetail(paymentMethod, body),
        payerUpiId: body.payerUpiId || null,
        payeeName: reminder.payeeName,
        payeeUpiId: reminder.payeeDetails?.upiId || null,
        note: typeof body.note === 'string' && body.note.trim() ? body.note.trim() : `${reminder.title} (${reminder.cycle})`,
        status: 'REQUIRES_CONFIRMATION',
        createdAt: now,
        confirmedAt: null,
      };

      const paymentLink = buildPaymentLinkRecord(intent, reminder, origin);
      intent.paymentLinkId = paymentLink.id;
      intent.paymentLinkUrl = paymentLink.url;

      store.paymentIntents.unshift(intent);
      store.paymentLinks.unshift(paymentLink);

      const responsePayload = { paymentIntent: intent, paymentLink };
      if (idempotencyKey) {
        store.idempotencyKeys.set(`intent:${idempotencyKey}`, responsePayload);
      }

      sendJson(res, 201, responsePayload);
      return;
    }

    // POST /api/payments/links (Direct Payment Link API with basic details)
    if (method === 'POST' && pathname === '/api/payments/links') {
      const body = await readJsonBody(req);
      validatePaymentIntentPayload(body);

      const reminder = store.reminders.find((r) => r.id === body.reminderId);
      if (!reminder) {
        throw new AppError(404, 'REMINDER_NOT_FOUND', `Reminder ${body.reminderId} not found`, 'reminderId');
      }
      if (reminder.status === 'PAID') {
        throw new AppError(409, 'ALREADY_PAID', `${reminder.title} is already paid`, 'reminderId');
      }

      const paymentMethod = body.paymentMethod || reminder.payeeDetails?.preferredMethod || 'UPI';
      const amount = body.amount !== undefined ? body.amount : reminder.amount;
      const intent = {
        id: createId('pi'),
        reminderId: reminder.id,
        cycle: reminder.cycle,
        amount,
        currency: reminder.currency,
        paymentMethod,
        payerMaskedAccount: maskDetail(paymentMethod, body),
        payerUpiId: body.payerUpiId || null,
        payeeName: reminder.payeeName,
        payeeUpiId: reminder.payeeDetails?.upiId || null,
        note: typeof body.note === 'string' && body.note.trim() ? body.note.trim() : `${reminder.title} (${reminder.cycle})`,
        status: 'REQUIRES_CONFIRMATION',
        createdAt: new Date().toISOString(),
        confirmedAt: null,
      };

      const paymentLink = buildPaymentLinkRecord(intent, reminder, origin);
      intent.paymentLinkId = paymentLink.id;
      intent.paymentLinkUrl = paymentLink.url;

      store.paymentIntents.unshift(intent);
      store.paymentLinks.unshift(paymentLink);

      sendJson(res, 201, { paymentLink, paymentIntent: intent });
      return;
    }

    // GET /api/payments/links/:linkId
    const linkMatch = pathname.match(/^\/api\/payments\/links\/([^/]+)$/);
    if (method === 'GET' && linkMatch) {
      const linkId = decodeURIComponent(linkMatch[1]);
      const paymentLink = store.paymentLinks.find((l) => l.id === linkId);
      if (!paymentLink) {
        throw new AppError(404, 'PAYMENT_LINK_NOT_FOUND', `Payment link ${linkId} not found`, 'linkId');
      }
      const paymentIntent = store.paymentIntents.find((i) => i.id === paymentLink.paymentIntentId);
      const reminder = store.reminders.find((r) => r.id === paymentLink.reminderId);
      const transaction = store.transactions.find((t) => t.paymentIntentId === paymentIntent?.id) || null;
      sendJson(res, 200, { paymentLink, paymentIntent, reminder, transaction });
      return;
    }

    // POST /api/payments/intents/:id/confirm (Last Step: Authorize & Settle Payment)
    const confirmMatch = pathname.match(/^\/api\/payments\/intents\/([^/]+)\/confirm$/);
    if (method === 'POST' && confirmMatch) {
      const intentId = decodeURIComponent(confirmMatch[1]);
      const idempotencyKey = req.headers['idempotency-key'];
      if (idempotencyKey && store.idempotencyKeys.has(`confirm:${intentId}:${idempotencyKey}`)) {
        sendJson(res, 200, store.idempotencyKeys.get(`confirm:${intentId}:${idempotencyKey}`), {
          'X-Idempotency-Replayed': 'true',
        });
        return;
      }

      const body = await readJsonBody(req);
      const intent = store.paymentIntents.find((i) => i.id === intentId);
      if (!intent) {
        throw new AppError(404, 'PAYMENT_INTENT_NOT_FOUND', `Payment intent ${intentId} not found`, 'id');
      }

      if (intent.status === 'SUCCEEDED') {
        throw new AppError(409, 'INTENT_ALREADY_SUCCEEDED', 'This payment intent has already been settled', 'id');
      }

      if (body.simulateFailure === true || (intent.payerUpiId && intent.payerUpiId.startsWith('fail@'))) {
        intent.status = 'FAILED';
        throw new AppError(
          402,
          'GATEWAY_DECLINED',
          'Payment declined by issuing bank / UPI provider. Please retry with another method.',
          'paymentMethod'
        );
      }

      const reminder = store.reminders.find((r) => r.id === intent.reminderId);
      if (!reminder) {
        throw new AppError(404, 'REMINDER_NOT_FOUND', 'Associated reminder no longer exists', 'reminderId');
      }
      if (reminder.status === 'PAID') {
        throw new AppError(409, 'ALREADY_PAID', `${reminder.title} was already marked paid`, 'reminderId');
      }

      const paidAt = new Date().toISOString();
      intent.status = 'SUCCEEDED';
      intent.confirmedAt = paidAt;

      const paymentLink = store.paymentLinks.find((l) => l.id === intent.paymentLinkId);
      if (paymentLink) {
        paymentLink.status = 'PAID';
        paymentLink.paidAt = paidAt;
      }

      const transaction = {
        id: createId('txn'),
        receiptNumber: `RCPT-${Date.now().toString().slice(-6)}`,
        gatewayRef: `UTR${Math.floor(100000000000 + Math.random() * 899999999999)}`,
        paymentIntentId: intent.id,
        paymentLinkId: intent.paymentLinkId,
        reminderId: reminder.id,
        payeeName: reminder.payeeName,
        title: reminder.title,
        cycle: reminder.cycle,
        amount: intent.amount,
        currency: intent.currency,
        paymentMethod: intent.paymentMethod,
        payerMaskedAccount: intent.payerMaskedAccount,
        status: 'SUCCEEDED',
        paidAt,
      };

      store.transactions.unshift(transaction);

      reminder.status = 'PAID';
      reminder.lastPaidAt = paidAt;
      reminder.lastPaymentId = transaction.id;
      reminder.updatedAt = paidAt;

      const payload = {
        paymentIntent: intent,
        paymentLink,
        transaction,
        reminder,
        summary: computeSummary(store.reminders),
      };

      if (idempotencyKey) {
        store.idempotencyKeys.set(`confirm:${intentId}:${idempotencyKey}`, payload);
      }

      broadcastEvent('payment_succeeded', payload);
      sendJson(res, 200, payload);
      return;
    }

    // Hosted Payment Link Route (/pay/:linkId) -> serves the SPA which auto-opens checkout for that link
    if (method === 'GET' && /^\/pay\/[^/]+$/.test(pathname)) {
      serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
      return;
    }

    // Static assets from /public
    if (method === 'GET' && !pathname.startsWith('/api/')) {
      const safePath = pathname === '/' ? '/index.html' : pathname;
      const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));
      if (!resolved.startsWith(PUBLIC_DIR)) {
        throw new AppError(403, 'FORBIDDEN', 'Access denied');
      }
      serveStaticFile(res, resolved);
      return;
    }

    throw new AppError(404, 'ROUTE_NOT_FOUND', `No route matches ${method} ${pathname}`);
  } catch (err) {
    if (err instanceof AppError) {
      sendJson(res, err.statusCode, err.toJSON());
      return;
    }
    console.error('Unhandled API error:', err);
    sendJson(res, 500, {
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Unexpected server error occurred',
      },
    });
  }
}

module.exports = {
  handleRequest,
};
