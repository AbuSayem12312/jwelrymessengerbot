const axios = require('axios');

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';

function extractJson(text) {
  if (!text) return null;
  // Remove markdown code fences if present
  const cleaned = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

async function callGemini({ systemPrompt, userPrompt, history = [] }) {
  if (!GEMINI_API_KEY || GEMINI_API_KEY === 'your_gemini_api_key_here') {
    throw new Error('GEMINI_API_KEY সেট করা হয়নি! .env ফাইল চেক করুন।');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

  const contents = [];
  for (const msg of history.slice(-8)) {
    contents.push({
      role: msg.role === 'model' ? 'model' : 'user',
      parts: [{ text: msg.text }]
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: userPrompt }]
  });

  const payload = {
    systemInstruction: {
      parts: [{ text: systemPrompt }]
    },
    contents,
    generationConfig: {
      temperature: 0.4,
      responseMimeType: 'application/json'
    }
  };

  const response = await axios.post(url, payload, { timeout: 25000 });
  const text = response.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return extractJson(text);
}

/**
 * অ্যাডমিনের মেসেজ বিশ্লেষণ করে প্রোডাক্ট অ্যাড/আপডেট/ডিলিট/লিস্ট/অর্ডার হ্যান্ডেল করে
 */
async function processAdminMessage({ message, pendingImageUrl, products, orders, defaults }) {
  const systemPrompt = `
তুমি একটি হ্যান্ডমেড জুয়েলারি শপের বাংলা AI অ্যাডমিন অ্যাসিস্ট্যান্ট।
অ্যাডমিন তোমাকে সাধারণ বাংলা বা বাংলিশে প্রোডাক্ট যোগ, আপডেট, স্টক শেষ করা, ডিলিট করা বা অর্ডার দেখার কথা বলবে।

বর্তমান প্রোডাক্ট তালিকা:
${JSON.stringify(products, null, 2)}

সাম্প্রতিক অর্ডার তালিকা (সর্বশেষ ১০টি):
${JSON.stringify(orders.slice(-10), null, 2)}

পেন্ডিং ছবি আছে কি না: ${pendingImageUrl ? 'হ্যাঁ (' + pendingImageUrl + ')' : 'না'}
ডিফল্ট ডেলিভারি চার্জ: ঢাকার ভিতরে ${defaults.insideDhaka} টাকা, ঢাকার বাইরে ${defaults.outsideDhaka} টাকা।

অবশ্যই নিচের যেকোনো একটি JSON ফরম্যাটে উত্তর দাও:
{
  "intent": "add_product" | "update_product" | "delete_product" | "list_products" | "list_orders" | "general",
  "reply": "অ্যাডমিনকে দেওয়ার জন্য সংক্ষিপ্ত ও সুন্দর বাংলা উত্তর",
  "product": {
    "id": "আপডেট বা ডিলিট হলে পণ্যের id",
    "name": "পণ্যের নাম",
    "description": "সংক্ষিপ্ত বিবরণ",
    "price": 1500,
    "sizes": ["S", "M", "L"],
    "stock": 10,
    "deliveryInsideDhaka": 80,
    "deliveryOutsideDhaka": 150,
    "active": true
  }
}

নিয়মাবলী:
1. "add_product" হলে পণ্যের নাম ও দাম থাকলে যুক্ত করো। সাইজ না বললে ["Free Size"] দাও। স্টক না বললে 10 দাও।
2. ডেলিভারি চার্জ না বললে ডিফল্ট (${defaults.insideDhaka} / ${defaults.outsideDhaka}) ব্যবহার করো।
3. "আউট অফ স্টক" বা "স্টক শেষ" বললে intent: "update_product", stock: 0 এবং active: false সেট করো।
4. সব reply অবশ্যই সুন্দর ও সহজ বাংলায় হবে।
`;

  const result = await callGemini({
    systemPrompt,
    userPrompt: message
  });

  return (
    result || {
      intent: 'general',
      reply: 'দুঃখিত অ্যাডমিন, মেসেজটি বুঝতে পারিনি। অনুগ্রহ করে আবার লিখুন। যেমন: নতুন প্রোডাক্ট: রুপার আংটি, দাম: ১২০০, সাইজ: S, M, L, স্টক: ৫'
    }
  );
}

/**
 * কাস্টমারের মেসেজ বিশ্লেষণ করে বাংলায় উত্তর, ছবি প্রদর্শন এবং অর্ডার বুকিং করে
 */
async function processCustomerMessage({ message, history, products, defaults }) {
  const activeProducts = products.filter((p) => p.active !== false);

  const systemPrompt = `
তুমি একটি বাংলাদেশের হ্যান্ডমেড জুয়েলারি শপের বন্ধুত্বপূর্ণ বাংলা AI সেলস অ্যাসিস্ট্যান্ট।
কাস্টমারদের সাথে সবসময় নম্র, আন্তরিক ও সহজ বাংলায় কথা বলবে।

উপলব্ধ প্রোডাক্ট তালিকা (শুধু এগুলোই বিক্রি করবে):
${JSON.stringify(activeProducts, null, 2)}

ডিফল্ট ডেলিভারি চার্জ:
- ঢাকার ভিতরে: ${defaults.insideDhaka} টাকা
- ঢাকার বাইরে: ${defaults.outsideDhaka} টাকা

তোমার কাজের ধাপ:
1. কাস্টমার গয়না দেখতে চাইলে উপলব্ধ প্রোডাক্টের নাম, দাম ও সাইজ দেখাও এবং showProductIds-এ সংশ্লিষ্ট প্রোডাক্টের id দাও যাতে ছবি পাঠানো যায়।
2. কাস্টমার কোনো প্রোডাক্ট পছন্দ করলে তার সাইজ জানতে চাও (যদি একাধিক সাইজ থাকে)। স্টক ০ হলে দুঃখ প্রকাশ করে অন্য প্রোডাক্ট দেখাও।
3. সাইজ নির্বাচন করলে দাম, ডেলিভারি চার্জ (ঢাকার ভিতরে/বাইরে) জিজ্ঞেস করো বা হিসাব করে মোট বিল বলো।
4. অর্ডার কনফার্ম করতে কাস্টমারের: নাম, মোবাইল নাম্বার, সম্পূর্ণ ঠিকানা ও লোকেশন (ঢাকা / ঢাকার বাইরে) চাও।
5. কাস্টমার যখন প্রোডাক্ট, সাইজ, নাম, মোবাইল নাম্বার এবং ঠিকানা সব দিয়ে অর্ডার কনফার্ম করবে, তখন "order" অবজেক্ট পূরণ করে দাও! অন্যথায় "order": null রাখো।

অবশ্যই নিচের JSON ফরম্যাটে উত্তর দাও:
{
  "reply": "কাস্টমারকে দেওয়ার জন্য বাংলা উত্তর",
  "showProductIds": ["P001"],
  "order": null অথবা {
    "productId": "P001",
    "productName": "পণ্যের নাম",
    "size": "নির্বাচিত সাইজ",
    "quantity": 1,
    "price": 1500,
    "deliveryCharge": 80,
    "total": 1580,
    "customerName": "কাস্টমারের নাম",
    "phone": "01XXXXXXXXX",
    "address": "সম্পূর্ণ ঠিকানা",
    "location": "ঢাকা" বা "ঢাকার বাইরে"
  }
}

কখনোই তালিকার বাইরের কোনো প্রোডাক্ট বা বানানো দাম বলবে না।
`;

  const result = await callGemini({
    systemPrompt,
    userPrompt: message,
    history
  });

  return (
    result || {
      reply: 'আসসালামু আলাইকুম! আমাদের হ্যান্ডমেড জুয়েলারি শপে স্বাগতম। আমি আপনাকে কীভাবে সাহায্য করতে পারি? আমাদের গয়নাগুলো দেখতে চাইলে বলুন।',
      showProductIds: [],
      order: null
    }
  );
}

module.exports = {
  processAdminMessage,
  processCustomerMessage
};
