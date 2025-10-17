// Importar dependencias
const { OpenAI } = require("openai");
const axios = require("axios");
const { DateTime } = require("luxon");
const FormData = require("form-data");
const fs = require("fs");
const { createReadStream } = fs;
const path = require("path");
require("dotenv").config();
const { json } = require("express");

// Importaciones de funciones locales
const { getThread, registerThread, addMessage } = require("./db");
const {
  saveClientData,
  sqlSearch,
  CAISearch,
  saveName,
  qualified,
  triggerHuman,
} = require("./db.js");
const { l, f, flat } = require("./tools/utils");
const { getSize } = require("./tools/perplexityAPI.js");
// const { sendWaMessage } = require('./wa');
// Importar un json en tools/servicesAPI
const servicios = require("./tools/servicesAPI.json");

// Importar texto de instrucciones
const pathPrompt = path.join(__dirname, "prompts", "/formatPrompt.txt");
const prompt = fs.readFileSync(pathPrompt, "utf8");

// Importar variables de entorno
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OpenAI_ASST_ID = process.env.OPENAI_ASST_ID;

// Configuración de modelos GPT
const models = {
  audio: "whisper-1",
  verificador: "gpt-4o-mini",
  autoparser: "gpt-4o-mini",
};

// Configurar conexión con OpenAI
const openai = new OpenAI({
  apiKey: OPENAI_API_KEY,
});
const client = openai;
const cancelTokens = {}; // Agregar variable global para gestionar los tokens de cancelación
const pendingThreadCreation = {}; // Variable global para gestionar la creación atómica de threads por usuario

// --------------------------
// Funciones de utilidad
// --------------------------

const isDebuggingActive = true;
function callback(text, mod = isDebuggingActive) {
  mod ? console.log(text) : null;
}

const getServices = async () => {
  try {
    // Retornar el JSON de servicios con el formato esperado
    return {
      success: true,
      services: servicios, // El JSON importado
    };
  } catch (error) {
    console.error("Error al obtener los servicios:", error);
    return {
      success: false,
      message: "No se pudieron obtener los servicios",
    };
  }
};

// --------------------------
//   FUNCIONES INTELIGENTES
// --------------------------

// Función para manejar las acciones requeridas
async function handleRequiresAction(run, threadId, userId) {
  // Verificar si este run ha sido cancelado
  if (cancelTokens[userId]?.canceled) {
    console.log(`Ignorando function_call para run cancelado ${run.id}`);
    return;
  }

  // Verificar si está en la lista de llamadas canceladas
  if (
    global.canceledFunctionCalls &&
    global.canceledFunctionCalls.some((call) => call.runId === run.id)
  ) {
    console.log(`Saltando función cancelada para run ${run.id}`);
    return;
  }
  // Verificar si el run tiene una acción requerida
  const toolCalls = run.required_action.submit_tool_outputs.tool_calls;
  const toolOutputs = [];

  for (const toolCall of toolCalls) {
    try {
      const {
        id,
        function: { name, arguments: args },
      } = toolCall;
      // console.log('Argumentos raw:', args);
      const functionArgs = typeof args === "object" ? args : JSON.parse(args);

      // Ejecutar la función correspondiente
      let result;
      const { cname, brand, model, year, wheelsize } = functionArgs;

      // Ejecutar la función correspondiente
      l.blue("Tool Callback: ", name);
      switch (name) {
        case "search_size":
          // const { brand, model, year } = functionArgs;
          result = await getSize(brand, model, year);
          break;
        case "save_data":
          result = await saveClientData(
            userId,
            cname,
            brand,
            model,
            year,
            wheelsize
          );
          break;
        case "inventory":
          result = await sqlSearch(wheelsize);
          break;
        case "cai_inventory":
          result = await CAISearch(wheelsize);
          break;
        case "save_name":
          result = await saveName(userId, cname);
          break;
        case "services":
          result = await getServices();
          break;
        case "qualified":
          result = await qualified(userId);
          break;
        case "trigger_human_agent":
          result = await triggerHuman(userId);
          break;

        default:
          console.warn(`Función no reconocida: ${name} \n`);
      }
      console.log(`Tool Callback ${name}: ${result.success}`);

      // Importante: Guardar el resultado
      toolOutputs.push({
        tool_call_id: id,
        output: JSON.stringify(result ? result : { success: false }),
      });
    } catch (error) {
      console.error("Error procesando toolCall:", {
        error: error.message,
        toolCall,
      });
      // Continuar con el siguiente toolCall
      continue;
    }
  }

  // Enviar los resultados al asistente
  await openai.beta.threads.runs.submitToolOutputs(threadId, run.id, {
    tool_outputs: toolOutputs,
  });
}

