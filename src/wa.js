const axios = require('axios');
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID;
let WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;

async function sendWaMessage(recipientPhoneNumber, messageText) {
  const url = `https://graph.facebook.com/v16.0/${PHONE_NUMBER_ID}/messages`;
  const data = {
    messaging_product: "whatsapp",
    to: recipientPhoneNumber,
    text: { body: messageText }
  };

  try {
    await axios.post(url, data, {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${WHATSAPP_TOKEN}`
      }
    });
    // console.log('Mensaje enviado correctamente:', messageText);
  } catch (error) {
    console.error('Error al enviar mensaje:', error.response ? error.response.data : error.message);
  }
}

module.exports = { sendWaMessage };