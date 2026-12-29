// Records kept in this browser, by their id. Each name is a database of its own.
// The function runs one IndexedDB request, such as put, get, getAll or delete.
// After the first one the database stays open, so a page that is closing can
// still hand over a record: nothing before the write has to be waited for.
const storeName = "matches";
export function localStore(name) {
  let db, opening;
  const open = () =>
    (opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore(storeName, { keyPath: "id" });
      request.onerror = () => {
        opening = undefined;
        reject(request.error);
      };
      request.onsuccess = () => {
        db = request.result;
        // The browser can close it, for example when its data is cleared.
        db.onclose = () => (db = opening = undefined);
        resolve();
      };
    }));
  return async (method, arg) => {
    if (!db) await open();
    const tx = db.transaction(
      storeName,
      method.startsWith("get") ? "readonly" : "readwrite",
    );
    // A record it can't take is thrown here, not reported by the request.
    const op = tx.objectStore(storeName)[method](...(arg ? [arg] : []));
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(op.result);
      tx.onabort = () => reject(tx.error);
      // Nothing else joins this transaction, and an open one is dropped when
      // the page closes.
      tx.commit();
    });
  };
}
