// Orders and their PDFs, kept in IndexedDB, where the order page button, the
// hidden page and the viewer can all reach them.
const wrap = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const opening = indexedDB.open('indigo-dashboard', 1);
opening.onupgradeneeded = () => {
  opening.result.createObjectStore('orders', { keyPath: 'id' });
  opening.result.createObjectStore('files');
};
const database = wrap(opening);

const read = async (name, act) => wrap(act((await database).transaction(name, 'readonly').objectStore(name)));

// Resolves once the change is really stored. A successful request is not enough:
// closing the page right after it would still undo the change.
const write = async (name, act) => {
  const transaction = (await database).transaction(name, 'readwrite');
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser could not store the data.'));
    act(transaction.objectStore(name));
  });
};

export const getOrder = async (id) => read('orders', (s) => s.get(id));
export const putOrder = async (order) => write('orders', (s) => s.put(order));
export const getFile = async (id, kind) => read('files', (s) => s.get(`${id}/${kind}`));
export const putFile = async (id, kind, bytes) => write('files', (s) => s.put(bytes, `${id}/${kind}`));

/** Forgets orders last fetched more than `days` ago, with their files. Downloads is not touched. */
export async function forgetOldOrders(days) {
  const limit = Date.now() - days * 24 * 60 * 60 * 1000;
  for (const { id, fetchedAt, foundAt } of await read('orders', (s) => s.getAll())) {
    if ((fetchedAt ?? foundAt ?? 0) > limit) continue; // foundAt: stored by an earlier version
    await write('files', (s) => { for (const kind of ['doc1', 'doc2', 'combined']) s.delete(`${id}/${kind}`); });
    await write('orders', (s) => s.delete(id));
  }
}
