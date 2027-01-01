import { importImage, renderThumb } from './images.js';
import { readExif } from './exif.js';
import { openEditor } from './editor.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const DEFAULT_TITLE = 'Fotodokumentation';

let rep = null; // den åbne rapport. Elementerne har også card og url, som ikke gemmes.
let busy = false;

const isHeading = (item) => 'heading' in item;
const photos = (report) => report.items.filter((item) => !isHeading(item));
const plural = (n) => (n === 1 ? '1 billede' : `${n} billeder`);
const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

/* Oversigt */

let all = [];
let listUrls = [];

async function showList() {
  all = await store.listReports();
  // En rapport, der aldrig blev til noget, skal ikke fylde i listen.
  const unused = all.filter((r) => !r.items.length && !['title', 'place', 'client', 'caseNo', 'notes'].some((f) => r[f].trim()));
  for (const r of unused) await store.deleteReport(r);
  all = all.filter((r) => !unused.includes(r));
  $('search').hidden = all.length < 6;
  if ($('search').hidden) $('search').value = '';
  $('backupAll').disabled = !all.length;
  $('installHint').hidden = navigator.standalone !== false;
  await drawList();
}

async function drawList() {
  const words = $('search').value.toLocaleLowerCase('da').split(/\s+/).filter(Boolean);
  const hits = all.filter((r) => {
    const text = [r.title, r.place, r.client, r.caseNo, r.notes, ...r.items.map((i) => i.heading ?? i.description)].join(' ').toLocaleLowerCase('da');
    return words.every((word) => text.includes(word));
  });
  const first = hits.map((r) => photos(r)[0]?.id);
  const thumbs = await store.getThumbs(first.map((id) => id ?? ''));
  for (const [i, r] of hits.entries()) if (first[i]) thumbs[i] ??= await makeThumb(photos(r)[0]);
  listUrls.forEach((url) => URL.revokeObjectURL(url));
  listUrls = [];
  $('reports').replaceChildren(...hits.map((r, i) => {
    const row = $('reportRow').content.firstElementChild.cloneNode(true);
    row.querySelector('a').href = `#${r.id}`;
    row.querySelector('strong').textContent = r.title.trim() || r.place.trim() || DEFAULT_TITLE;
    row.querySelector('small').textContent = [r.title.trim() && r.place.trim(), r.client.trim(), shortDate(r.date), plural(photos(r).length)].filter(Boolean).join(', ');
    if (thumbs[i]) {
      const img = row.querySelector('img');
      img.src = URL.createObjectURL(thumbs[i]);
      img.hidden = false;
      listUrls.push(img.src);
    }
    return row;
  }));
  $('empty').hidden = hits.length > 0;
  $('empty').textContent = words.length ? 'Ingen rapporter passer til søgningen.' : 'Her kommer dine rapporter. Lav en ny for hver opgave.';
}
$('search').addEventListener('input', () => drawList());

$('create').addEventListener('click', async () => {
  const report = store.newReport();
  try {
    await store.saveReport(report);
    location.hash = report.id;
  } catch (err) {
    storageFailed(err);
  }
});

/* Skift mellem oversigt og rapport. Adressen styrer, så tilbageknappen virker. */

let turn = 0;
async function route() {
  const mine = ++turn;
  const id = location.hash.slice(1);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  closeReport();
  try {
    await thumbWork;
    const report = id && await store.getReport(id);
    if (mine !== turn) return;
    if (id && !report) return location.replace('#');
    if (report) await openReport(report, mine);
    else await showList();
    if (mine !== turn) return;
  } catch (err) {
    storageFailed(err);
  }
  $('listView').hidden = !!rep;
  $('reportView').hidden = $('home').hidden = !rep;
  $('heading').textContent = rep ? 'Rapport' : DEFAULT_TITLE;
  scrollTo(0, 0);
  refresh();
}
addEventListener('hashchange', () => { hideToast(); route(); });

function closeReport() {
  rep?.items.forEach(({ url }) => url && URL.revokeObjectURL(url));
  rep = null;
  grid.replaceChildren();
}

// Billeder fra den første version af appen har ingen miniature.
async function makeThumb(item) {
  try {
    const thumb = await renderThumb(await store.getImage(item.id), item);
    await store.saveThumb(item.id, thumb);
    return thumb;
  } catch (err) {
    console.error(err);
  }
}

async function openReport(report, mine) {
  const thumbs = await store.getThumbs(report.items.map(({ id }) => id));
  for (const [i, item] of report.items.entries()) {
    if (isHeading(item)) continue;
    thumbs[i] ??= await makeThumb(item);
    if (mine !== turn) return;
  }
  rep = report;
  for (const [i, item] of report.items.entries()) {
    if (thumbs[i]) item.url = URL.createObjectURL(thumbs[i]);
    grid.append(addCard(item));
  }
  for (const input of document.querySelectorAll('[data-field]')) {
    if (input.type === 'checkbox') input.checked = report[input.dataset.field];
    else input.value = report[input.dataset.field];
  }
}

