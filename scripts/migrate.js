const fs = require("node:fs/promises");
const path = require("node:path");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("Configurá DATABASE_URL antes de ejecutar las migraciones.");
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString, max: 1, allowExitOnIdle: true });
  const client = await pool.connect();
  try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version varchar(100) PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const migrationsDir = path.join(__dirname, "..", "migrations");
    const migrations = (await fs.readdir(migrationsDir))
      .filter((filename) => /^\d+_[\w-]+\.sql$/.test(filename))
      .sort();
    for (const filename of migrations) {
      const version = filename.replace(/\.sql$/, "");
      const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [version]);
      if (applied.rowCount) continue;
      const migration = await fs.readFile(path.join(migrationsDir, filename), "utf8");
      try {
        await client.query("BEGIN");
        await client.query(migration);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
      console.log(`Migración ${version} aplicada correctamente.`);
    }
    console.log("Migraciones al día.");
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
