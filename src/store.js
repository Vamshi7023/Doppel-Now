const crypto = require('node:crypto');

function getCurrentCycle() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function buildSeedReminders() {
  const cycle = getCurrentCycle();
  const timestamp = new Date().toISOString();
  return [
    {
      id: 'rem_cook_01',
      title: 'Cook Salary',
      payeeName: 'Ramesh Sharma',
      roleOrProvider: 'Cook',
      category: 'STAFF_SALARY',
      amount: 12000,
      currency: 'INR',
      dueDay: 1,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '+91-9876543210',
        upiId: 'ramesh.cook@upi',
        preferredMethod: 'UPI',
      },
      notes: 'Monthly breakfast & dinner preparation',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'rem_cleaner_02',
      title: 'Cleaner Salary',
      payeeName: 'Sunita Devi',
      roleOrProvider: 'Cleaner',
      category: 'STAFF_SALARY',
      amount: 4500,
      currency: 'INR',
      dueDay: 3,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '+91-9876543211',
        upiId: 'sunita.clean@upi',
        preferredMethod: 'UPI',
      },
      notes: 'Daily housekeeping & laundry',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'rem_driver_03',
      title: 'Driver Salary',
      payeeName: 'Vikram Singh',
      roleOrProvider: 'Driver',
      category: 'STAFF_SALARY',
      amount: 18000,
      currency: 'INR',
      dueDay: 5,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '+91-9876543212',
        upiId: 'vikram.drive@upi',
        preferredMethod: 'BANK_TRANSFER',
      },
      notes: 'Full-time weekday commute & errands',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'rem_dogwalker_04',
      title: 'Dog-Walker Salary',
      payeeName: 'Arjun Verma',
      roleOrProvider: 'Dog-Walker',
      category: 'STAFF_SALARY',
      amount: 3500,
      currency: 'INR',
      dueDay: 7,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '+91-9876543213',
        upiId: 'arjun.paws@upi',
        preferredMethod: 'UPI',
      },
      notes: 'Morning & evening walks for Bruno',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'rem_rent_05',
      title: 'Monthly House Rent',
      payeeName: 'Prestige Residences LLP',
      roleOrProvider: 'Rent',
      category: 'UTILITY_BILL',
      amount: 35000,
      currency: 'INR',
      dueDay: 5,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '+91-9800011223',
        upiId: 'prestige.rent@icici',
        preferredMethod: 'BANK_TRANSFER',
      },
      notes: 'Apt 402 monthly lease payment',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
    {
      id: 'rem_electricity_06',
      title: 'Electricity Bill',
      payeeName: 'BESCOM Power Utility',
      roleOrProvider: 'Electricity',
      category: 'UTILITY_BILL',
      amount: 2850,
      currency: 'INR',
      dueDay: 15,
      cycle,
      status: 'PENDING',
      active: true,
      payeeDetails: {
        phone: '1912',
        upiId: 'bescom.bill@bbps',
        preferredMethod: 'UPI',
      },
      notes: 'Consumer ID: KA-4490-8821',
      lastPaidAt: null,
      lastPaymentId: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    },
  ];
}

function createId(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

const store = {
  reminders: buildSeedReminders(),
  notifications: [],
  paymentIntents: [],
  paymentLinks: [],
  transactions: [],
  idempotencyKeys: new Map(),
};

function resetStore() {
  store.reminders = buildSeedReminders();
  store.notifications = [];
  store.paymentIntents = [];
  store.paymentLinks = [];
  store.transactions = [];
  store.idempotencyKeys.clear();
  return store.reminders;
}

module.exports = {
  store,
  resetStore,
  createId,
  getCurrentCycle,
};
