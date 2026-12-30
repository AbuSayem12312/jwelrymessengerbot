const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

const DEFAULT_STORE = {
  products: [
    {
      id: 'P001',
      name: 'হ্যান্ডমেড রুপার ঝুমকা',
      description: 'খাঁটি রুপার তৈরি ঐতিহ্যবাহী হাতের কাজের ঝুমকা',
      price: 1500,
      sizes: ['Free Size'],
      stock: 5,
      imageUrl: '',
      deliveryInsideDhaka: 80,
      deliveryOutsideDhaka: 150,
      active: true,
      createdAt: new Date().toISOString()
    }
  ],
  orders: [],
  admins: [],
  adminPendingImages: {},
  customerTestMode: {},
  conversations: {}
};

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify(DEFAULT_STORE, null, 2), 'utf8');
  }
}

function loadStore() {
  ensureStore();
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const data = JSON.parse(raw);
    return {
      products: Array.isArray(data.products) ? data.products : [],
      orders: Array.isArray(data.orders) ? data.orders : [],
      admins: Array.isArray(data.admins) ? data.admins : [],
      adminPendingImages: data.adminPendingImages || {},
      customerTestMode: data.customerTestMode || {},
      conversations: data.conversations || {}
    };
  } catch (err) {
    console.error('Store read error, resetting to default:', err.message);
    saveStore(DEFAULT_STORE);
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
}

function saveStore(store) {
  ensureStore();
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function generateId(prefix, existingList) {
  let maxNum = 0;
  for (const item of existingList) {
    const match = String(item.id || '').match(/\d+$/);
    if (match) {
      const n = parseInt(match[0], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

function getConversation(store, psid) {
  if (!Array.isArray(store.conversations[psid])) {
    store.conversations[psid] = [];
  }
  return store.conversations[psid];
}

function appendConversation(store, psid, role, text) {
  const history = getConversation(store, psid);
  history.push({ role, text: String(text || '').slice(0, 1500), at: new Date().toISOString() });
  // Keep only the last 12 messages per user
  if (history.length > 12) {
    store.conversations[psid] = history.slice(-12);
  }
}

module.exports = {
  loadStore,
  saveStore,
  generateId,
  getConversation,
  appendConversation
};
