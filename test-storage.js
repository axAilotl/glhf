import { DatabaseSync } from "node:sqlite";

// Same SQL, indexes and transaction boundaries as the Durable Object.
export function memoryStorage(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return {
    sql: {
      exec(query, ...bindings) {
        if (query.startsWith("CREATE")) {
          db.exec(query);
          return { toArray: () => [] };
        }
        const rows = db.prepare(query).all(...bindings);
        return { toArray: () => rows };
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}
