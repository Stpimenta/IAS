import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { InfrastructureError } from "./errors/infrastructure-error.js";

export type SqliteDatabase = Database.Database;

/**
 * Opens SQLite in WAL mode (for file-backed DBs) with foreign keys and busy timeout.
 */
export function openDatabase(databasePath: string): SqliteDatabase {
  try {
    if (databasePath !== ":memory:") {
      const dir = path.dirname(databasePath);
      fs.mkdirSync(dir, { recursive: true });
    }

    const db = new Database(databasePath);
    if (databasePath !== ":memory:") {
      db.pragma("journal_mode = WAL");
    }
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
    return db;
  } catch (error) {
    throw new InfrastructureError("Failed to open SQLite database", {
      service: "sqlite",
      cause: error,
    });
  }
}

/**
 * Applies versioned SQL migrations in lexicographic order inside individual transactions.
 */
export function runMigrations(db: SqliteDatabase, migrationsDir: string): string[] {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    if (!fs.existsSync(migrationsDir)) {
      return [];
    }

    const files = fs
      .readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));

    const appliedRows = db
      .prepare("SELECT version FROM schema_migrations")
      .all() as Array<{ version: string }>;
    const appliedSet = new Set(appliedRows.map((row) => row.version));

    const newlyApplied: string[] = [];

    for (const file of files) {
      if (appliedSet.has(file)) {
        continue;
      }

      const fullPath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(fullPath, "utf8");
      const nowIso = new Date().toISOString();

      const applyOne = db.transaction(() => {
        db.exec(sql);
        db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
          file,
          nowIso
        );
      });

      applyOne();
      newlyApplied.push(file);
    }

    return newlyApplied;
  } catch (error) {
    throw new InfrastructureError("Failed to run SQLite migrations", {
      service: "sqlite",
      cause: error,
    });
  }
}
