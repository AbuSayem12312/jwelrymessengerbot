const axios = require('axios');

const FB_API_VERSION = 'v21.0';

function getSendUrl() {
  const token = process.env.FB_PAGE_ACCESS_TOKEN;
  return `https://graph.facebook.com/${FB_API_VERSION}/me/messages?access_token=${encodeURIComponent(token)}`;
}

async function sendTextMessage(recipientId, text) {
  const token = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!token || token === 'your_facebook_page_access_token_here') {
    console.log(`[SIMULATED MSG -> ${recipientId}]: ${text}`);
    return;
  }

  // Messenger text limit is 2000 chars
  const chunks = [];
  const str = String(text || '');
  for (let i = 0; i < str.length; i += 1900) {
    chunks.push(str.slice(i, i + 1900));
  }

  for (const chunk of chunks) {
    try {
      await axios.post(getSendUrl(), {
        recipient: { id: recipientId },
        messaging_type: 'RESPONSE',
        message: { text: chunk }
      });
    } catch (err) {
      console.error('Messenger sendText error:', err.response?.data || err.message);
    }
  }
}

async function sendImageMessage(recipientId, imageUrl) {
  if (!imageUrl) return;
  const token = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!token || token === 'your_facebook_page_access_token_here') {
    console.log(`[SIMULATED IMG -> ${recipientId}]: ${imageUrl}`);
    return;
  }

  try {
    await axios.post(getSendUrl(), {
      recipient: { id: recipientId },
      messaging_type: 'RESPONSE',
      message: {
        attachment: {
          type: 'image',
          payload: {
            url: imageUrl,
            is_reusable: true
          }
        }
      }
    });
  } catch (err) {
    console.error('Messenger sendImage error:', err.response?.data || err.message);
  }
}

module.exports = {
  sendTextMessage,
  sendImageMessage
};