for (const input of document.querySelectorAll('[data-field]')) {
  input.addEventListener('input', () => {
    const { field } = input.dataset;
    rep[field] = input.type === 'checkbox' ? input.checked : field === 'perPage' ? Number(input.value) : input.value;
    if (field === 'author') {
      try { localStorage.setItem('author', input.value); } catch { /* privat browsing */ }
    }
    save();
  });
}

// Er rapporten ændret i et andet vindue, hentes den igen, så ændringerne ikke overskrives.
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !rep || busy) return;
  const open = rep;
  const stored = await store.getReport(open.id).catch(() => open);
  if (rep === open && !busy && (!stored || stored.updated > open.updated)) route();
});

/* Kort */

function addCard(item) {
  const card = $(isHeading(item) ? 'headingCard' : 'card').content.firstElementChild.cloneNode(true);
  item.card = card;
  if (item.url) card.querySelector('img').src = item.url;
  const text = card.querySelector('textarea, input');
  const field = isHeading(item) ? 'heading' : 'description';
  text.value = item[field];
  text.addEventListener('input', () => {
    item[field] = text.value;
    save();
  });
  if (item.taken) card.querySelector('.taken').textContent = `${shortDate(item.taken)} ${item.taken.slice(11, 16).replace(':', '.')}`;
  return card;
}

function refresh() {
  $('bar').hidden = !rep;
  if (!rep) return;
  let n = 0;
  rep.items.forEach((item, i) => {
    const { card } = item;
    const [, back, forward, remove] = card.querySelectorAll('.tool');
    back.disabled = i === 0;
    forward.disabled = i === rep.items.length - 1;
    if (isHeading(item)) return;
    n++;
    card.querySelector('.number').textContent = n;
    card.querySelector('.photo').ariaLabel = `Åbn og markér billede ${n}`;
    card.querySelector('textarea').ariaLabel = `Beskrivelse af billede ${n}`;
    back.ariaLabel = `Flyt billede ${n} tidligere`;
    forward.ariaLabel = `Flyt billede ${n} senere`;
    remove.ariaLabel = `Fjern billede ${n}`;
  });
  $('add').hidden = rep.items.length > 0;
  $('sort').hidden = photos(rep).filter((item) => item.taken).length < 2;
  if (!busy) $('count').textContent = n ? plural(n) : '';
  $('make').disabled = busy || n === 0;
}

function insert(item, index) {
  grid.insertBefore(addCard(item), rep.items[index]?.card ?? null);
  rep.items.splice(index, 0, item);
  refresh();
}

function move(item, to) {
  const from = rep.items.indexOf(item);
  if (to < 0 || to >= rep.items.length || to === from) return;
  rep.items.splice(from, 1);
  grid.insertBefore(item.card, rep.items[to]?.card ?? null);
  rep.items.splice(to, 0, item);
  refresh();
}

async function remove(item) {
  const report = rep;
  let files = [];
  if (!isHeading(item)) {
    try {
      const [image, [thumb]] = await Promise.all([store.getImage(item.id), store.getThumbs([item.id])]);
      files = [{ id: item.id, image, thumb }];
    } catch (err) { console.error(err); }
  }
  const index = report.items.indexOf(item);
  if (rep !== report || index < 0) return;
  report.items.splice(index, 1);
  item.card.remove();
  refresh();
  keep(store.removeImage(report, item.id));
  toast(isHeading(item) ? 'Overskriften er fjernet.' : 'Billedet er fjernet.', 'Fortryd', () => {
    if (rep !== report) return;
    insert(item, Math.min(index, report.items.length));
    keep(store.addImages(report, files));
  });
}

grid.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  const item = button && rep.items.find(({ card }) => card.contains(button));
  if (!item || busy) return;
  if (button.classList.contains('photo')) return edit(item);
  const { act } = button.dataset;
  if (act === 'remove') return remove(item);
  if (act !== 'back' && act !== 'forward') return;
  move(item, rep.items.indexOf(item) + (act === 'back' ? -1 : 1));
  save();
  item.card.scrollIntoView({ block: 'nearest' });
  if (!button.disabled) button.focus({ preventScroll: true });
});

$('addHeading').addEventListener('click', () => {
  const item = { id: store.newId(), heading: '' };
  insert(item, rep.items.length);
  save();
  item.card.querySelector('input').focus();
});

