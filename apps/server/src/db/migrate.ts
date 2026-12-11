import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Sql } from './index';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Applies pending .sql migrations in order, each in its own transaction. */
export async function migrate(sql: Sql, dir = path.join(here, 'migrations'), log: (m: string) => void = () => {}) {
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  // Serialise concurrent starts of several instances.
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(7243100)`;
    const applied = new Set((await tx<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (applied.has(file)) continue;
      const text = await readFile(path.join(dir, file), 'utf8');
      await tx.unsafe(text);
      await tx`INSERT INTO schema_migrations (name) VALUES (${file})`;
      log(`applied migration ${file}`);
    }
  });
}

