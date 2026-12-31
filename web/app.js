import { shrink } from './images.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const DEFAULT_TITLE = 'Fotodokumentation';
const DEFAULT_AUTHOR = 'Joachim Thirsbro';

let items = []; // { id, blob, description, card, url }
let importing = false;

/* Kort */

function addCard(item) {
  const card = $('card').content.firstElementChild.cloneNode(true);
  item.url = URL.createObjectURL(item.blob);
  item.card = card;
  card.dataset.id = item.id;
  card.querySelector('img').src = item.url;
  const text = card.querySelector('textarea');
  text.value = item.description;
  text.addEventListener('input', () => {
    item.description = text.value;
    save(store.saveDraft(items));
  });
  return card;
}

function refresh() {
  items.forEach(({ card }, i) => {
    const n = i + 1;
    card.querySelector('.number').textContent = n;
    card.querySelector('.photo').ariaLabel = `Vis billede ${n}`;
    card.querySelector('textarea').ariaLabel = `Beskrivelse af billede ${n}`;
    const [, back, forward, remove] = card.querySelectorAll('.tool');
    back.ariaLabel = `Flyt billede ${n} tidligere`;
    back.disabled = i === 0;
    forward.ariaLabel = `Flyt billede ${n} senere`;
    forward.disabled = i === items.length - 1;
    remove.ariaLabel = `Fjern billede ${n}`;
  });
  $('bar').hidden = items.length === 0;
  $('count').textContent = items.length === 1 ? '1 billede' : `${items.length} billeder`;
}

function insert(item, index) {
  grid.insertBefore(addCard(item), items[index]?.card ?? null);
  items.splice(index, 0, item);
  refresh();
}

function move(item, to) {
  const from = items.indexOf(item);
  if (to < 0 || to >= items.length || to === from) return;
  items.splice(from, 1);
  grid.insertBefore(item.card, items[to]?.card ?? null);
  items.splice(to, 0, item);
  refresh();
}

function remove(item) {
  const index = items.indexOf(item);
  items.splice(index, 1);
  item.card.remove();
  URL.revokeObjectURL(item.url);
  refresh();
  save(store.removeImage(item.id, items));
  toast('Billedet er fjernet.', 'Fortryd', () => {
    insert(item, Math.min(index, items.length));
    save(store.addImage(item, items));
  });
}

grid.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  const item = button && items.find(({ card }) => card.contains(button));
  if (!item) return;
  if (button.classList.contains('photo')) return view(item);
  const { act } = button.dataset;
  if (act === 'remove') return remove(item);
  if (act !== 'back' && act !== 'forward') return;
  move(item, items.indexOf(item) + (act === 'back' ? -1 : 1));
  save(store.saveDraft(items));
  item.card.scrollIntoView({ block: 'nearest' });
  if (!button.disabled) button.focus({ preventScroll: true });
});

/* Træk for at ændre rækkefølge. Pointer events virker både med finger og mus. */

grid.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button !== 0) return;
  const item = items.find(({ card }) => card.contains(grip));
  let { clientX: x, clientY: y } = e;
  let frame;
  e.preventDefault();
  const ended = new AbortController();
  const { signal } = ended;
  item.card.classList.add('dragging');

  const tick = () => {
    const edge = 90;
    const bottom = innerHeight - $('bar').offsetHeight;
    if (y < edge) scrollBy(0, (y - edge) / 6);
    else if (y > bottom - edge) scrollBy(0, (y - bottom + edge) / 6);
    const over = items.find((other) => {
      if (other === item) return false;
      const r = other.card.getBoundingClientRect();
      // Kun den midterste del tæller, så kort af forskellig højde ikke hopper frem og tilbage.
      return x > r.left && x < r.right && y > r.top + r.height * 0.25 && y < r.bottom - r.height * 0.25;
    });
    if (over) move(item, items.indexOf(over));
    frame = requestAnimationFrame(tick);
  };
  const end = () => {
    cancelAnimationFrame(frame);
    ended.abort();
    item.card.classList.remove('dragging');
    save(store.saveDraft(items));
  };
  // Lytter på window, fordi kortet flyttes i DOM'en undervejs.
  addEventListener('pointermove', (ev) => {
    if (ev.pointerId === e.pointerId) ({ clientX: x, clientY: y } = ev);
  }, { signal });
  for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, (ev) => ev.pointerId === e.pointerId && end(), { signal });
  }
  frame = requestAnimationFrame(tick);
});

/* Import */