// Billeder sorteres inden for hver overskrift. Dem uden tid bliver stående sidst i deres gruppe.
$('sort').addEventListener('click', () => {
  const report = rep;
  const before = [...report.items];
  const groups = [[]];
  for (const item of before) isHeading(item) ? groups.push([item]) : groups.at(-1).push(item);
  const order = (items) => {
    report.items = items;
    grid.append(...items.map(({ card }) => card));
    refresh();
    save();
  };
  const rank = (item) => (isHeading(item) ? '' : item.taken ?? '~');
  const sorted = groups.flatMap((group) => group.sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0)));
  if (sorted.every((item, i) => item === before[i])) return toast('Billederne står allerede i tidsrækkefølge.');
  order(sorted);
  toast('Billederne er sorteret efter tid.', 'Fortryd', () => {
    if (rep === report && report.items.length === before.length && before.every((item) => report.items.includes(item))) order(before);
  });
});

$('deleteReport').addEventListener('click', async () => {
  if (!confirm(`Vil du slette rapporten med ${plural(photos(rep).length)}? Det kan ikke fortrydes.`)) return;
  try {
    await store.deleteReport(rep);
    location.hash = '';
  } catch (err) {
    storageFailed(err);
  }
});

/* Træk for at ændre rækkefølge. Pointer events virker både med finger og mus. */

grid.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip || e.button !== 0) return;
  const item = rep.items.find(({ card }) => card.contains(grip));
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
    const over = rep.items.find((other) => {
      if (other === item) return false;
      const r = other.card.getBoundingClientRect();
      // Kun den midterste del tæller, så kort af forskellig højde ikke hopper frem og tilbage.
      return x > r.left && x < r.right && y > r.top + r.height * 0.25 && y < r.bottom - r.height * 0.25;
    });
    if (over) move(item, rep.items.indexOf(over));
    frame = requestAnimationFrame(tick);
  };
  const end = () => {
    cancelAnimationFrame(frame);
    ended.abort();
    item.card.classList.remove('dragging');
    save();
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

/* Markeringer */

// Én miniature ad gangen, så den nyeste altid bliver gemt sidst.
let thumbWork = Promise.resolve();

async function edit(item) {
  const report = rep;
  try {
    const blob = await store.getImage(item.id);
    if (rep !== report) return;
    await openEditor({
      item, blob,
      number: photos(report).indexOf(item) + 1,
      onChange: () => {
        keep(store.saveReport(report));
        thumbWork = thumbWork.then(async () => {
          const thumb = await renderThumb(blob, item);
          await store.saveThumb(item.id, thumb);
          if (rep !== report) return;
          URL.revokeObjectURL(item.url);
          item.url = URL.createObjectURL(thumb);
          item.card.querySelector('img').src = item.url;
        }).catch((err) => console.error(err));
      },
    });
  } catch (err) {
    console.error(err);
    toast('Billedet kunne ikke åbnes.');
  }
}

/* Import */

async function importFiles(files) {
  if (busy || !rep || files.length === 0) return;
  const report = rep;
  const failed = [];
  let added = 0;
  setBusy(true);
  // Ét billede ad gangen, så hukommelsen på en telefon kan følge med.
  for (const [i, file] of files.entries()) {
    $('count').textContent = `${i + 1} af ${files.length}`;
    let item;
    try {
      const [{ image, thumb }, exif] = await Promise.all([importImage(file), readExif(file)]);
      if (rep !== report) break;
      item = { id: store.newId(), description: '', turn: 0, marks: [], ...exif, url: URL.createObjectURL(thumb) };
      insert(item, report.items.length);
      await store.addImages(report, [{ id: item.id, image, thumb }]);
      if (!added++) item.card.scrollIntoView({ block: 'center' });
    } catch (err) {
      console.error(file.name, err);
      if (item) { // billedet kunne læses, men ikke gemmes, og så vil de næste heller ikke kunne
        report.items.splice(report.items.indexOf(item), 1);
        item.card.remove();
        storageFailed(err);
        break;
      }
      failed.push(file.name);
    }
  }
  setBusy(false);
  if (failed.length) toast(`Kunne ikke læse ${failed.join(', ')}.${failed.some((n) => /\.hei[cf]$/i.test(n)) ? ' HEIC-billeder kan kun læses i Safari.' : ''}`);
}

function setBusy(on) {
  busy = on;
  for (const el of document.querySelectorAll('.picker, #actions button, #create, #backupAll, #restore')) el.disabled = on;
  $('bar').classList.toggle('busy', on);
  $('add').classList.toggle('busy', on);
  refresh();
}

for (const input of document.querySelectorAll('.picker')) {
  input.addEventListener('change', () => {
    const files = [...input.files];
    input.value = '';
    importFiles(files);
  });
}

/* PDF og sikkerhedskopi */

let file;

$('make').addEventListener('click', async () => {
  const button = $('make');
  const report = rep;
  setBusy(true);
  button.textContent = 'Laver PDF …';
  try {
    await thumbWork;
    const { buildPdf } = await import('./pdf.js');
    const blob = await buildPdf({
      report: { ...report, items: [...report.items] },
      getImage: store.getImage,
      onProgress: (n, total) => { button.textContent = `Laver PDF ${n}/${total}`; },
    });
    if (rep === report) showFile("PDF'en er klar", blob, `${fileName(report)}.pdf`);
  } catch (err) {
    console.error(err);
    toast("PDF'en kunne ikke laves. Prøv igen.");
  } finally {
    button.textContent = 'Lav PDF';
    setBusy(false);
  }
});

async function backup(button, load, name) {
  const label = button.textContent;
  const view = rep;
  setBusy(true);
  try {
    const { createBackup } = await import('./backup.js');
    const blob = await createBackup(await load(), (n, total) => { button.textContent = `Gemmer ${n}/${total}`; });
    if (rep === view) showFile('Sikkerhedskopien er klar', blob, `${name()}.zip`);
  } catch (err) {
    console.error(err);
    toast('Sikkerhedskopien kunne ikke laves.');
  } finally {
    button.textContent = label;
    setBusy(false);
  }
}
$('backupAll').addEventListener('click', () => backup($('backupAll'), store.listReports, () => `Fotodokumentation kopi ${today()}`));
$('backupOne').addEventListener('click', () => backup($('backupOne'), async () => [await store.getReport(rep.id)], () => `${fileName(rep)} kopi`));

$('restore').addEventListener('change', async () => {
  const [chosen] = $('restore').files;
  $('restore').value = '';
  if (!chosen) return;
  setBusy(true);
  try {
    const { restoreBackup } = await import('./backup.js');
    const n = await restoreBackup(chosen, (i, total) => toast(`Indlæser billede ${i} af ${total}`));
    toast(n === 1 ? 'Rapporten er indlæst.' : `${n} rapporter er indlæst.`);
  } catch (err) {
    console.error(err);
    toast(err.name === 'QuotaExceededError' ? 'Der er ikke plads på enheden.' : 'Filen kunne ikke indlæses. Vælg en sikkerhedskopi lavet i appen.');
  } finally {
    setBusy(false);
    if (!rep) showList().catch(storageFailed);
  }
});

function today() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}
const fileName = (r) => `${(r.title.trim() || DEFAULT_TITLE).replace(/[\\/:*?"<>|]+/g, '-')} ${r.date || today()}`;

