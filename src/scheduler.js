const { store, createId } = require('./store');

const sseClients = new Set();
const activeTimers = new Map();

function addSseClient(res) {
  sseClients.add(res);
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, connectedAt: new Date().toISOString() })}\n\n`);
}

function removeSseClient(res) {
  sseClients.delete(res);
}

function broadcastEvent(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function scheduleNotification({
  reminderId = null,
  title,
  message,
  payeeName = null,
  amount = null,
  currency = 'INR',
  channel = 'IN_APP',
  delayMs = 3000,
}) {
  const nowMs = Date.now();
  const scheduledAt = new Date(nowMs).toISOString();
  const executeAt = new Date(nowMs + delayMs).toISOString();

  const job = {
    id: createId('notif'),
    reminderId,
    title,
    message,
    payeeName,
    amount,
    currency,
    channel,
    delayMs,
    status: 'SCHEDULED',
    scheduledAt,
    executeAt,
    deliveredAt: null,
    latencyMs: null,
  };

  store.notifications.unshift(job);
  if (store.notifications.length > 50) {
    store.notifications.length = 50;
  }

  broadcastEvent('notification_scheduled', job);

  const timer = setTimeout(() => {
    activeTimers.delete(job.id);
    const deliveredMs = Date.now();
    job.status = 'DELIVERED';
    job.deliveredAt = new Date(deliveredMs).toISOString();
    job.latencyMs = deliveredMs - nowMs;

    broadcastEvent('notification_delivered', job);
  }, delayMs);

  // Prevent timer from keeping test runner alive unnecessarily if server is closing
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  activeTimers.set(job.id, timer);

  return job;
}

function clearAllTimers() {
  for (const timer of activeTimers.values()) {
    clearTimeout(timer);
  }
  activeTimers.clear();
  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // ignore
    }
  }
  sseClients.clear();
}

module.exports = {
  addSseClient,
  removeSseClient,
  broadcastEvent,
  scheduleNotification,
  clearAllTimers,
};