async function importFiles(files) {
  if (importing || files.length === 0) return;
  setImporting(true);
  const failed = [];
  // Ét billede ad gangen, så hukommelsen på en telefon kan følge med.
  for (const [i, file] of files.entries()) {
    $('addHint').textContent = `Klargør ${i + 1} af ${files.length}`;
    try {
      const item = { id: newId(), blob: await shrink(file), description: '' };
      insert(item, items.length);
      await save(store.addImage(item, items));
    } catch (err) {
      console.error(file.name, err);
      failed.push(file.name);
    }
  }
  setImporting(false);
  if (failed.length) toast(`Kunne ikke læse ${failed.join(', ')}.`);
}

function setImporting(on) {
  importing = on;
  $('files').disabled = $('make').disabled = $('clear').disabled = on;
  $('add').classList.toggle('busy', on);
  if (!on) $('addHint').textContent = 'Billederne bliver på din enhed.';
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

$('files').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  importFiles(files);
});

// Filer kan slippes overalt på siden.
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('add').classList.add('over');
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('add').classList.remove('over');
});
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $('add').classList.remove('over');
  importFiles([...e.dataTransfer.files]);
});

$('clear').addEventListener('click', () => {
  if (!confirm('Vil du fjerne titlen, alle billeder og alle beskrivelser?')) return;
  hideToast(); // Et enkelt billede skal ikke kunne fortrydes ind i en tom kladde
  items.forEach(({ url }) => URL.revokeObjectURL(url));
  items = [];
  grid.replaceChildren();
  refresh();
  $('title').value = '';
  $('title').dispatchEvent(new Event('input'));
  save(store.clear());
});

/* PDF */

let pdfFile;

$('make').addEventListener('click', async () => {
  const button = $('make');
  button.disabled = $('clear').disabled = $('files').disabled = true;
  button.textContent = 'Laver PDF …';
  try {
    const { buildPdf } = await import('./pdf.js');
    const title = $('title').value.trim() || DEFAULT_TITLE;
    const blob = await buildPdf({
      title,
      author: $('author').value.trim(),
      items: [...items],
      onProgress: (n, total) => { button.textContent = `Laver PDF ${n}/${total}`; },
    });
    showPdf(new File([blob], fileName(title), { type: 'application/pdf' }));
  } catch (err) {
    console.error(err);
    toast("PDF'en kunne ikke laves. Prøv igen.");
  } finally {
    button.disabled = $('clear').disabled = $('files').disabled = false;
    button.textContent = 'Lav PDF';
  }
});

function fileName(title) {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  return `${title.replace(/[\\/:*?"<>|]+/g, '-')} ${date}.pdf`;
}

function showPdf(file) {
  const link = $('download');
  if (link.href) URL.revokeObjectURL(link.href);
  pdfFile = file;
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  const size = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 1 }).format(file.size / 1e6);
  $('doneInfo').textContent = `${file.name} (${size}\u00a0MB)`;
  // Deling kræver et nyt tryk, så telefoner får en dialog. På computer hentes filen med det samme.
  const canShare = matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });
  $('share').hidden = !canShare;
  $('done').showModal();
  if (!canShare) link.click();
}

$('share').addEventListener('click', async () => {
  try {
    await navigator.share({ files: [pdfFile] });
    $('done').close();
  } catch (err) {
    if (err.name !== 'AbortError') toast("Deling virkede ikke. Brug Hent PDF.");
  }
});

/* Dialoger og beskeder */

function view(item) {
  const img = $('viewer').querySelector('img');
  img.src = item.url;
  img.alt = item.description || 'Billede i fuld størrelse';
  $('viewer').showModal();
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
  });
}
$('viewer').querySelector('img').addEventListener('click', () => $('viewer').close());

let toastTimer;
function toast(message, action, onAction) {
  const [text, button] = $('toast').children;
  text.textContent = message;
  button.hidden = !action;
  button.textContent = action ?? '';
  button.onclick = () => { hideToast(); onAction(); };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 7000);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
}

let warned = false;
function save(promise) {
  return promise.catch((err) => {
    console.error(err);
    if (warned) return;
    warned = true;
    toast('Kladden kan ikke gemmes på enheden. Lav PDF\'en, før du lukker siden.');
  });
}

/* Start */

function remember(id, fallback) {
  const input = $(id);
  try { input.value = localStorage.getItem(id) ?? fallback; } catch { input.value = fallback; }
  input.addEventListener('input', () => {
    try { localStorage.setItem(id, input.value); } catch { /* privat browsing */ }
  });
}
remember('title', '');
remember('author', DEFAULT_AUTHOR);

setImporting(true);
$('addHint').textContent = 'Henter kladden …';
try {
  for (const item of await store.load()) insert(item, items.length);
} catch (err) {
  await save(Promise.reject(err));
}
setImporting(false);
navigator.storage?.persist?.().catch(() => {});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline brug er slået fra', err));
}
