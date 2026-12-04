const state = {
  reminders: [],
  summary: null,
  notifications: [],
  paymentIntents: [],
  paymentLinks: [],
  transactions: [],
  apiLogs: [],
  filter: 'ALL',
  inspectorTab: 'notifications',
  activePayment: {
    reminder: null,
    intent: null,
    paymentLink: null,
    transaction: null,
    step: 1,
    idempotencyKey: null,
  },
  countdownTimer: null,
};

function formatINR(amount) {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function newIdempotencyKey() {
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function apiFetch(path, options = {}) {
  const started = performance.now();
  const method = options.method || 'GET';
  const res = await fetch(path, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  const durationMs = Math.round(performance.now() - started);

  state.apiLogs.unshift({
    at: new Date().toLocaleTimeString(),
    method,
    path,
    status: res.status,
    durationMs,
    ok: res.ok,
    summary: res.ok ? 'OK' : data?.error?.code || 'ERROR',
  });
  if (state.apiLogs.length > 30) state.apiLogs.length = 30;
  if (state.inspectorTab === 'apilog') renderInspector();

  if (!res.ok) {
    const err = new Error(data?.error?.message || `HTTP ${res.status}`);
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

async function loadInitialData() {
  const [remRes, notifRes, payRes] = await Promise.all([
    apiFetch('/api/reminders'),
    apiFetch('/api/notifications'),
    apiFetch('/api/payments'),
  ]);

  state.reminders = remRes.items;
  state.summary = remRes.summary;
  state.notifications = notifRes.items;
  state.paymentIntents = payRes.paymentIntents;
  state.paymentLinks = payRes.paymentLinks;
  state.transactions = payRes.transactions;

  renderAll();
}

function renderAll() {
  renderSummary();
  renderReminders();
  renderInspector();
}

function renderSummary() {
  const s = state.summary;
  if (!s) return;
  document.getElementById('kpiTotal').textContent = formatINR(s.totalMonthly);
  document.getElementById('kpiCycle').textContent = `Cycle ${s.cycle} (${s.totalCount} items)`;
  document.getElementById('kpiPending').textContent = formatINR(s.pendingAmount);
  document.getElementById('kpiPendingCount').textContent = `${s.pendingCount} due this month`;
  document.getElementById('kpiPaid').textContent = formatINR(s.paidAmount);
  document.getElementById('kpiPaidCount').textContent = `${s.paidCount} settled`;
}

function renderReminders() {
  const grid = document.getElementById('remindersGrid');
  const filtered = state.reminders.filter((r) => {
    if (state.filter === 'ALL') return true;
    if (state.filter === 'STAFF_SALARY' || state.filter === 'UTILITY_BILL') return r.category === state.filter;
    return r.status === state.filter;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column: 1 / -1;">No reminders match this filter. Click <strong>+ Add Reminder</strong> to create one.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((r) => {
      const isPaid = r.status === 'PAID';
      const catBadge =
        r.category === 'STAFF_SALARY'
          ? `<span class="badge badge-staff">${escapeHtml(r.roleOrProvider)}</span>`
          : `<span class="badge badge-bill">${escapeHtml(r.roleOrProvider)}</span>`;
      const statusBadge = isPaid
        ? `<span class="badge badge-paid">PAID</span>`
        : `<span class="badge badge-pending">PENDING</span>`;

      return `
        <article class="reminder-card ${isPaid ? 'is-paid' : ''}">
          <div>
            <div class="card-top">
              <div class="badge-row">${catBadge}${statusBadge}</div>
              <div class="card-amount">${formatINR(r.amount)}</div>
            </div>
            <h3 class="card-title">${escapeHtml(r.title)}</h3>
            <div class="card-payee">${escapeHtml(r.payeeName)}</div>
          </div>

          <div class="card-meta">
            <div><span>Due Date</span>Day ${r.dueDay} (${escapeHtml(r.cycle)})</div>
            <div><span>Preferred Mode</span>${escapeHtml(r.payeeDetails?.preferredMethod || 'UPI')}</div>
            <div><span>UPI / Handle</span>${escapeHtml(r.payeeDetails?.upiId || '—')}</div>
            <div><span>Contact</span>${escapeHtml(r.payeeDetails?.phone || '—')}</div>
          </div>

          ${r.notes ? `<p class="card-notes">${escapeHtml(r.notes)}</p>` : ''}

          <div class="card-actions">
            <button class="btn btn-ghost btn-sm" data-action="notify" data-id="${escapeHtml(r.id)}" title="Schedule notification in 3s">
              🔔 Notify (3s)
            </button>
            <button class="btn ${isPaid ? 'btn-ghost' : 'btn-primary'} btn-sm btn-grow" data-action="pay" data-id="${escapeHtml(r.id)}" ${isPaid ? 'disabled' : ''}>
              ${isPaid ? 'Settled ✓' : 'Pay Now →'}
            </button>
            <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${escapeHtml(r.id)}">Edit</button>
            <button class="btn btn-danger-ghost btn-sm" data-action="delete" data-id="${escapeHtml(r.id)}">Del</button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderInspector() {
  const body = document.getElementById('inspectorBody');
  if (state.inspectorTab === 'notifications') {
    if (state.notifications.length === 0) {
      body.innerHTML = `<div class="empty-state">No notifications scheduled yet. Click <strong>Schedule Notification (3s)</strong> above to test the 3-second backend scheduler.</div>`;
      return;
    }
    body.innerHTML = `
      <table class="log-table">
        <thead>
          <tr><th>Job ID</th><th>Title &amp; Message</th><th>Status</th><th>Delay / Latency</th><th>Scheduled At</th></tr>
        </thead>
        <tbody>
          ${state.notifications
            .map(
              (n) => `
              <tr>
                <td><span class="mono-tag">${escapeHtml(n.id)}</span></td>
                <td><strong>${escapeHtml(n.title)}</strong><br/><span style="color:var(--muted)">${escapeHtml(n.message)}</span></td>
                <td><span class="badge ${n.status === 'DELIVERED' ? 'badge-paid' : 'badge-pending'}">${escapeHtml(n.status)}</span></td>
                <td>${n.latencyMs !== null ? `${n.latencyMs} ms` : `waiting ${n.delayMs} ms`}</td>
                <td>${new Date(n.scheduledAt).toLocaleTimeString()}</td>
              </tr>
            `
            )
            .join('')}
        </tbody>
      </table>
    `;
    return;
  }

  if (state.inspectorTab === 'payments') {
    if (state.paymentLinks.length === 0) {
      body.innerHTML = `<div class="empty-state">No payment intents or links created yet. Click <strong>Pay Now</strong> on any reminder to step through the Payment API flow.</div>`;
      return;
    }
    body.innerHTML = `
      <table class="log-table">
        <thead>
          <tr><th>Link ID</th><th>Payee &amp; Details</th><th>Method</th><th>Amount</th><th>Status</th><th>Action</th></tr>
        </thead>
        <tbody>
          ${state.paymentLinks
            .map((lnk) => {
              const txn = state.transactions.find((t) => t.paymentLinkId === lnk.id);
              return `
                <tr>
                  <td><span class="mono-tag">${escapeHtml(lnk.id)}</span></td>
                  <td>
                    <strong>${escapeHtml(lnk.basicDetails.title)}</strong> — ${escapeHtml(lnk.basicDetails.payeeName)}<br/>
                    <span style="color:var(--muted)">${escapeHtml(lnk.shortPath)}${txn ? ` • Receipt: ${escapeHtml(txn.receiptNumber)}` : ''}</span>
                  </td>
                  <td>${escapeHtml(lnk.basicDetails.paymentMethod)} (${escapeHtml(lnk.basicDetails.payerMaskedAccount)})</td>
                  <td><strong>${formatINR(lnk.amount)}</strong></td>
                  <td><span class="badge ${lnk.status === 'PAID' ? 'badge-paid' : 'badge-info'}">${escapeHtml(lnk.status)}</span></td>
                  <td>
                    <button class="btn btn-ghost btn-sm" data-open-link="${escapeHtml(lnk.id)}">
                      ${lnk.status === 'PAID' ? 'View Receipt' : 'Open Checkout'}
                    </button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;
    return;
  }

  if (state.apiLogs.length === 0) {
    body.innerHTML = `<div class="empty-state">API calls will appear here.</div>`;
    return;
  }
  body.innerHTML = `
    <table class="log-table">
      <thead>
        <tr><th>Time</th><th>Method</th><th>Endpoint</th><th>Status</th><th>Duration</th></tr>
      </thead>
      <tbody>
        ${state.apiLogs
          .map(
            (l) => `
            <tr>
              <td>${escapeHtml(l.at)}</td>
              <td><span class="mono-tag">${escapeHtml(l.method)}</span></td>
              <td><code>${escapeHtml(l.path)}</code></td>
              <td><span class="badge ${l.ok ? 'badge-paid' : 'badge-fail'}">${l.status} ${escapeHtml(l.summary)}</span></td>
              <td>${l.durationMs} ms</td>
            </tr>
          `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

// 3-Second Notification Scheduling + Live SSE Delivery
async function triggerScheduledNotification(reminderId = null) {
  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }

  const res = await apiFetch('/api/notifications/schedule', {
    method: 'POST',
    body: JSON.stringify({
      ...(reminderId ? { reminderId } : {}),
      delayMs: 3000,
      channel: 'IN_APP',
    }),
  });

  const job = res.job;
  upsertNotificationJob(job);
  startCountdownBanner(job);
}

function upsertNotificationJob(job) {
  const idx = state.notifications.findIndex((n) => n.id === job.id);
  if (idx >= 0) {
    state.notifications[idx] = job;
  } else {
    state.notifications.unshift(job);
  }
  if (state.inspectorTab === 'notifications') renderInspector();
}

function startCountdownBanner(job) {
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  const banner = document.getElementById('countdownBanner');
  const textEl = document.getElementById('countdownText');
  const idEl = document.getElementById('countdownJobId');

  banner.classList.remove('hidden');
  idEl.textContent = job.id;

  const targetMs = new Date(job.executeAt).getTime();
  const update = () => {
    const remaining = Math.max(0, (targetMs - Date.now()) / 1000);
    if (remaining <= 0) {
      textEl.textContent = `Delivering "${job.title}" now...`;
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    } else {
      textEl.textContent = `Scheduled "${job.title}" — arriving in ${remaining.toFixed(1)}s...`;
    }
  };
  update();
  state.countdownTimer = setInterval(update, 100);
}

function showNotificationToast(job) {
  const banner = document.getElementById('countdownBanner');
  banner.classList.add('hidden');
  if (state.countdownTimer) {
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }

  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = 'toast-card';

  const reminder = state.reminders.find((r) => r.id === job.reminderId);
  const canPay = reminder && reminder.status !== 'PAID';

  toast.innerHTML = `
    <div class="toast-head">
      <span class="toast-title">🔔 ${escapeHtml(job.title)}</span>
      <span class="badge badge-paid">in ${job.latencyMs ?? 3000}ms</span>
    </div>
    <div class="toast-body">${escapeHtml(job.message)}</div>
    <div class="toast-actions">
      <span class="mono-tag">${escapeHtml(job.id)}</span>
      <div style="display:flex; gap:6px;">
        ${canPay ? `<button class="btn btn-primary btn-sm" data-toast-pay="${escapeHtml(reminder.id)}">Pay Now →</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-toast-close>Dismiss</button>
      </div>
    </div>
  `;

  toast.querySelector('[data-toast-close]').addEventListener('click', () => toast.remove());
  const payBtn = toast.querySelector('[data-toast-pay]');
  if (payBtn) {
    payBtn.addEventListener('click', () => {
      toast.remove();
      openPaymentModal(payBtn.dataset.toastPay);
    });
  }

  container.prepend(toast);

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(job.title, { body: job.message });
    } catch {
      // ignore desktop notification errors
    }
  }
}

function showToastMessage(title, message, isSuccess = true) {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast-card ${isSuccess ? 'toast-ok' : ''}`;
  toast.innerHTML = `
    <div class="toast-head">
      <span class="toast-title">${escapeHtml(title)}</span>
      <button class="btn btn-ghost btn-sm" data-toast-close>✕</button>
    </div>
    <div class="toast-body" style="margin-bottom:0">${escapeHtml(message)}</div>
  `;
  toast.querySelector('[data-toast-close]').addEventListener('click', () => toast.remove());
  container.prepend(toast);
  setTimeout(() => toast.remove(), 5000);
}

function connectSSE() {
  const pill = document.getElementById('sseStatus');
  const es = new EventSource('/api/notifications/stream');

  es.addEventListener('connected', () => {
    pill.className = 'status-pill status-connected';
    pill.innerHTML = `<span class="dot"></span> Live Scheduler Connected`;
  });

  es.addEventListener('notification_scheduled', (evt) => {
    const job = JSON.parse(evt.data);
    upsertNotificationJob(job);
  });

  es.addEventListener('notification_delivered', (evt) => {
    const job = JSON.parse(evt.data);
    upsertNotificationJob(job);
    showNotificationToast(job);
  });

  es.addEventListener('payment_succeeded', async () => {
    await loadInitialData();
  });

  es.onerror = () => {
    pill.className = 'status-pill status-error';
    pill.innerHTML = `<span class="dot"></span> Reconnecting...`;
  };
}

// CRUD Modal Logic
function openReminderModal(reminder = null) {
  const modal = document.getElementById('reminderModal');
  const errBox = document.getElementById('reminderFormError');
  errBox.classList.add('hidden');
  errBox.textContent = '';

  document.getElementById('reminderModalTitle').textContent = reminder ? 'Edit Monthly Reminder' : 'Add Monthly Reminder';
  document.getElementById('remId').value = reminder ? reminder.id : '';
  document.getElementById('remCategory').value = reminder ? reminder.category : 'STAFF_SALARY';
  document.getElementById('remRole').value = reminder ? reminder.roleOrProvider : '';
  document.getElementById('remTitle').value = reminder ? reminder.title : '';
  document.getElementById('remPayeeName').value = reminder ? reminder.payeeName : '';
  document.getElementById('remAmount').value = reminder ? reminder.amount : '';
  document.getElementById('remDueDay').value = reminder ? reminder.dueDay : 5;
  document.getElementById('remUpi').value = reminder?.payeeDetails?.upiId || '';
  document.getElementById('remPhone').value = reminder?.payeeDetails?.phone || '';
  document.getElementById('remNotes').value = reminder?.notes || '';

  modal.classList.remove('hidden');
}

async function handleReminderFormSubmit(e) {
  e.preventDefault();
  const errBox = document.getElementById('reminderFormError');
  errBox.classList.add('hidden');

  const id = document.getElementById('remId').value;
  const payload = {
    category: document.getElementById('remCategory').value,
    roleOrProvider: document.getElementById('remRole').value.trim(),
    title: document.getElementById('remTitle').value.trim(),
    payeeName: document.getElementById('remPayeeName').value.trim(),
    amount: Number(document.getElementById('remAmount').value),
    dueDay: Number(document.getElementById('remDueDay').value),
    notes: document.getElementById('remNotes').value.trim(),
    payeeDetails: {
      upiId: document.getElementById('remUpi').value.trim(),
      phone: document.getElementById('remPhone').value.trim(),
    },
  };

  try {
    if (id) {
      await apiFetch(`/api/reminders/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
    } else {
      await apiFetch('/api/reminders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }
    document.getElementById('reminderModal').classList.add('hidden');
    await loadInitialData();
    showToastMessage('Reminder Saved', `${payload.title} (${formatINR(payload.amount)}) updated.`);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

// Multi-Step Payment Flow + Hosted Payment Link
function setPaymentStep(step) {
  state.activePayment.step = step;
  [1, 2, 3].forEach((n) => {
    document.getElementById(`paymentStep${n}`).classList.toggle('hidden', n !== step);
    const ind = document.getElementById(`stepIndicator${n}`);
    ind.classList.toggle('active', n === step);
    ind.classList.toggle('done', n < step);
  });
  document.getElementById('paymentErrorBox').classList.add('hidden');
}

function openPaymentModal(reminderId) {
  const reminder = state.reminders.find((r) => r.id === reminderId);
  if (!reminder) return;

  state.activePayment = {
    reminder,
    intent: null,
    paymentLink: null,
    transaction: null,
    step: 1,
    idempotencyKey: newIdempotencyKey(),
  };

  document.getElementById('paymentModalTitle').textContent = `Pay: ${reminder.title}`;
  document.getElementById('paymentModalSub').textContent = `${reminder.payeeName} • Cycle ${reminder.cycle}`;

  document.getElementById('payStep1Summary').innerHTML = `
    <div class="summary-row"><span>Payee</span><strong>${escapeHtml(reminder.payeeName)}</strong></div>
    <div class="summary-row"><span>Category / Role</span><strong>${escapeHtml(reminder.roleOrProvider)}</strong></div>
    <div class="summary-row"><span>Billing Cycle</span><strong>${escapeHtml(reminder.cycle)} (Due Day ${reminder.dueDay})</strong></div>
    <div class="summary-row"><span>Payee Handle</span><strong>${escapeHtml(reminder.payeeDetails?.upiId || 'Bank / Cash')}</strong></div>
  `;

  document.getElementById('payAmountInput').value = reminder.amount;
  document.getElementById('payNoteInput').value = `${reminder.title} - ${reminder.cycle}`;

  document.getElementById('checkoutAuthorizeView').classList.remove('hidden');
  document.getElementById('checkoutReceiptView').classList.add('hidden');

  setPaymentStep(1);
  document.getElementById('paymentModal').classList.remove('hidden');
}

function syncMethodInputs() {
  const selected = document.querySelector('input[name="payMethod"]:checked')?.value || 'UPI';
  document.querySelectorAll('.method-option').forEach((el) => {
    const input = el.querySelector('input');
    el.classList.toggle('active', input.value === selected);
  });
  document.getElementById('upiFieldGroup').classList.toggle('hidden', selected !== 'UPI');
  document.getElementById('bankFieldGroup').classList.toggle('hidden', selected !== 'BANK_TRANSFER');
  document.getElementById('cardFieldGroup').classList.toggle('hidden', selected !== 'CARD');
}

async function handleCreatePaymentIntent() {
  const errBox = document.getElementById('paymentErrorBox');
  errBox.classList.add('hidden');

  const { reminder, idempotencyKey } = state.activePayment;
  const method = document.querySelector('input[name="payMethod"]:checked')?.value || 'UPI';
  const amount = Number(document.getElementById('payAmountInput').value);
  const note = document.getElementById('payNoteInput').value.trim();

  const body = {
    reminderId: reminder.id,
    amount,
    paymentMethod: method,
    note,
  };
  if (method === 'UPI') body.payerUpiId = document.getElementById('payerUpiInput').value.trim();
  if (method === 'BANK_TRANSFER') body.accountLast4 = document.getElementById('accountLast4Input').value.trim();
  if (method === 'CARD') body.cardLast4 = document.getElementById('cardLast4Input').value.trim();

  try {
    const res = await apiFetch('/api/payments/intents', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(body),
    });

    state.activePayment.intent = res.paymentIntent;
    state.activePayment.paymentLink = res.paymentLink;

    await loadInitialData();
    populateStep3Checkout(res.paymentIntent, res.paymentLink, null);
    setPaymentStep(3);
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

function populateStep3Checkout(intent, paymentLink, transaction) {
  document.getElementById('step3IntentId').textContent = intent.id;
  document.getElementById('paymentLinkUrlInput').value = paymentLink.url;
  document.getElementById('openLinkAnchor').href = paymentLink.shortPath;

  const details = paymentLink.basicDetails;
  document.getElementById('payStep3Summary').innerHTML = `
    <div class="summary-row"><span>Payee</span><strong>${escapeHtml(details.payeeName)} (${escapeHtml(details.roleOrProvider)})</strong></div>
    <div class="summary-row"><span>Amount</span><strong>${formatINR(paymentLink.amount)}</strong></div>
    <div class="summary-row"><span>Payment Method</span><strong>${escapeHtml(details.paymentMethod)} • ${escapeHtml(details.payerMaskedAccount)}</strong></div>
    <div class="summary-row"><span>Cycle &amp; Note</span><strong>${escapeHtml(paymentLink.cycle)} — ${escapeHtml(details.note)}</strong></div>
  `;

  if (transaction || intent.status === 'SUCCEEDED') {
    showFinalReceipt(transaction, paymentLink);
  } else {
    document.getElementById('checkoutAuthorizeView').classList.remove('hidden');
    document.getElementById('checkoutReceiptView').classList.add('hidden');
  }
}

function showFinalReceipt(transaction, paymentLink) {
  document.getElementById('checkoutAuthorizeView').classList.add('hidden');
  document.getElementById('checkoutReceiptView').classList.remove('hidden');
  document.getElementById('stepIndicator3').classList.add('done');

  const txn = transaction || state.transactions.find((t) => t.paymentLinkId === paymentLink.id);
  document.getElementById('receiptSubtitle').textContent =
    `${paymentLink.basicDetails.title} for ${paymentLink.cycle} is now marked PAID.`;

  document.getElementById('receiptDetailsBox').innerHTML = `
    <div class="summary-row"><span>Receipt Number</span><strong>${escapeHtml(txn?.receiptNumber || 'RCPT-PAID')}</strong></div>
    <div class="summary-row"><span>Gateway / UTR Ref</span><strong>${escapeHtml(txn?.gatewayRef || 'SETTLED')}</strong></div>
    <div class="summary-row"><span>Amount Paid</span><strong>${formatINR(paymentLink.amount)}</strong></div>
    <div class="summary-row"><span>Paid Via</span><strong>${escapeHtml(paymentLink.basicDetails.paymentMethod)} (${escapeHtml(paymentLink.basicDetails.payerMaskedAccount)})</strong></div>
    <div class="summary-row"><span>Payment Link</span><strong>${escapeHtml(paymentLink.shortPath)}</strong></div>
    <div class="summary-row"><span>Settled At</span><strong>${txn?.paidAt ? new Date(txn.paidAt).toLocaleString() : 'Just now'}</strong></div>
  `;
}

async function handleConfirmPayment(simulateFailure = false) {
  const errBox = document.getElementById('paymentErrorBox');
  errBox.classList.add('hidden');

  const { intent, paymentLink } = state.activePayment;
  if (!intent) return;

  try {
    const res = await apiFetch(`/api/payments/intents/${encodeURIComponent(intent.id)}/confirm`, {
      method: 'POST',
      headers: { 'Idempotency-Key': `confirm_${intent.id}` },
      body: JSON.stringify({ simulateFailure }),
    });

    state.activePayment.intent = res.paymentIntent;
    state.activePayment.paymentLink = res.paymentLink;
    state.activePayment.transaction = res.transaction;

    await loadInitialData();
    showFinalReceipt(res.transaction, res.paymentLink);
    showToastMessage(
      'Payment Succeeded',
      `${formatINR(res.transaction.amount)} paid to ${res.transaction.payeeName} (${res.transaction.receiptNumber}).`
    );
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

async function openPaymentLinkById(linkId) {
  try {
    const data = await apiFetch(`/api/payments/links/${encodeURIComponent(linkId)}`);
    state.activePayment = {
      reminder: data.reminder,
      intent: data.paymentIntent,
      paymentLink: data.paymentLink,
      transaction: data.transaction,
      step: 3,
      idempotencyKey: newIdempotencyKey(),
    };
    document.getElementById('paymentModalTitle').textContent = `Payment Link: ${data.paymentLink.basicDetails.title}`;
    document.getElementById('paymentModalSub').textContent = `${data.paymentLink.id} • ${data.paymentLink.basicDetails.payeeName}`;
    populateStep3Checkout(data.paymentIntent, data.paymentLink, data.transaction);
    setPaymentStep(3);
    document.getElementById('paymentModal').classList.remove('hidden');
  } catch (err) {
    showToastMessage('Payment Link Error', err.message, false);
  }
}

function bindEvents() {
  document.getElementById('globalNotifyBtn').addEventListener('click', () => {
    triggerScheduledNotification().catch((err) => showToastMessage('Error', err.message, false));
  });

  document.getElementById('addReminderBtn').addEventListener('click', () => openReminderModal(null));

  document.getElementById('resetDataBtn').addEventListener('click', async () => {
    await apiFetch('/api/reminders/reset', { method: 'POST' });
    await loadInitialData();
    showToastMessage('Defaults Restored', 'Reset to hardcoded staff salaries and monthly bills.');
  });

  document.getElementById('filterTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.filter = btn.dataset.filter;
    document.querySelectorAll('#filterTabs .tab').forEach((t) => t.classList.toggle('active', t === btn));
    renderReminders();
  });

  document.getElementById('inspectorTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn) return;
    state.inspectorTab = btn.dataset.panel;
    document.querySelectorAll('#inspectorTabs .tab').forEach((t) => t.classList.toggle('active', t === btn));
    renderInspector();
  });

  document.getElementById('inspectorBody').addEventListener('click', (e) => {
    const linkBtn = e.target.closest('[data-open-link]');
    if (linkBtn) {
      openPaymentLinkById(linkBtn.dataset.openLink);
    }
  });

  document.getElementById('remindersGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    const reminder = state.reminders.find((r) => r.id === id);

    if (action === 'notify') {
      await triggerScheduledNotification(id);
    } else if (action === 'pay') {
      openPaymentModal(id);
    } else if (action === 'edit' && reminder) {
      openReminderModal(reminder);
    } else if (action === 'delete') {
      await apiFetch(`/api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadInitialData();
      showToastMessage('Reminder Deleted', `Removed ${reminder?.title || id}.`);
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  document.getElementById('reminderForm').addEventListener('submit', handleReminderFormSubmit);

  document.getElementById('toStep2Btn').addEventListener('click', () => {
    const amt = Number(document.getElementById('payAmountInput').value);
    const errBox = document.getElementById('paymentErrorBox');
    if (!Number.isFinite(amt) || amt <= 0) {
      errBox.textContent = 'Amount must be greater than 0.';
      errBox.classList.remove('hidden');
      return;
    }
    setPaymentStep(2);
  });

  document.getElementById('backToStep1Btn').addEventListener('click', () => setPaymentStep(1));
  document.getElementById('methodSelector').addEventListener('change', syncMethodInputs);
  document.getElementById('createIntentBtn').addEventListener('click', handleCreatePaymentIntent);
  document.getElementById('confirmPaymentBtn').addEventListener('click', () => handleConfirmPayment(false));
  document.getElementById('simulateDeclineBtn').addEventListener('click', () => handleConfirmPayment(true));

  document.getElementById('copyLinkBtn').addEventListener('click', async () => {
    const url = document.getElementById('paymentLinkUrlInput').value;
    try {
      await navigator.clipboard.writeText(url);
      showToastMessage('Payment Link Copied', url);
    } catch {
      showToastMessage('Payment Link', url);
    }
  });
}

(async function init() {
  bindEvents();
  syncMethodInputs();
  connectSSE();
  await loadInitialData();

  // If opened directly via /pay/:linkId, jump straight into that Payment Link checkout
  const match = window.location.pathname.match(/^\/pay\/([^/]+)$/);
  if (match) {
    await openPaymentLinkById(decodeURIComponent(match[1]));
  }
})();
