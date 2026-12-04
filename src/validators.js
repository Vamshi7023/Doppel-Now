const VALID_CATEGORIES = new Set(['STAFF_SALARY', 'UTILITY_BILL']);
const VALID_STATUSES = new Set(['PENDING', 'PAID']);
const VALID_PAYMENT_METHODS = new Set(['UPI', 'BANK_TRANSFER', 'CARD']);

class AppError extends Error {
  constructor(statusCode, code, message, field = null, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.field = field;
    this.details = details;
  }

  toJSON() {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.field ? { field: this.field } : {}),
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

function validateReminderPayload(payload, { partial = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError(400, 'INVALID_BODY', 'Request body must be a JSON object');
  }

  const errors = [];

  if (!partial || payload.title !== undefined) {
    if (typeof payload.title !== 'string' || payload.title.trim().length < 2 || payload.title.trim().length > 80) {
      errors.push({ field: 'title', message: 'title must be between 2 and 80 characters' });
    }
  }

  if (!partial || payload.payeeName !== undefined) {
    if (typeof payload.payeeName !== 'string' || payload.payeeName.trim().length < 2 || payload.payeeName.trim().length > 80) {
      errors.push({ field: 'payeeName', message: 'payeeName must be between 2 and 80 characters' });
    }
  }

  if (!partial || payload.roleOrProvider !== undefined) {
    if (typeof payload.roleOrProvider !== 'string' || payload.roleOrProvider.trim().length < 2 || payload.roleOrProvider.trim().length > 40) {
      errors.push({ field: 'roleOrProvider', message: 'roleOrProvider must be between 2 and 40 characters' });
    }
  }

  if (!partial || payload.category !== undefined) {
    if (!VALID_CATEGORIES.has(payload.category)) {
      errors.push({ field: 'category', message: 'category must be STAFF_SALARY or UTILITY_BILL' });
    }
  }

  if (!partial || payload.amount !== undefined) {
    if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount) || payload.amount <= 0 || payload.amount > 10000000) {
      errors.push({ field: 'amount', message: 'amount must be a positive number up to 10,000,000' });
    }
  }

  if (!partial || payload.dueDay !== undefined) {
    if (!Number.isInteger(payload.dueDay) || payload.dueDay < 1 || payload.dueDay > 31) {
      errors.push({ field: 'dueDay', message: 'dueDay must be an integer between 1 and 31' });
    }
  }

  if (payload.status !== undefined && !VALID_STATUSES.has(payload.status)) {
    errors.push({ field: 'status', message: 'status must be PENDING or PAID' });
  }

  if (payload.active !== undefined && typeof payload.active !== 'boolean') {
    errors.push({ field: 'active', message: 'active must be a boolean' });
  }

  if (payload.payeeDetails !== undefined) {
    if (typeof payload.payeeDetails !== 'object' || payload.payeeDetails === null || Array.isArray(payload.payeeDetails)) {
      errors.push({ field: 'payeeDetails', message: 'payeeDetails must be an object' });
    } else {
      if (
        payload.payeeDetails.preferredMethod !== undefined &&
        !VALID_PAYMENT_METHODS.has(payload.payeeDetails.preferredMethod)
      ) {
        errors.push({
          field: 'payeeDetails.preferredMethod',
          message: 'preferredMethod must be UPI, BANK_TRANSFER, or CARD',
        });
      }
      if (
        payload.payeeDetails.upiId !== undefined &&
        payload.payeeDetails.upiId !== '' &&
        (typeof payload.payeeDetails.upiId !== 'string' || !payload.payeeDetails.upiId.includes('@'))
      ) {
        errors.push({
          field: 'payeeDetails.upiId',
          message: 'upiId must be a valid UPI handle (e.g., name@bank)',
        });
      }
    }
  }

  if (errors.length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', errors[0].message, errors[0].field, errors);
  }
}

function validateScheduleNotificationPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError(400, 'INVALID_BODY', 'Request body must be a JSON object');
  }

  const delayMs = payload.delayMs === undefined ? 3000 : payload.delayMs;
  if (!Number.isInteger(delayMs) || delayMs < 200 || delayMs > 60000) {
    throw new AppError(422, 'VALIDATION_ERROR', 'delayMs must be an integer between 200 and 60000', 'delayMs');
  }

  if (payload.channel !== undefined && !['IN_APP', 'PUSH', 'SMS', 'WHATSAPP'].includes(payload.channel)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'channel must be IN_APP, PUSH, SMS, or WHATSAPP', 'channel');
  }

  return { delayMs };
}

function validatePaymentIntentPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError(400, 'INVALID_BODY', 'Request body must be a JSON object');
  }

  if (!payload.reminderId || typeof payload.reminderId !== 'string') {
    throw new AppError(422, 'VALIDATION_ERROR', 'reminderId is required', 'reminderId');
  }

  const method = payload.paymentMethod || 'UPI';
  if (!VALID_PAYMENT_METHODS.has(method)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'paymentMethod must be UPI, BANK_TRANSFER, or CARD', 'paymentMethod');
  }

  if (payload.amount !== undefined) {
    if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount) || payload.amount <= 0) {
      throw new AppError(422, 'VALIDATION_ERROR', 'amount must be a positive number', 'amount');
    }
  }

  if (method === 'UPI' && payload.payerUpiId !== undefined) {
    if (typeof payload.payerUpiId !== 'string' || !payload.payerUpiId.includes('@')) {
      throw new AppError(422, 'VALIDATION_ERROR', 'payerUpiId must contain @ (e.g. user@okaxis)', 'payerUpiId');
    }
  }

  if (method === 'CARD' && payload.cardLast4 !== undefined) {
    if (typeof payload.cardLast4 !== 'string' || !/^\d{4}$/.test(payload.cardLast4)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'cardLast4 must be 4 digits', 'cardLast4');
    }
  }

  if (method === 'BANK_TRANSFER' && payload.accountLast4 !== undefined) {
    if (typeof payload.accountLast4 !== 'string' || !/^\d{4}$/.test(payload.accountLast4)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'accountLast4 must be 4 digits', 'accountLast4');
    }
  }
}

module.exports = {
  AppError,
  VALID_CATEGORIES,
  VALID_STATUSES,
  VALID_PAYMENT_METHODS,
  validateReminderPayload,
  validateScheduleNotificationPayload,
  validatePaymentIntentPayload,
};
