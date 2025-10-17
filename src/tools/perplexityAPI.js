// Importa axios para realizar solicitudes HTTP (ESM)
import axios from 'axios';
import dotenv from 'dotenv';
dotenv.config();

/**
 * Ejecuta una consulta de búsqueda web usando la API de Perplexity.
 *
 * @param {string} query - La consulta de búsqueda.
 * @param {object} [options] - Opciones adicionales para configurar la solicitud.
 * @param {string} [options.model="sonar"] - El modelo a utilizar.
 * @param {number} [options.max_tokens=0] - Número máximo de tokens para la respuesta.
 * @param {number} [options.temperature=0.2] - Temperatura de la respuesta.
 * @param {number} [options.top_p=0.9] - Valor de top_p.
 * @param {number} [options.top_k=0] - Valor de top_k.
 * @param {number} [options.presence_penalty=0] - Penalización por presencia.
 * @param {number} [options.frequency_penalty=1] - Penalización por frecuencia.
 *
 * @returns {Promise<Object>} - La respuesta de la API.
 */
async function searchWeb(query, options = {}) {
  // Obtén la API key de las variables de entorno
  const API_KEY = process.env.PERPLEXITY_API_KEY;
  if (!API_KEY) {
    throw new Error("Debes definir la variable de entorno PERPLEXITY_API_KEY con tu API key.");
  }

  // Selecciona el modelo (por defecto "sonar-reasoning")
  const model = options.model || "sonar-reasoning";
  // URL del endpoint de chat completions de Perplexity
  const url = "https://api.perplexity.ai/chat/completions";

  // Configura el cuerpo de la solicitud
  const data = {
    model: model,
    messages: [
      {
        role: "user",
        content: query
      }
    ],
    max_tokens: options.max_tokens || 150,
    temperature: options.temperature || 0.2,
    top_p: options.top_p || 0.9,
    top_k: options.top_k || 0,
    stream: false,
    presence_penalty: options.presence_penalty || 0,
    frequency_penalty: options.frequency_penalty || 1
  };

  // console.log("Debug - Enviando solicitud a Perplexity API:", { url, data });

  try {
    // Realiza la solicitud POST a la API
    const response = await axios.post(url, data, {
      headers: {
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Type': 'application/json'
      }
    });
    return response.data;
    
  } catch (error) {
    console.error("Error al ejecutar la búsqueda:", error.message);
    throw error;
  }
}

// ------------------------------------
//    Handler de la función getSize
// ------------------------------------
export async function getSize(marca, modelo, anio) {
    const query = `¿What tire size does a ${marca} ${modelo} ${anio} use?`;
    
    // console.log("Debug - Ejecutando getSize con query:", query);
    
    const response = await searchWeb(query);
    
    const result = {
      success: true,
      response: response.choices[0].message.content
    };
    // console.log("Resultado de perplexity:", result.response);
    return result;
}

// Exporta la función para poder usarla en otros módulos
// ESM export done above

// Ejemplo de uso: si este archivo se ejecuta directamente, realiza una búsqueda de ejemplo.
// if (require.main === module) {
//   (async () => {
//     const query = "Busca en la web, que medida de llantas usa la volkswagen taos 2020";
//     try {
//       const result = await searchWeb(query);
//       console.log("Resultado de la búsqueda:", JSON.stringify(result, null, 2));
//     } catch (error) {
//       console.error("Error:", error);
//     }
//   })();
// }
