// Orders and their PDFs, and product videos, kept in IndexedDB, where the order
// page button, the hidden page, the viewer and the video tab can all reach them.
const wrap = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Version 1: orders and files (1.0.0). Version 2: videos (1.1.0).
// Each step only adds what its version brought. A browser that already has
// version 1 keeps its orders and files and only gets the videos store.
const opening = indexedDB.open('indigo-dashboard', 2);
opening.onupgradeneeded = (event) => {
  const db = opening.result;
  if (event.oldVersion < 1) {
    db.createObjectStore('orders', { keyPath: 'id' });
    db.createObjectStore('files');
  }
  if (event.oldVersion < 2) {
    db.createObjectStore('videos', { keyPath: 'id' }).createIndex('product', 'productId');
  }
};
const database = wrap(opening).then((db) => {
  // A newer version of the extension wants to upgrade: let go, so it is not blocked.
  db.onversionchange = () => db.close();
  return db;
});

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

// ---------- Product videos ----------
// A video record: { id, productId, sku, name, pageUrl, photoUrl, prompt, settings: { ratio, seconds, resolution },
//   cost, charged, status, createdAt, interactionId, video (Blob), error, approvedAs }
// status: 'generating' | 'draft' | 'approved' | 'rejected' | 'failed' | 'unknown'
// charged: true when Google has (or may have) charged for it. Counts toward the monthly limit.

export const getVideo = async (id) => read('videos', (s) => s.get(id));
export const putVideo = async (video) => write('videos', (s) => s.put(video));
export const videosOfProduct = async (productId) =>
  read('videos', (s) => s.index('product').getAll(productId));
export const allVideos = async () => read('videos', (s) => s.getAll());

/** Dollars charged (or possibly charged) in the calendar month of `now`. */
export async function spentThisMonth(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  return (await allVideos())
    .filter((v) => v.charged && v.createdAt >= start)
    .reduce((sum, v) => sum + (v.cost ?? 0), 0);
}

/**
 * Removes the video files of records older than `days`. The records themselves stay,
 * because the monthly total and the product's history need them. Downloads is not touched.
 */
export async function forgetOldVideos(days) {
  const limit = Date.now() - days * 24 * 60 * 60 * 1000;
  for (const video of await allVideos()) {
    if (video.createdAt > limit || !video.video) continue;
    await putVideo({ ...video, video: null, expired: true });
  }
}
