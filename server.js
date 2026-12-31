require('dotenv').config();
const express = require('express');
const { loadStore, saveStore, generateId, getConversation, appendConversation } = require('./storage');
const { processAdminMessage, processCustomerMessage } = require('./gemini');
const { sendTextMessage, sendImageMessage } = require('./messenger');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const FB_VERIFY_TOKEN = process.env.FB_VERIFY_TOKEN || 'jewelry_bot_verify_2026';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'ADMIN#123';
const DEFAULTS = {
  insideDhaka: Number(process.env.DEFAULT_DELIVERY_INSIDE_DHAKA) || 80,
  outsideDhaka: Number(process.env.DEFAULT_DELIVERY_OUTSIDE_DHAKA) || 150
};

function getEnvAdmins() {
  return (process.env.ADMIN_PSIDS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isAdminUser(store, psid) {
  return store.admins.includes(psid) || getEnvAdmins().includes(psid);
}

function getAllAdmins(store) {
  return Array.from(new Set([...store.admins, ...getEnvAdmins()]));
}

// হেলথ চেক
app.get('/', (req, res) => {
  const store = loadStore();
  res.json({
    status: 'running',
    bot: 'Handmade Jewelry Bangla AI Bot',
    productsCount: store.products.length,
    ordersCount: store.orders.length,
    adminsCount: getAllAdmins(store).length
  });
});

// Facebook Webhook Verification
app.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === FB_VERIFY_TOKEN) {
    console.log('✅ Facebook Webhook Verified!');
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// Facebook Webhook Message Receiver
app.post('/webhook', (req, res) => {
  const body = req.body;
  if (body.object !== 'page') {
    return res.sendStatus(404);
  }

  // দ্রুত 200 OK ফেরত দিতে হবে যাতে ফেসবুক আবার রিট্রাই না করে
  res.status(200).send('EVENT_RECEIVED');

  for (const entry of body.entry || []) {
    for (const event of entry.messaging || []) {
      handleMessagingEvent(event).catch((err) => {
        console.error('Event handling error:', err);
      });
    }
  }
});

async function handleMessagingEvent(event) {
  const senderId = event.sender?.id;
  if (!senderId || !event.message || event.message.is_echo) return;

  const store = loadStore();
  const text = (event.message.text || '').trim();
  const attachments = event.message.attachments || [];
  const imageAttachment = attachments.find((a) => a.type === 'image' && a.payload?.url);

  // ১. অ্যাডমিন লগইন চেক (সিক্রেট কোড দিয়ে)
  if (text && text.toUpperCase().startsWith(ADMIN_SECRET.toUpperCase())) {
    if (!store.admins.includes(senderId)) {
      store.admins.push(senderId);
    }
    store.customerTestMode[senderId] = false;
    saveStore(store);

    const restText = text.slice(ADMIN_SECRET.length).trim();
    if (!restText) {
      await sendTextMessage(
        senderId,
        '✅ অ্যাডমিন মোড চালু হয়েছে!\n\n' +
          'আপনি যা করতে পারবেন:\n' +
          '• ছবি পাঠিয়ে লিখুন: নতুন প্রোডাক্ট: রুপার ঝুমকা, দাম: ১৫০০, সাইজ: Free Size, স্টক: ৫\n' +
          '• স্টক শেষ করতে: আউট অফ স্টক: রুপার ঝুমকা\n' +
          '• সব প্রোডাক্ট দেখতে: প্রোডাক্ট লিস্ট\n' +
          '• অর্ডার দেখতে: অর্ডার লিস্ট\n' +
          '• কাস্টমারের মতো টেস্ট করতে: /customer\n' +
          '• আবার অ্যাডমিন মোডে ফিরতে: /admin'
      );
      return;
    }
    await handleAdmin(store, senderId, restText, imageAttachment?.payload?.url || null);
    return;
  }

  // ২. অ্যাডমিনের মোড টগল কমান্ড
  if (isAdminUser(store, senderId)) {
    if (text.toLowerCase() === '/customer') {
      store.customerTestMode[senderId] = true;
      store.conversations[senderId] = [];
      saveStore(store);
      await sendTextMessage(
        senderId,
        '🛍️ কাস্টমার টেস্ট মোড চালু হয়েছে। এখন কাস্টমারের মতো মেসেজ দিয়ে বট টেস্ট করতে পারেন!\nঅ্যাডমিন মোডে ফিরতে লিখুন: /admin'
      );
      return;
    }
    if (text.toLowerCase() === '/admin') {
      store.customerTestMode[senderId] = false;
      saveStore(store);
      await sendTextMessage(senderId, '👑 অ্যাডমিন মোডে ফিরে এসেছেন।');
      return;
    }
    if (text.toLowerCase() === '/help') {
      await sendTextMessage(
        senderId,
        '👑 অ্যাডমিন কমান্ড:\n' +
          '• নতুন প্রোডাক্ট: [নাম], দাম: [টাকা], সাইজ: [S, M, L], স্টক: [সংখ্যা]\n' +
          '• আউট অফ স্টক: [পণ্যের নাম]\n' +
          '• প্রোডাক্ট লিস্ট / অর্ডার লিস্ট\n' +
          '• ডিলিট: [পণ্যের নাম বা ID]\n' +
          '• /customer (কাস্টমার টেস্ট মোড)\n' +
          '• /admin (অ্যাডমিন মোড)'
      );
      return;
    }

    if (!store.customerTestMode[senderId]) {
      await handleAdmin(store, senderId, text, imageAttachment?.payload?.url || null);
      return;
    }
  }

  // ৩. সাধারণ কাস্টমার মোড
  await handleCustomer(store, senderId, text || (imageAttachment ? 'আমি এই ছবিটি পাঠিয়েছি।' : ''));
}

async function handleAdmin(store, adminId, text, imageUrl) {
  if (imageUrl) {
    store.adminPendingImages[adminId] = imageUrl;
    saveStore(store);
  }

  const pendingImageUrl = store.adminPendingImages[adminId] || null;

  if (!text && imageUrl) {
    await sendTextMessage(
      adminId,
      '📸 ছবিটি সেভ করে রেখেছি!\nএখন এই প্রোডাক্টের বিবরণ লিখে পাঠান।\nযেমন:\nনতুন প্রোডাক্ট: রুপার আংটি, দাম: ১২০০, সাইজ: S, M, L, স্টক: ১০'
    );
    return;
  }

  try {
    // নির্দিষ্ট কমান্ড — AI ছাড়াই সাথে সাথে কাজ করবে
    const lowerText = (text || '').trim().toLowerCase();
    const looksLikeProductList = /(^|\s)(প্রোডাক্ট লিস্ট|product\s*list|পণ্য লিস্ট|সব প্রোডাক্ট)/.test(text || '') || lowerText === 'প্রোডাক্ট লিস্ট' || lowerText.includes('product list');
    if (looksLikeProductList) {
      return await sendProductListMessage(store, adminId);
    }
    if (/(^|\s)(অর্ডার লিস্ট|order\s*list)/.test(text || '') || lowerText.includes('order list')) {
      return await sendOrderListMessage(store, adminId);
    }

    const result = await processAdminMessage({
      message: text,
      pendingImageUrl,
      products: store.products,
      orders: store.orders,
      defaults: DEFAULTS
    });

    // ডিটারমিনিস্টিক লিস্ট কম্যান্ড — AI-র উপর নির্ভর করবে না, সবসময় কাজ করবে
    if (result.intent === 'list_products') {
      return await sendProductListMessage(store, adminId);
    }

    if (result.intent === 'list_orders') {
      return await sendOrderListMessage(store, adminId);
    }

    if (result.intent === 'add_product' && result.product?.name) {
      const p = result.product;
      const newProduct = {
        id: generateId('P', store.products),
        name: p.name,
        description: p.description || '',
        price: Number(p.price) || 0,
        sizes: Array.isArray(p.sizes) && p.sizes.length ? p.sizes : ['Free Size'],
        stock: Number.isFinite(Number(p.stock)) ? Number(p.stock) : 10,
        imageUrl: pendingImageUrl || '',
        deliveryInsideDhaka: Number(p.deliveryInsideDhaka) || DEFAULTS.insideDhaka,
        deliveryOutsideDhaka: Number(p.deliveryOutsideDhaka) || DEFAULTS.outsideDhaka,
        active: p.active !== false,
        createdAt: new Date().toISOString()
      };
      store.products.push(newProduct);
      delete store.adminPendingImages[adminId];
      saveStore(store);

      const imgNote = newProduct.imageUrl ? ' (ছবিসহ)' : ' (ছবি ছাড়া)';
      await sendTextMessage(
        adminId,
        `${result.reply}\n\n🆔 ID: ${newProduct.id}${imgNote}\n💰 দাম: ${newProduct.price} টাকা\n📏 সাইজ: ${newProduct.sizes.join(', ')}\n📦 স্টক: ${newProduct.stock}`
      );
      return;
    }

    if (result.intent === 'update_product' && result.product) {
      const target = store.products.find(
        (item) =>
          (result.product.id && item.id === result.product.id) ||
          (result.product.name && item.name.toLowerCase().includes(result.product.name.toLowerCase()))
      );
      if (target) {
        if (result.product.price != null) target.price = Number(result.product.price);
        if (Array.isArray(result.product.sizes) && result.product.sizes.length) {
          target.sizes = result.product.sizes;
        }
        if (result.product.stock != null) target.stock = Number(result.product.stock);
        if (result.product.description) target.description = result.product.description;
        if (typeof result.product.active === 'boolean') target.active = result.product.active;
        if (pendingImageUrl) {
          target.imageUrl = pendingImageUrl;
          delete store.adminPendingImages[adminId];
        }
        saveStore(store);
      }
      await sendTextMessage(adminId, result.reply);
      return;
    }

    if (result.intent === 'delete_product' && result.product) {
      const idx = store.products.findIndex(
        (item) =>
          (result.product.id && item.id === result.product.id) ||
          (result.product.name && item.name.toLowerCase().includes(result.product.name.toLowerCase()))
      );
      if (idx !== -1) {
        store.products.splice(idx, 1);
        saveStore(store);
      }
      await sendTextMessage(adminId, result.reply);
      return;
    }

    await sendTextMessage(adminId, result.reply);
  } catch (err) {
    console.error('Admin Gemini error:', err.message);
    await sendTextMessage(adminId, '⚠️ একটি সমস্যা হয়েছে: ' + err.message);
  }
}

async function handleCustomer(store, customerId, text) {
  if (!text) return;

  try {
    const history = getConversation(store, customerId);
    const result = await processCustomerMessage({
      message: text,
      history,
      products: store.products,
      defaults: DEFAULTS
    });

    appendConversation(store, customerId, 'user', text);
    appendConversation(store, customerId, 'model', result.reply || '');

    // কাস্টমার প্রোডাক্ট দেখতে চাইলে এবং AI কোনো id না দিলে, সক্রিয় সব প্রোডাক্ট দেখানো হবে
    const wantsToBrowse = /(দেখ|লিস্ট|কী আছে|কি আছে|দাম|আছে|গয়না|jewel|ring|necklace)/i.test(text);
    if (wantsToBrowse && !(Array.isArray(result.showProductIds) && result.showProductIds.length > 0)) {
      const activeProds = store.products.filter((p) => p.active !== false && p.stock > 0);
      result.showProductIds = activeProds.map((p) => p.id).slice(0, 4);
      if (activeProds.length > 0 && !(result.reply || '').match(/টাকা/)) {
        const list = activeProds.map((p, i) => `${i + 1}. ${p.name} - ${p.price} টাকা | সাইজ: ${p.sizes.join(', ')}`);
        result.reply = `${result.reply || ''}\n\n🛍️ আমাদের পণ্য:\n${list.join('\n')}`.trim();
      }
    }

    // কাস্টমারকে প্রোডাক্টের ছবি পাঠানো (যদি থাকে)
    if (Array.isArray(result.showProductIds) && result.showProductIds.length > 0) {
      for (const pid of result.showProductIds.slice(0, 4)) {
        const prod = store.products.find((p) => p.id === pid);
        if (prod?.imageUrl) {
          await sendImageMessage(customerId, prod.imageUrl);
        }
      }
    }

    // অর্ডার কনফার্ম হলে ডাটাবেসে সেভ এবং অ্যাডমিনকে নোটিফিকেশন
    if (result.order && result.order.customerName && result.order.phone && result.order.address) {
      const o = result.order;
      const newOrder = {
        id: generateId('ORD', store.orders),
        customerId,
        productId: o.productId || '',
        productName: o.productName || '',
        size: o.size || 'Free Size',
        quantity: Number(o.quantity) || 1,
        price: Number(o.price) || 0,
        deliveryCharge: Number(o.deliveryCharge) || DEFAULTS.insideDhaka,
        total: Number(o.total) || Number(o.price || 0) + Number(o.deliveryCharge || 0),
        customerName: o.customerName,
        phone: o.phone,
        address: o.address,
        location: o.location || '',
        status: 'pending',
        createdAt: new Date().toISOString()
      };
      store.orders.push(newOrder);

      // স্টক কমানো
      const prod = store.products.find((p) => p.id === newOrder.productId);
      if (prod && prod.stock > 0) {
        prod.stock = Math.max(0, prod.stock - newOrder.quantity);
        if (prod.stock === 0) prod.active = false;
      }

      saveStore(store);

      await sendTextMessage(customerId, `${result.reply}\n\n🆔 অর্ডার আইডি: ${newOrder.id}`);

      // সব অ্যাডমিনকে নোটিফিকেশন পাঠানো
      const adminAlert =
        `🚨 নতুন অর্ডার এসেছে! (${newOrder.id})\n\n` +
        `🛍️ প্রোডাক্ট: ${newOrder.productName}\n` +
        `📏 সাইজ: ${newOrder.size} (পরিমাণ: ${newOrder.quantity})\n` +
        `👤 কাস্টমার: ${newOrder.customerName}\n` +
        `📞 মোবাইল: ${newOrder.phone}\n` +
        `📍 ঠিকানা: ${newOrder.address} (${newOrder.location})\n` +
        `💰 মোট বিল: ${newOrder.total} টাকা (ডেলিভারি: ${newOrder.deliveryCharge} টাকা)`;

      for (const adminId of getAllAdmins(store)) {
        await sendTextMessage(adminId, adminAlert);
      }
      return;
    }

    saveStore(store);
    await sendTextMessage(customerId, result.reply);
  } catch (err) {
    console.error('Customer Gemini error:', err.message);
    await sendTextMessage(
      customerId,
      'দুঃখিত, এই মুহূর্তে একটু টেকনিক্যাল সমস্যা হচ্ছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
    );
  }
}

async function sendProductListMessage(store, adminId) {
  const list = store.products.map(
    (p, i) =>
      `${i + 1}. [${p.id}] ${p.name} - ${p.price} টাকা | সাইজ: ${p.sizes.join(', ')} | স্টক: ${p.stock}${p.active === false ? ' | ⛔ বন্ধ' : ''}`
  );
  const msg = store.products.length
    ? `📦 আপনার প্রোডাক্ট তালিকা (${store.products.length}টি):\n\n` + list.join('\n')
    : '📦 এখনো কোনো প্রোডাক্ট যোগ করা হয়নি।\nছবি পাঠিয়ে লিখুন: নতুন প্রোডাক্ট: [নাম], দাম: [টাকা], সাইজ: [S, M, L], স্টক: [সংখ্যা]';
  await sendTextMessage(adminId, msg);
}

async function sendOrderListMessage(store, adminId) {
  const list = store.orders.slice(-10).map(
    (o) =>
      `${o.id} | ${o.productName} (${o.size} x${o.quantity}) | ${o.customerName}, ${o.phone} | মোট: ${o.total} টাকা | ${o.status}`
  );
  const msg = store.orders.length
    ? `🛒 সাম্প্রতিক অর্ডার (${Math.min(store.orders.length, 10)}টি):\n\n` + list.join('\n')
    : '🛒 এখনো কোনো অর্ডার আসেনি।';
  await sendTextMessage(adminId, msg);
}

app.listen(PORT, () => {
  console.log(`🚀 Jewelry Messenger Bot চালু হয়েছে: http://localhost:${PORT}`);
  console.log(`🔐 Admin Secret Code: ${ADMIN_SECRET}`);
});
