// Rapporter ligger i IndexedDB. Billeder og miniaturer har deres egne lagre,
// så en rapport kan åbnes uden at hente alle billeder i fuld størrelse.
const VERSION = 2;
let opening;
let onBlocked = () => {};
export const whenBlocked = (fn) => { onBlocked = fn; };

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('fotodokumentation', VERSION);
    req.onupgradeneeded = ({ oldVersion }) => {
      const db = req.result;
      db.createObjectStore('reports', { keyPath: 'id' });
      db.createObjectStore('thumbs');
      if (oldVersion < 1) db.createObjectStore('images');
      else migrate(db, req.transaction);
    };
    req.onblocked = () => onBlocked();
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); opening = undefined; };
      db.onclose = () => { opening = undefined; };
      resolve(db);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

// Version 1 havde én kladde. Den bliver til den første rapport.
function migrate(db, tx) {
  const draft = tx.objectStore('draft').get('items');
  const keys = tx.objectStore('images').getAllKeys();
  keys.onsuccess = () => {
    const left = new Set(keys.result);
    const items = (draft.result ?? []).filter(({ id }) => left.delete(id));
    for (const id of left) items.push({ id, description: '' });
    let title = '';
    try { title = localStorage.getItem('title') ?? ''; } catch { /* privat browsing */ }
    if (items.length || title) tx.objectStore('reports').put({ ...newReport(), title, items });
    db.deleteObjectStore('draft');
  };
}

export const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function newReport() {
  const now = new Date();
  let author = 'Joachim Thirsbro';
  try { author = localStorage.getItem('author') ?? author; } catch { /* privat browsing */ }
  return {
    id: newId(), updated: now.getTime(),
    title: '', place: '', client: '', caseNo: '', author, notes: '',
    date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
    perPage: 4, editable: true, showTime: true, showGps: false,
    plans: [], // { id, name }. Selve tegningen ligger sammen med billederne.
    signature: null, // { name, at, ratio, strokes, stale }
    // Billede: { id, description, status, after, pin, taken, gps, turn, marks }
    // Overskrift: { id, heading }. Planlagt billede: { id, wanted }.
    items: [],
  };
}

export const isHeading = (item) => 'heading' in item;
export const isWanted = (item) => 'wanted' in item;
export const isPhoto = (item) => !isHeading(item) && !isWanted(item);
export const photosOf = (report) => report.items.filter(isPhoto);

// Rapporter fra tidligere versioner mangler de nyeste felter.
const upgrade = (report) => report && { plans: [], signature: null, ...report };

async function transact(stores, mode, run, retry = true) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = run(tx);
      tx.oncomplete = () => resolve(result?.());
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Lageret afbrød'));
    });
  } catch (err) {
    // iOS kan lukke forbindelsen, mens appen ligger i baggrunden.
    if (!retry || !['InvalidStateError', 'UnknownError'].includes(err?.name)) throw err;
    opening = undefined;
    return transact(stores, mode, run, false);
  }
}

const clean = ({ items, ...rest }) => ({
  ...rest,
  items: items.map((item) => {
    if (isHeading(item)) return { id: item.id, heading: item.heading };
    if (isWanted(item)) return { id: item.id, wanted: item.wanted };
    const { id, description, status = '', after = false, pin = null, taken, gps, turn = 0, marks = [] } = item;
    return { id, description, status, after, pin, taken, gps, turn, marks };
  }),
});
const toBlob = (data) => data && new Blob([data], { type: 'image/jpeg' });

export const listReports = () => transact(['reports'], 'readonly', (tx) => {
  const all = tx.objectStore('reports').getAll();
  return () => all.result.map(upgrade).sort((a, b) => b.updated - a.updated);
});

export const getReport = (id) => transact(['reports'], 'readonly', (tx) => {
  const report = tx.objectStore('reports').get(id);
  return () => upgrade(report.result);
});

export const getThumbs = (ids) => transact(['thumbs'], 'readonly', (tx) => {
  const found = ids.map((id) => tx.objectStore('thumbs').get(id));
  return () => found.map(({ result }) => toBlob(result));
});

export const getImage = (id) => transact(['images'], 'readonly', (tx) => {
  const found = tx.objectStore('images').get(id);
  return () => {
    if (!found.result) throw new Error(`Billedet ${id} mangler`);
    return toBlob(found.result);
  };
});

export function saveReport(report) {
  report.updated = Date.now();
  const data = clean(report);
  return transact(['reports'], 'readwrite', (tx) => { tx.objectStore('reports').put(data); });
}

// Billede, miniature og rapport skrives samlet, så der aldrig ligger et halvt billede.
export async function addImages(report, files) {
  report.updated = Date.now();
  const data = clean(report);
  // Blobs i IndexedDB er upålidelige i ældre Safari, så der gemmes rå bytes.
  const raw = await Promise.all(files.map(async ({ id, image, thumb }) =>
    ({ id, image: await image.arrayBuffer(), thumb: await thumb?.arrayBuffer() })));
  return transact(['reports', 'images', 'thumbs'], 'readwrite', (tx) => {
    for (const { id, image, thumb } of raw) {
      tx.objectStore('images').put(image, id);
      if (thumb) tx.objectStore('thumbs').put(thumb, id);
    }
    tx.objectStore('reports').put(data);
  });
}

export async function saveThumb(id, blob) {
  const data = await blob.arrayBuffer();
  return transact(['thumbs'], 'readwrite', (tx) => { tx.objectStore('thumbs').put(data, id); });
}

export function removeImage(report, id) {
  report.updated = Date.now();
  const data = clean(report);
  return transact(['reports', 'images', 'thumbs'], 'readwrite', (tx) => {
    tx.objectStore('images').delete(id);
    tx.objectStore('thumbs').delete(id);
    tx.objectStore('reports').put(data);
  });
}

export const deleteReport = ({ id, items, plans }) => transact(['reports', 'images', 'thumbs'], 'readwrite', (tx) => {
  tx.objectStore('reports').delete(id);
  for (const item of [...items, ...plans]) {
    tx.objectStore('images').delete(item.id);
    tx.objectStore('thumbs').delete(item.id);
  }
});
