// app.js (ESM)
import TelegramBot from "node-telegram-bot-api"; // Librería para el bot de Telegram
import axios from "axios"; // Cliente HTTP para hacer peticiones
import fs from "fs";
import path from "path";
import express from "express";
import bodyParser from "body-parser";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

// Importaciones locales
dotenv.config(); // Carga las variables de entorno
import { sendToCeoAgent, sendToWhisper } from "./openai.js";
import { addMessage, getStatus, erraseMemory } from "./db.js"; // Funciones de base de datos
import { l, f, flat } from "./tools/utils.js";

// __dirname shim para ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Credenciales de Telegram
const BOT_TOKEN = process.env.BOT_TOKEN_TESTS || process.env.BOT_TOKEN;
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// --------------------------
// Función principal de lógica
// --------------------------

async function processRequest(userId, userMessage) {
  try {
    // Agregar el mensaje del usuario a la base de datos
    const hMessage = { type: "human", content: userMessage };
    await addMessage(userId, hMessage);

    const assistantResponse = await sendToCeoAgent(userId, userMessage);
    if (assistantResponse === "cancelado") {
      return "cancelado";
    }

    const aiMessage = { type: "ai", content: assistantResponse };
    await addMessage(userId, aiMessage);

    // const output = await sendToverificador(assistantResponse, userId);
    return assistantResponse;
  } catch (error) {
    console.error("Error al enviar mensaje al asistente de OpenAI:", error);
    return "Error al enviar mensaje al asistente de OpenAI";
  }
}

// ----------------------------------
// Lógica de TELEGRAM
// ----------------------------------
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  // console.log(`\n(Telegram) ID del chat: ${chatId}`);

  // Verifica si es texto o un mensaje de voz
  if (msg.text || msg.voice) {
    // Si es texto
    if (msg.text) {
      const texto = msg.text;
      console.log("\n", "- - ".repeat(30));
      console.log(
        `${f.green("(Telegram)")} - ${chatId} Mensaje: ${f.green(texto)}`
      );
      if (texto === "/rm") {
        await erraseMemory(chatId);
        bot.sendMessage(chatId, "Memoria borrada");
        return;
      }

      const activity = await getStatus(chatId);
      if (!activity) {
        await addMessage(chatId, { type: "human", content: texto });
        console.log("Agente desactivado para este numero");
        return;
      }

      const openAIResponse = await processRequest(chatId, texto);

      if (openAIResponse === "cancelado") {
      } else if (openAIResponse) {
        await bot.sendMessage(chatId, openAIResponse, {
          parse_mode: "Markdown",
        });
        // for (const parte in openAIResponse) {
        // if (openAIResponse.hasOwnProperty(parte) && openAIResponse[parte] !== '') {
        //   const mensaje = openAIResponse[parte];
        //   await bot.sendMessage(chatId, mensaje, { parse_mode: 'Markdown' });
        // }
        // }
      } else {
        bot.sendMessage(chatId, "No se pudo obtener una respuesta válida.");
      }

      // Si es un mensaje de voz
    } else if (msg.voice) {
      try {
        const fileId = msg.voice.file_id;
        const fileLink = await bot.getFileLink(fileId);

        // Descarga el archivo de audio
        const audioPath = path.resolve(__dirname, "audio.ogg");
        const writer = fs.createWriteStream(audioPath);
        const response = await axios({
          url: fileLink,
          method: "GET",
          responseType: "stream",
        });
        response.data.pipe(writer);

        writer.on("finish", async () => {
          console.log("(Telegram) Audio descargado, enviando a Whisper...");
          const transcribedText = await sendToWhisper(audioPath);
          if (transcribedText) {
            const openAIResponse = await processRequest(
              chatId,
              transcribedText
            );
            if (openAIResponse) {
              for (const parte in openAIResponse) {
                if (openAIResponse.hasOwnProperty(parte)) {
                  const mensaje = openAIResponse[parte];
                  await bot.sendMessage(chatId, mensaje, {
                    parse_mode: "Markdown",
                  });
                }
              }
            } else {
              bot.sendMessage(
                chatId,
                "No se pudo obtener una respuesta válida."
              );
            }
          } else {
            bot.sendMessage(chatId, "No se pudo transcribir el audio.");
          }
          fs.unlinkSync(audioPath); // Elimina el archivo temporal
        });
      } catch (error) {
        console.error("Error al manejar el mensaje de voz:", error);
        bot.sendMessage(chatId, "Ocurrió un error al procesar el audio.");
      }
    }
  } else {
    bot.sendMessage(
      chatId,
      "Formato no soportado. Envía texto o un mensaje de voz."
    );
  }
});

const app = express();
app.use(bodyParser.urlencoded({ extended: false }));

// Inicia el servidor en el puerto que desees, p. ej. 3000
const PORT = process.env.PORT || 3030;
app.listen(PORT, () => {
  // eliminar las ultimas 4 lineas de la consola
  process.stdout.write("\x1bc");
  console.log("Bot de Telegram iniciado. Escuchando mensajes...");
});

// --------------------------
export { bot };
