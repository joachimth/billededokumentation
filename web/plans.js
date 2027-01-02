// Plantegninger med en nummereret nål for hvert billede.
import { PLAN_SIDE, drawPin, importImage, loadCanvas, toJpeg } from './images.js';
import { photosOf } from './store.js';

const MAX_PAGES = 10;

/* Import. En PDF giver én tegning pr. side. */

export async function importPlan(file) {
  const name = file.name.replace(/\.[^.]+$/, '').slice(0, 70);
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return [{ name, ...await importImage(file, PLAN_SIDE) }];

  const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useSystemFonts: true });
  try {
    const doc = await task.promise;
    const plans = [];
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PLAN_SIDE / Math.max(width, height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: '#ffffff' }).promise;
      const { image, thumb } = await importImage(await toJpeg(canvas), PLAN_SIDE);
      plans.push({ name: doc.numPages > 1 ? `${name}, side ${n}` : name, image, thumb });
      page.cleanup();
    }
    return Object.assign(plans, { skipped: Math.max(0, doc.numPages - MAX_PAGES) });
  } finally {
    await task.destroy();
  }
}

const drawPins = (canvas, plan, photos, selected) => {
  const ctx = canvas.getContext('2d');
  photos.forEach((item, i) => {
    if (item.pin?.plan === plan.id) drawPin(ctx, [item.pin.x, item.pin.y], i + 1, item.status, item === selected);
  });
};

// Tegningen med nåle som JPEG til PDF'en.
export async function renderPlan(blob, plan, photos) {
  const canvas = await loadCanvas(blob, 0, PLAN_SIDE);
  drawPins(canvas, plan, photos);
  return toJpeg(canvas);
}

/* Placering af nåle */

const dialog = document.getElementById('planner');
const canvas = dialog.querySelector('canvas');
const select = dialog.querySelector('#planPhoto');
const removePin = dialog.querySelector('#removePin');
const name = dialog.querySelector('#planName');
let session; // { report, plan, base, onChange }

export async function openPlan({ report, plan, blob, item, onChange }) {
  const base = await loadCanvas(blob, 0, PLAN_SIDE);
  const photos = photosOf(report);
  session = { report, plan, base, photos, onChange };
  name.value = plan.name;
  select.replaceChildren(...photos.map((photo, i) => {
    const text = photo.description.trim().split('\n')[0].slice(0, 40);
    return new Option(`Billede ${i + 1}${text ? `: ${text}` : ''}`, i);
  }));
  const first = item ?? photos.find(({ pin }) => !pin) ?? photos[0];
  select.value = photos.indexOf(first);
  select.disabled = !photos.length;
  paint();
  dialog.showModal();
}

function paint() {
  const { base, plan, photos } = session;
  if (canvas.width !== base.width) canvas.width = base.width;
  if (canvas.height !== base.height) canvas.height = base.height;
  const item = photos[select.value];
  canvas.getContext('2d').drawImage(base, 0, 0);
  drawPins(canvas, plan, photos, item);
  removePin.disabled = item?.pin?.plan !== plan.id;
  dialog.querySelector('#planHint').textContent = !item ? 'Tilføj billeder til rapporten for at sætte nåle.'
    : item.pin?.plan === plan.id ? 'Tryk et nyt sted for at flytte nålen.'
      : item.pin ? 'Billedet sidder på en anden tegning. Tryk for at flytte det hertil.'
        : 'Tryk på tegningen, hvor billedet er taget.';
}

// click i stedet for pointerdown, så tegningen stadig kan zoomes og trækkes med fingrene.
canvas.addEventListener('click', (e) => {
  const { plan, photos, onChange } = session;
  const item = photos[select.value];
  if (!item) return;
  const r = canvas.getBoundingClientRect();
  const x = Math.round(((e.clientX - r.left) / r.width) * 1e4) / 1e4;
  const y = Math.round(((e.clientY - r.top) / r.height) * 1e4) / 1e4;
  const reach = Math.max(r.width, r.height) * 0.022;
  const hit = photos.findLastIndex(({ pin }) => pin?.plan === plan.id && Math.hypot((pin.x - x) * r.width, (pin.y - y) * r.height) < reach);
  if (hit >= 0) {
    select.value = hit; // tryk på en nål vælger dens billede
    return paint();
  }
  const isNew = !item.pin;
  item.pin = { plan: plan.id, x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  // Videre til næste billede uden nål, så mange kan placeres i træk.
  const next = isNew ? photos.findIndex(({ pin }, i) => !pin && i > select.value) : -1;
  if (next >= 0) select.value = next;
  paint();
  onChange();
});
select.addEventListener('change', paint);
removePin.addEventListener('click', () => {
  session.photos[select.value].pin = null;
  paint();
  session.onChange();
});
name.addEventListener('input', () => {
  session.plan.name = name.value;
  session.onChange();
});
dialog.addEventListener('close', () => {
  if (session) session.base.width = session.base.height = 0;
  canvas.width = canvas.height = 0;
  session = undefined;
});
