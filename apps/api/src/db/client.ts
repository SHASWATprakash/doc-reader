import { readdir, readFile } from "node:fs/promises";
import { Pool } from "pg";

export function createPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function initializeDatabase(pool: Pool): Promise<void> {
  const schema = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await pool.query(schema);

  const migrationDirectory = new URL("./migrations/", import.meta.url);
  const migrationFiles = (await readdir(migrationDirectory))
    .filter((filename) => filename.endsWith(".sql"))
    .sort();
  for (const filename of migrationFiles) {
    const migration = await readFile(new URL(filename, migrationDirectory), "utf8");
    await pool.query(migration);
  }
}
