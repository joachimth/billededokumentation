// Kladden ligger i IndexedDB, så den overlever, at iOS lukker fanen.
// Billederne skrives én gang. Rækkefølge og tekster ligger i en lille post for sig.
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('fotodokumentation', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('images');
      req.result.createObjectStore('draft');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening;
}

async function write(stores, run) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
    run(tx);
  });
}

export async function load() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['images', 'draft']);
    const keys = tx.objectStore('images').getAllKeys();
    const values = tx.objectStore('images').getAll();
    const draft = tx.objectStore('draft').get('items');
    tx.onerror = () => reject(tx.error);
    tx.oncomplete = () => {
      const images = new Map(keys.result.map((id, i) => [id, values.result[i]]));
      const items = [];
      for (const { id, description } of draft.result ?? []) {
        if (!images.has(id)) continue;
        items.push({ id, description, blob: toBlob(images.get(id)) });
        images.delete(id);
      }
      for (const [id, data] of images) items.push({ id, description: '', blob: toBlob(data) });
      resolve(items);
    };
  });
}

const toBlob = (data) => new Blob([data], { type: 'image/jpeg' });
const toDraft = (items) => items.map(({ id, description }) => ({ id, description }));

export async function addImage(item, items) {
  const data = await item.blob.arrayBuffer(); // Blobs i IndexedDB er upålidelige i ældre Safari
  return write(['images', 'draft'], (tx) => {
    tx.objectStore('images').put(data, item.id);
    tx.objectStore('draft').put(toDraft(items), 'items');
  });
}

export const saveDraft = (items) =>
  write(['draft'], (tx) => tx.objectStore('draft').put(toDraft(items), 'items'));

export const removeImage = (id, items) =>
  write(['images', 'draft'], (tx) => {
    tx.objectStore('images').delete(id);
    tx.objectStore('draft').put(toDraft(items), 'items');
  });

export const clear = () =>
  write(['images', 'draft'], (tx) => {
    tx.objectStore('images').clear();
    tx.objectStore('draft').clear();
  });
