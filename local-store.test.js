import test from "node:test";
import assert from "node:assert/strict";
import { localStore } from "./local-store.js";

// Requests are answered in a later task, as in a browser.
function fakeDatabase(t) {
  const records = new Map(),
    calls = [];
  const db = {
    transaction() {
      const tx = {
        objectStore: () => ({
          put(record) {
            calls.push("put");
            records.set(record.id, record);
            return {};
          },
          get: (id) => ({ result: records.get(id) }),
        }),
        commit() {
          calls.push("commit");
          setTimeout(() => tx.oncomplete());
        },
      };
      return tx;
    },
  };
  globalThis.indexedDB = {
    open() {
      calls.push("open");
      const request = { result: db };
      setTimeout(() => request.onsuccess());
      return request;
    },
  };
  t.after(() => delete globalThis.indexedDB);
  return { db, calls };
}

test("an open store hands a record over before the page can close", async (t) => {
  const { db, calls } = fakeDatabase(t);
  const store = localStore("films");
  assert.equal(await store("get", 1), undefined);
  calls.length = 0;
  const saved = store("put", { id: 1 });
  // Nothing was awaited yet.
  assert.deepEqual(calls, ["put", "commit"]);
  await saved;
  assert.deepEqual(await store("get", 1), { id: 1 });
  // The browser closed the database.
  db.onclose();
  await store("put", { id: 2 });
  assert.ok(calls.includes("open"));
});