function showFile(title, blob, name) {
  const link = $('download');
  if (link.href) URL.revokeObjectURL(link.href);
  file = new File([blob], name, { type: blob.type });
  link.href = URL.createObjectURL(file);
  link.download = name;
  const size = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 1 }).format(file.size / 1e6);
  $('doneTitle').textContent = title;
  $('doneInfo').textContent = `${name} (${size}\u00a0MB)`;
  // Deling kræver et nyt tryk, så telefoner får en dialog. På computer hentes filen med det samme.
  const canShare = matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [file] });
  $('share').hidden = !canShare;
  $('done').showModal();
  if (!canShare) link.click();
}

$('share').addEventListener('click', async () => {
  try {
    await navigator.share({ files: [file] });
    $('done').close();
  } catch (err) {
    if (err.name !== 'AbortError') toast('Deling virkede ikke. Brug Hent fil.');
  }
});

/* Dialoger og beskeder */

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') || (e.target === dialog && dialog.id === 'done')) dialog.close();
  });
}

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

const save = () => keep(store.saveReport(rep));
const keep = (promise) => promise.catch(storageFailed);

function storageFailed(err) {
  console.error(err);
  toast(err?.name === 'QuotaExceededError'
    ? 'Der er ikke plads på enheden. Slet en rapport, eller frigør plads.'
    : 'Kunne ikke gemme på enheden. Genindlæs siden, og prøv igen.');
}

/* Start */

store.whenBlocked(() => toast('Luk andre faner med appen, så den kan opdateres.'));
await route();
navigator.storage?.persist?.().catch(() => {});

if ('serviceWorker' in navigator) {
  let updating = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
  const offer = (worker) => {
    if (!worker || !navigator.serviceWorker.controller) return;
    toast('Der er en ny version af appen.', 'Opdater', () => {
      updating = true;
      worker.postMessage('skipWaiting');
    });
  };
  navigator.serviceWorker.register('sw.js').then((reg) => {
    offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker.addEventListener('statechange', () => { if (worker.state === 'installed') offer(worker); });
    });
  }).catch((err) => console.warn('Offline brug er slået fra', err));
}