// Función principal mejorada
async function sendToCeoAgent(userId, userMessage) {
  try {
    if (!userId || !userMessage) {
      console.error("Error:", "user_id y message son requeridos");
      return "user_id y message son requeridos.";
    }
    // Incrustar timestamp
    const now = DateTime.now();
    const dayOfWeek = now.toFormat("cccc"); // Nombre completo del día de la semana
    const formattedDate = now.toFormat("yyyy-MM-dd' 'HH:mm"); // Formato de fecha y hora

    const timestamp = ` (timestamp: ${dayOfWeek} ${formattedDate})`;
    userMessage += timestamp;

    // Sistema de cancelación mejorado
    // Mantener un registro de runs activos por usuario
    if (!global.activeRuns) global.activeRuns = {};

    // Cancelar cualquier run activo para este usuario
    // Al cancelar un run activo
    if (global.activeRuns[userId]) {
      try {
        // Verificar si el run tiene function_calling pendientes
        const runStatus = await openai.beta.threads.runs.retrieve(
          global.activeRuns[userId].threadId,
          global.activeRuns[userId].runId
        );

        if (runStatus.status === "requires_action") {
          // Si hay function_calling pendientes, marcarlas como canceladas
          console.log(
            `Run ${runStatus.id} cancelado con function_calling pendientes. Descartando resultados.`
          );

          // Opcionalmente, podemos mantener un registro de estas llamadas canceladas
          if (!global.canceledFunctionCalls) global.canceledFunctionCalls = [];
          global.canceledFunctionCalls.push({
            runId: runStatus.id,
            threadId: global.activeRuns[userId].threadId,
            userId: userId,
            timestamp: Date.now(),
          });
        }

        // Proceder con la cancelación del run
        await openai.beta.threads.runs.cancel(
          global.activeRuns[userId].threadId,
          global.activeRuns[userId].runId
        );
        console.log(
          `Run ${global.activeRuns[userId].runId} cancelado exitosamente`
        );
      } catch (error) {
        console.log(
          `Error al cancelar run o verificar function_calling: ${error.message}`
        );
      }
    }

    // Crear nuevo token de cancelación
    const cancellationToken = { canceled: false };
    cancelTokens[userId] = cancellationToken;

    // Obtener o crear thread
    let threadId = await getThread(userId);
    if (threadId === null) {
      if (pendingThreadCreation[userId]) {
        threadId = await pendingThreadCreation[userId];
      } else {
        pendingThreadCreation[userId] = (async () => {
          const thread = await openai.beta.threads.create();
          const id = thread.id;
          await registerThread(userId, id);
          return id;
        })();
        threadId = await pendingThreadCreation[userId];
        delete pendingThreadCreation[userId];
      }
    }
    console.log("Thread ID:", threadId, "\n");

    // Debounce mejorado: esperar más tiempo para acumular mensajes
    // Implementar un sistema de debounce más inteligente
    const debounceKey = `debounce_${userId}`;
    if (global[debounceKey]) {
      clearTimeout(global[debounceKey]);
    }

    // Promesa para el debounce
    await new Promise((resolve) => {
      global[debounceKey] = setTimeout(resolve, 2000); // Aumentado a 2 segundos
    });

    // Limpiar el timeout
    clearTimeout(global[debounceKey]);
    delete global[debounceKey];

    // Añadir mensaje al thread con manejo de errores mejorado
    try {
      await openai.beta.threads.messages.create(threadId, {
        role: "user",
        content: userMessage,
      });
    } catch (error) {
      if (
        error.message.includes("Can't add messages") ||
        error.message.includes("active run")
      ) {
        console.log(
          "Thread con run activo detectado. Esperando a que termine..."
        );

        // Esperar a que el run activo termine antes de continuar
        try {
          // Intentar obtener runs activos para este thread
          const activeRuns = await openai.beta.threads.runs.list(threadId, {
            status: "in_progress",
          });

          if (activeRuns.data.length > 0) {
            const activeRunId = activeRuns.data[0].id;
            console.log(`Esperando a que termine el run ${activeRunId}...`);

            // Intentar cancelar el run activo
            try {
              await openai.beta.threads.runs.cancel(threadId, activeRunId);
              console.log(`Run ${activeRunId} cancelado exitosamente`);
            } catch (cancelError) {
              console.log(`No se pudo cancelar run: ${cancelError.message}`);
            }

            // Esperar un poco más antes de reintentar
            await new Promise((resolve) => setTimeout(resolve, 2000));

            // Reintentar añadir el mensaje
            await openai.beta.threads.messages.create(threadId, {
              role: "user",
              content: userMessage,
            });
          }
        } catch (listError) {
          console.error("Error al listar runs activos:", listError);
          return "Error al procesar el mensaje. Intente nuevamente.";
        }
      } else {
        throw error;
      }
    }

    // Crear y ejecutar el run con manejo mejorado
    let run;
    let runCreationAttempts = 0;
    const maxRunCreationAttempts = 3;

    while (runCreationAttempts < maxRunCreationAttempts) {
      try {
        run = await openai.beta.threads.runs.create(threadId, {
          assistant_id: OpenAI_ASST_ID,
        });

        // Guardar referencia al run activo
        global.activeRuns[userId] = {
          threadId: threadId,
          runId: run.id,
          timestamp: Date.now(),
        };

        break; // Salir del bucle si se crea con éxito
      } catch (error) {
        runCreationAttempts++;

        if (error.message.includes("already has an active run")) {
          console.log(
            `Intento ${runCreationAttempts}: Thread tiene un run activo. Esperando...`
          );

          try {
            // Intentar encontrar y cancelar el run activo
            const activeRuns = await openai.beta.threads.runs.list(threadId);
            const inProgressRuns = activeRuns.data.filter(
              (r) => r.status === "in_progress" || r.status === "queued"
            );

            if (inProgressRuns.length > 0) {
              console.log(`Cancelando run activo: ${inProgressRuns[0].id}`);
              await openai.beta.threads.runs.cancel(
                threadId,
                inProgressRuns[0].id
              );
            }
          } catch (cancelError) {
            console.log(`Error al cancelar run activo: ${cancelError.message}`);
          }

          // Esperar antes de reintentar
          await new Promise((resolve) => setTimeout(resolve, 2000));
        } else if (runCreationAttempts >= maxRunCreationAttempts) {
          throw error; // Lanzar el error después de máximos intentos
        } else {
          console.log(
            `Error al crear run (intento ${runCreationAttempts}): ${error.message}`
          );
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }

    if (!run) {
      throw new Error("No se pudo crear un run después de múltiples intentos");
    }

    // Monitorear el run con mejor manejo de cancelación
    let runStatus;
    let pollInterval = 500; // Intervalo inicial
    const maxPollInterval = 3000; // Máximo intervalo

    do {
      // Verificar si se ha solicitado cancelación
      if (cancellationToken.canceled) {
        console.log("Run cancelado por un nuevo mensaje.");
        try {
          await openai.beta.threads.runs.cancel(threadId, run.id);
        } catch (cancelError) {
          console.log(`Error al cancelar run: ${cancelError.message}`);
        }
        return "cancelado";
      }

      try {
        runStatus = await openai.beta.threads.runs.retrieve(threadId, run.id);

        // Backoff exponencial para el polling
        if (runStatus.status === "in_progress") {
          pollInterval = Math.min(pollInterval * 1.5, maxPollInterval);
        } else {
          pollInterval = 500; // Resetear para estados que requieren atención rápida
        }

        await new Promise((resolve) => setTimeout(resolve, pollInterval));

        if (runStatus.status === "requires_action") {
          await handleRequiresAction(runStatus, threadId, userId);
        }
      } catch (error) {
        console.error("Error al verificar estado del run:", error);
        // Si hay error al verificar el estado, esperar un poco más antes de reintentar
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    } while (
      runStatus &&
      runStatus.status !== "completed" &&
      runStatus.status !== "failed" &&
      runStatus.status !== "cancelled"
    );

    // Limpiar la referencia al run activo
    if (
      global.activeRuns[userId] &&
      global.activeRuns[userId].runId === run.id
    ) {
      delete global.activeRuns[userId];
    }

    // Si el run falló o fue cancelado
    if (
      !runStatus ||
      runStatus.status === "failed" ||
      runStatus.status === "cancelled"
    ) {
      console.log(
        `Run terminó con estado: ${
          runStatus ? runStatus.status : "desconocido"
        }`
      );
      return "Lo siento, hubo un problema al procesar tu mensaje. ¿Puedes intentarlo nuevamente?";
    }

    // Obtener la respuesta del assistant
    const messages = await openai.beta.threads.messages.list(threadId);
    const responseContent =
      messages.data[0]?.content[0]?.text.value ||
      "No hay respuesta disponible.";

    const flatMsg = flat(responseContent);
    l.blue(`\nRespuesta inicial del modelo:`, flatMsg);

    return responseContent;
  } catch (error) {
    console.error("Error en sendToCeoAgent:", error);
    return "Ocurrió un error al procesar tu mensaje. Por favor intenta nuevamente.";
  }
}

// Función de utilidad para limpiar runs viejos periódicamente
function setupRunCleanupInterval() {
  // Ejecutar cada 5 minutos
  setInterval(() => {
    if (!global.activeRuns) return;

    const now = Date.now();
    const maxRunAge = 10 * 60 * 1000; // 10 minutos

    Object.keys(global.activeRuns).forEach((userId) => {
      const runInfo = global.activeRuns[userId];
      if (now - runInfo.timestamp > maxRunAge) {
        // Run muy viejo, intentar cancelarlo y limpiarlo
        try {
          openai.beta.threads.runs
            .cancel(runInfo.threadId, runInfo.runId)
            .catch((err) =>
              console.log(`Error al cancelar run viejo: ${err.message}`)
            );
        } finally {
          delete global.activeRuns[userId];
          console.log(`Limpiado run viejo para usuario ${userId}`);
        }
      }
    });
  }, 5 * 60 * 1000); // 5 minutos
}

// Llamar a esta función durante la inicialización de la aplicación
// setupRunCleanupInterval();

// ----------------------------------------------------
//                FUNCIONES OPERATIVAS
// ----------------------------------------------------

// Función para enviar audio a Whisper de OpenAI
async function sendToWhisper(audioFilePath) {
  const formData = new FormData();
  formData.append("file", createReadStream(audioFilePath));
  formData.append("model", models.audio);

  try {
    const response = await axios.post(
      "https://api.openai.com/v1/audio/transcriptions",
      formData,
      {
        headers: {
          ...formData.getHeaders(),
          Authorization: `Bearer ${OPENAI_API_KEY}`,
        },
      }
    );
    return response.data.text;
  } catch (error) {
    console.error("Error al transcribir el audio:", error);
    return null;
  }
}

// Dar formato a las verificaciones
// async function formatear(assistantResponse, systemInstructions = `${prompt}` ) { // MFM Optimizar la division del mensaje con un diccionario de partes 1,2,3
//     try {
//         const response = await openai.chat.completions.create({
//             model: models.verificador, // Modelo usado
//             temperature : 0.1,
//             messages: [
//                 { role: "system", content: systemInstructions },
//                 { role: "user", content: assistantResponse }
//             ],
//             response_format: {
//                 type: "json_schema",
//                 json_schema: {
//                     name: "schema_with_optional_parts",
//                     strict: false,
//                     schema: {
//                       type: "object",
//                       properties: {
//                         part1: {
//                           type: "string",
//                           description: "This is a mandatory part of the schema."
//                         },
//                         part2: {
//                           type: "string",
//                           description: "This is an optional part of the schema."
//                         },
//                         part3: {
//                           type: "string",
//                           description: "This is also an optional part of the schema."
//                         }
//                       },
//                       required: [
//                         "part1"
//                       ],
//                       additionalProperties: false
//                     }
//                   }
//             },
//         });
//         return JSON.parse(response.choices[0].message.content);

//     } catch (error) {
//         console.error("Error al parsear la respuesta del modelo:", error);
//         throw new Error("No se pudo parsear la respuesta del modelo.");
//     }
// }

// Manager de verificacion a las respuestas del assistant
// async function sendToverificador(assistantResponse, userId) {
//     try {
//         const flatMsg = flat(assistantResponse);
//         const dbMessage = { type: 'ai', content: flatMsg };

//         l.blue(`\nRespuesta inicial del modelo:`, flatMsg);
//         await addMessage(userId, dbMessage);

//         let formatedMsg = await formatear(assistantResponse);
//         // l.blue(`\nRespuesta formateada del modelo:`, formatedMsg);

//         return formatedMsg;
//     } catch (error) {
//         console.error("Error en sendToverificador:", error.message);
//         return null;
//     }
// }

// Exportar la funcion
module.exports = { sendToCeoAgent, sendToWhisper };
