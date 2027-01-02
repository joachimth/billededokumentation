// Sikkerhedskopi som almindelig ZIP uden komprimering (billederne er allerede JPEG).
// Filen kan åbnes på en computer, og appen kan læse den ind igen.
import * as store from './store.js';
import { COLORS, PLAN_SIDE, STATUS, TOOLS, importImage, renderThumb } from './images.js';

const INDEX = 'fotodokumentation.json';
const FORMAT = 2; // 1 havde ikke plantegninger, status, planlagte billeder og underskrift

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}

function zipWriter() {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  const header = (signature, name, crc, size, extra) => {
    const isCentral = extra !== undefined;
    const base = isCentral ? 46 : 30;
    const view = new DataView(new ArrayBuffer(base + name.length));
    view.setUint32(0, signature, true);
    let at = 4;
    if (isCentral) { view.setUint16(at, 20, true); at += 2; }
    // version, flag for UTF-8-navne, metode 0, tid, dato
    for (const value of [20, 0x0800, 0, time, date]) { view.setUint16(at, value, true); at += 2; }
    for (const value of [crc, size, size]) { view.setUint32(at, value, true); at += 4; }
    view.setUint16(at, name.length, true);
    if (isCentral) view.setUint32(42, extra, true);
    new Uint8Array(view.buffer).set(name, base);
    return view.buffer;
  };

  return {
    add(path, bytes) {
      const name = new TextEncoder().encode(path);
      const crc = crc32(bytes);
      const local = header(0x04034b50, name, crc, bytes.length);
      central.push(header(0x02014b50, name, crc, bytes.length, offset));
      parts.push(local, new Blob([bytes])); // Blob, så browseren kan lægge data på disken
      offset += local.byteLength + bytes.length;
      if (offset > 0xffffffff) throw new Error('Sikkerhedskopien er over 4 GB');
    },
    finish() {
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(8, central.length, true);
      end.setUint16(10, central.length, true);
      end.setUint32(12, central.reduce((sum, c) => sum + c.byteLength, 0), true);
      end.setUint32(16, offset, true);
      return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
    },
  };
}

async function readZip(file) {
  const view = async (from, to) => new DataView(await file.slice(from, to).arrayBuffer());
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await view(tailStart, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Ikke en ZIP-fil');
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const dir = await view(start, start + size);
  const entries = new Map();
  for (let at = 0; at + 46 <= dir.byteLength && dir.getUint32(at, true) === 0x02014b50;) {
    const nameLength = dir.getUint16(at + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, at + 46, nameLength));
    entries.set(name, { method: dir.getUint16(at + 10, true), size: dir.getUint32(at + 20, true), offset: dir.getUint32(at + 42, true) });
    at += 46 + nameLength + dir.getUint16(at + 30, true) + dir.getUint16(at + 32, true);
  }
  return async (name) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`${name} mangler i filen`);
    if (entry.method !== 0) throw new Error('Filen er pakket om af et andet program');
    const local = await view(entry.offset, entry.offset + 30);
    const from = entry.offset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
    return file.slice(from, from + entry.size);
  };
}

export async function createBackup(reports, onProgress = () => {}) {
  const zip = zipWriter();
  const total = reports.reduce((n, r) => n + store.photosOf(r).length + r.plans.length, 0);
  let done = 0;
  const index = { format: FORMAT, reports: [] };
  for (const [r, { id, updated, ...report }] of reports.entries()) {
    const items = [];
    let n = 0;
    const save = async (imageId, file) => {
      zip.add(file, new Uint8Array(await (await store.getImage(imageId)).arrayBuffer()));
      onProgress(++done, total);
      return file;
    };
    const plans = [];
    for (const [p, plan] of report.plans.entries()) {
      plans.push({ name: plan.name, file: await save(plan.id, `rapport-${r + 1}/plan-${p + 1}.jpg`) });
    }
    for (const item of report.items) {
      if (!store.isPhoto(item)) {
        const { id: _, ...rest } = item;
        items.push(rest);
        continue;
      }
      const { description, status, after, taken, gps, turn, marks, pin } = item;
      items.push({
        file: await save(item.id, `rapport-${r + 1}/${String(++n).padStart(3, '0')}.jpg`),
        description, status, after, taken, gps, turn, marks,
        pin: pin && { ...pin, plan: report.plans.findIndex((plan) => plan.id === pin.plan) },
      });
    }
    index.reports.push({ ...report, plans, items });
  }
  zip.add(INDEX, new TextEncoder().encode(JSON.stringify(index, null, 1)));
  return zip.finish();
}

