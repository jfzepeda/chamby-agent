// Importar dependencias
import { q } from "./postgres.js";

// Variables
const threads_db_name = "threads";
const clients_db_name = "clients";

// Función para crear la tabla si no existe
const createTablesIfNotExists = async () => {
  try {
    await q(`
      CREATE TABLE IF NOT EXISTS ${threads_db_name} (
        user_id VARCHAR(255) NOT NULL,
        thread_id VARCHAR(255) NOT NULL,
        nombre VARCHAR(255),
        status BOOLEAN DEFAULT true,
        hasNewMessage BOOLEAN DEFAULT true,
        archived BOOLEAN DEFAULT false,
        stage VARCHAR(255) DEFAULT 'new',
        PRIMARY KEY (user_id, thread_id)
      )
    `);
  } catch (error) {
    console.error("Error creando la tabla (createTablesIfNotExists):", error);
    throw error;
  }
  try {
    await q(`
            CREATE TABLE IF NOT EXISTS ${clients_db_name} (
                id SERIAL PRIMARY KEY,
                telefono VARCHAR(255) NOT NULL,
                nombre VARCHAR(255) ,
                correo VARCHAR(255) ,
                marca VARCHAR(255) ,
                modelo VARCHAR(255) ,
                anio VARCHAR(255) ,
                wheelsize VARCHAR(255) 
            )
        `);
  } catch (error) {
    console.error("Error creando la tabla (createTablesIfNotExists):", error);
    throw error;
  }
  try {
    await q(`
            CREATE TABLE IF NOT EXISTS mesages (
                id SERIAL PRIMARY KEY,
                session_id VARCHAR(255) NOT NULL,
                message jsonb NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
  } catch (error) {
    console.error("Error creando la tabla (createTablesIfNotExists):", error);
    throw error;
  } finally {
  }
};
createTablesIfNotExists();

// Busca las llantas por medida:
const sqlSearch = async (searchTerm) => {
  try {
    const search = await q(`SELECT * FROM catalog WHERE articulo ILIKE $1`, [
      `%${searchTerm}%`,
    ]);
    const result = {
      success: true,
      rows: search.rows,
    };
    return result;
  } catch (error) {
    console.error("Error al buscar en el catálogo:", error);
  } finally {
  }
};

// Busca las llantas por medida:
const CAISearch = async (searchTerm) => {
  try {
    const search = await q(`SELECT * FROM catalogcai WHERE articulo ILIKE $1`, [
      `%${searchTerm}%`,
    ]);
    const result = {
      success: true,
      rows: search.rows,
    };
    return result;
  } catch (error) {
    console.error("Error al buscar en el catálogo:", error);
  } finally {
  }
};

// Funcion para guardar los datos del cliente
const saveClientData = async (phone, name, brand, model, year, wheelsize) => {
  try {
    // Almacena el nuevo thread en la base de datos
    await q(
      `INSERT INTO ${clients_db_name} (telefono, nombre, marca, modelo, anio, wheelsize) VALUES ($1, $2, $3, $4, $5, $6)`,
      [phone, name, brand, model, year, wheelsize]
    );
    console.log("Datos del cliente guardados correctamente");
    const result = {
      success: true,
    };
    return result;
  } catch (error) {
    console.error("Error al guardar datos del cliente:", error);
    throw error;
  } finally {
  }
};

// Funcion para guardar los datos del cliente
const saveName = async (user_id, nombre) => {
  try {
    // Almacena el nuevo thread en la base de datos
    await q(`UPDATE ${threads_db_name} SET nombre = $1 WHERE user_id = $2`, [
      nombre,
      user_id,
    ]);
    console.log("Datos del cliente guardados correctamente");
    const result = {
      success: true,
    };
    return result;
  } catch (error) {
    console.error("Error al guardar datos del cliente:", error);
    throw error;
  } finally {
  }
};

// Función para obtener o crear un thread
const getThread = async (userId) => {
  try {
    // Buscar thread existente
    const result = await q(
      `SELECT thread_id FROM ${threads_db_name} WHERE user_id = $1`,
      [userId]
    );
    if (result.rows.length > 0) {
      return result.rows[0].thread_id; // Retorna el thread_id existente
    } else {
      return null; // Retorna null si no existe
    }
  } catch (error) {
    console.error("Error gestionando el thread (getThread):", error);
    throw error;
  } finally {
  }
};

// Función para registrar un thread
const registerThread = async (userId, threadId) => {
  try {
    // Almacena el nuevo thread en la base de datos
    await q(
      `INSERT INTO ${threads_db_name} (user_id, thread_id) VALUES ($1, $2)`,
      [userId, threadId]
    );
    return true; // Retorna el nuevo thread_id
  } catch (error) {
    console.error("Error gestionando el thread (registerThread):", error);
    throw error;
  } finally {
  }
};
// Función para borrar la memoria
const erraseMemory = async (userId) => {
  try {
    // Elimina el thread de la base de datos
    await q(`DELETE FROM ${threads_db_name} WHERE user_id = $1`, [userId]);
    await q(`DELETE FROM mesages WHERE session_id = $1`, [userId]);
    console.log("Memoria borrada correctamente");
    return true;
  } catch (error) {
    console.error("Error al borrar la memoria:", error);
    throw error;
  } finally {
  }
};

// Función para agregar un mensaje
const addMessage = async (sessionId, message, hasNewMessage = false) => {
  try {
    await q(`INSERT INTO mesages (session_id, message) VALUES ($1, $2)`, [
      sessionId,
      message,
    ]);
    if (hasNewMessage) {
      await q(
        `UPDATE ${threads_db_name} SET hasNewMessage = $1 WHERE user_id = $2`,
        [hasNewMessage, sessionId]
      );
    }
    console.log(`Mensaje ${message.type} agregado correctamente`);
  } catch (error) {
    console.error("Error al agregar el mensaje:", error);
    throw error;
  } finally {
  }
};

const getStatus = async (userId) => {
  try {
    const result = await q(
      `SELECT status FROM ${threads_db_name} WHERE user_id = $1`,
      [userId]
    );
    // console.log(result);
    if (result.rows.length > 0) {
      return result.rows[0].status; // Retorna el status existente
    } else {
      return true; // Retorna null si no existe
    }
  } catch (error) {
    console.error("Error al obtener el estado:", error);
    throw error;
  } finally {
  }
};

const qualified = async (userId) => {
  try {
    await q(`UPDATE ${threads_db_name} SET stage = $1 WHERE user_id = $2`, [
      "qualified",
      userId,
    ]);
    console.log("Estado actualizado correctamente");

    return { success: true };
  } catch (error) {
    console.error("Error al actualizar el estado:", error);
    throw error;
  } finally {
  }
};

const triggerHuman = async (userId) => {
  try {
    await q(
      `UPDATE ${threads_db_name} SET status = $1 WHERE user_id = $2 RETURNING *`,
      [false, userId]
    );
    console.log("Estado actualizado correctamente");

    return { success: true };
  } catch (error) {
    console.error("Error al actualizar el estado:", error);
    throw error;
  } finally {
  }
};

// const alterTable = async () => {
//
//     try {
//         await q(`
//             ALTER TABLE threads_yantissimo ALTER COLUMN stage TYPE VARCHAR(255) USING stage::VARCHAR;
//             ALTER TABLE threads_yantissimo ALTER COLUMN stage SET DEFAULT 'new';
//             UPDATE threads_yantissimo SET stage = 'new' WHERE stage = '1';
//         `);
//     } catch (error) {
//         console.error("Error al modificar la tabla:", error);
//         throw error;
//     } finally {
//
//     }
// }

// alterTable();

// createTablesIfNotExists();
// erraseMemory('5213411479199');
// erraseMemory('5213121898177');

// Exportar las funciones
export {
  getThread,
  registerThread,
  saveClientData,
  saveName,
  sqlSearch,
  CAISearch,
  addMessage,
  erraseMemory,
  getStatus,
  qualified,
  triggerHuman,
};
