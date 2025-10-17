const pool = require('../db'); // tu conexión a PostgreSQL

// Ejemplo de busqueda de un articulo con parte de su nombre
async function searchCatalog(searchTerm) {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT * FROM catalog WHERE articulo ILIKE $1`,
      [`%${searchTerm}%`]
    );
    return result.rows;
  } catch (error) {
    console.error('Error al buscar en el catálogo:', error);
  } finally {
    client.release();
  }
}

// Buscar artículo
async function main() {
  const searchTerm = '275/45 R21'; // Cambia esto por el término que deseas buscar
  const results = await searchCatalog(searchTerm);
  console.log('Resultados de la búsqueda:', results);
}
main().catch(console.error);