/* Indlæsning. Filen kan komme fra hvem som helst, så alle felter kontrolleres. */

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1);
const cleanMarks = (marks) => (Array.isArray(marks) ? marks : [])
  .filter((m) => TOOLS.includes(m?.tool) && Object.hasOwn(COLORS, m.color) && Array.isArray(m.points) && m.points.length >= (m.tool === 'crop' ? 2 : 1) && m.points.every(isPoint))
  .map(({ tool, color, points, text: label }) => ({ tool, color, points, ...(tool === 'text' && { text: text(label, 60) || '?' }) }));

function cleanSignature(s) {
  if (!s || !Array.isArray(s.strokes) || !(s.ratio > 0 && s.ratio < 5)) return null;
  const strokes = s.strokes.filter((stroke) => Array.isArray(stroke) && stroke.length
    && stroke.every((p) => Array.isArray(p) && p.length === 2 && p.every((v) => v >= 0 && v <= 5)));
  const at = new Date(s.at);
  if (!strokes.length || Number.isNaN(at.getTime())) return null;
  return { name: text(s.name, 80), at: at.toISOString(), ratio: s.ratio, strokes, stale: s.stale === true };
}

export async function restoreBackup(file, onProgress = () => {}) {
  const read = await readZip(file);
  const index = JSON.parse(await (await read(INDEX)).text());
  if (!(index.format >= 1 && index.format <= FORMAT) || !Array.isArray(index.reports)) throw new Error('Ukendt format');
  const total = index.reports.reduce((n, r) => n + r.items.filter((i) => i.file).length + (r.plans?.length ?? 0), 0);
  let done = 0;
  for (const source of index.reports) {
    const report = {
      ...store.newReport(),
      title: text(source.title, 80), place: text(source.place, 120), client: text(source.client, 80),
      caseNo: text(source.caseNo, 40), author: text(source.author, 80), notes: text(source.notes, 1000),
      date: /^\d{4}-\d\d-\d\d$/.test(source.date) ? source.date : '',
      perPage: [1, 2, 4, 6].includes(source.perPage) ? source.perPage : 4,
      editable: source.editable !== false, showTime: source.showTime !== false, showGps: source.showGps === true,
      signature: cleanSignature(source.signature),
    };
    const load = async (name, maxSide) => importImage(new Blob([await read(name)], { type: 'image/jpeg' }), maxSide);
    try {
      for (const plan of source.plans ?? []) {
        const added = { id: store.newId(), name: text(plan.name, 80) };
        report.plans.push(added);
        await store.addImages(report, [{ id: added.id, ...await load(plan.file, PLAN_SIDE) }]);
        onProgress(++done, total);
      }
      for (const entry of source.items) {
        if (typeof entry.wanted === 'string') { report.items.push({ id: store.newId(), wanted: text(entry.wanted, 500) }); continue; }
        if (!entry.file) { report.items.push({ id: store.newId(), heading: text(entry.heading, 80) }); continue; }
        const { image } = await load(entry.file);
        const plan = report.plans[entry.pin?.plan];
        const item = {
          id: store.newId(), description: text(entry.description, 500),
          status: Object.hasOwn(STATUS, entry.status) ? entry.status : '', after: entry.after === true,
          pin: plan && isPoint([entry.pin.x, entry.pin.y]) ? { plan: plan.id, x: entry.pin.x, y: entry.pin.y } : null,
          taken: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(entry.taken) ? entry.taken : undefined,
          gps: Array.isArray(entry.gps) && entry.gps.length === 2 && entry.gps.every(Number.isFinite) ? entry.gps : undefined,
          turn: [1, 2, 3].includes(entry.turn) ? entry.turn : 0, marks: cleanMarks(entry.marks),
        };
        report.items.push(item);
        await store.addImages(report, [{ id: item.id, image, thumb: await renderThumb(image, item) }]);
        onProgress(++done, total);
      }
      await store.saveReport(report);
    } catch (err) {
      await store.deleteReport(report).catch(() => {}); // ingen halve rapporter
      throw err;
    }
  }
  return index.reports.length;
}
