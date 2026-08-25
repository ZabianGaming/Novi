import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Minimal D1-compatible adapter backed by Node's cross-platform SQLite. */
export function createLocalD1(fileName) {
  mkdirSync(dirname(fileName), { recursive: true });
  const database = new DatabaseSync(fileName);
  database.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");

  class LocalStatement {
    constructor(sql, bindings = []) { this.sql = sql; this.bindings = bindings; }
    bind(...bindings) { return new LocalStatement(this.sql, bindings); }
    statement() { return database.prepare(this.sql); }
    async first(column) {
      const row = this.statement().get(...this.bindings) ?? null;
      return column && row ? row[column] ?? null : row ? { ...row } : null;
    }
    async all() {
      const results = this.statement().all(...this.bindings).map((row) => ({ ...row }));
      return { success: true, results, meta: { changes: 0 } };
    }
    async run() { return this.runSync(); }
    runSync() {
      const result = this.statement().run(...this.bindings);
      return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } };
    }
    async raw() {
      const statement = this.statement();
      const columns = statement.columns().map(({ name }) => name);
      return statement.all(...this.bindings).map((row) => columns.map((column) => row[column]));
    }
  }

  return {
    prepare(sql) { return new LocalStatement(sql); },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((statement) => statement.runSync());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    async exec(sql) { database.exec(sql); return { count: 1, duration: 0 }; },
    close() { database.close(); },
  };
}
