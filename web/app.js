import { importImage, renderThumb } from './images.js';
import { readExif } from './exif.js';
import { openEditor } from './editor.js';
import { importPlan, openPlan } from './plans.js';
import { openSigner } from './signature.js';
import * as store from './store.js';
import { isHeading, isPhoto, isWanted, photosOf } from './store.js';

const $ = (id) => document.getElementById(id);
const grid = $('grid');
const DEFAULT_TITLE = 'Fotodokumentation';

let rep = null; // den åbne rapport. Elementerne har også card og url, som ikke gemmes.
let busy = false;

const fieldOf = (item) => (isHeading(item) ? 'heading' : isWanted(item) ? 'wanted' : 'description');
const plural = (n) => (n === 1 ? '1 billede' : `${n} billeder`);
const countOf = (n, one, many) => n && `${n} ${n === 1 ? one : many}`;
const shortDate = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

/* Oversigt */

let all = [];
let listUrls = [];

async function showList() {
  all = await store.listReports();
  // En rapport, der aldrig blev til noget, skal ikke fylde i listen.
  const unused = all.filter((r) => !r.items.length && !r.plans.length && !r.signature && !['title', 'place', 'client', 'caseNo', 'notes'].some((f) => r[f].trim()));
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
    const text = [r.title, r.place, r.client, r.caseNo, r.notes, ...r.items.map((i) => i[fieldOf(i)])].join(' ').toLocaleLowerCase('da');
    return words.every((word) => text.includes(word));
  });
  const first = hits.map((r) => photosOf(r)[0]?.id);
  const thumbs = await store.getThumbs(first.map((id) => id ?? ''));
  for (const [i, r] of hits.entries()) if (first[i]) thumbs[i] ??= await makeThumb(photosOf(r)[0]);
  listUrls.forEach((url) => URL.revokeObjectURL(url));
  listUrls = [];
  $('reports').replaceChildren(...hits.map((r, i) => {
    const row = $('reportRow').content.firstElementChild.cloneNode(true);
    row.querySelector('a').href = `#${r.id}`;
    row.querySelector('strong').textContent = r.title.trim() || r.place.trim() || DEFAULT_TITLE;
    row.querySelector('small').textContent = [r.title.trim() && r.place.trim(), r.client.trim(), shortDate(r.date), plural(photosOf(r).length), countOf(r.items.filter(({ status }) => status === 'fix').length, 'åben mangel', 'åbne mangler'), countOf(r.items.filter(isWanted).length, 'planlagt billede', 'planlagte billeder')].filter(Boolean).join(', ');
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
  planUrls.forEach((url) => URL.revokeObjectURL(url));
  planUrls = [];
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
    if (!isPhoto(item)) continue;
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
  drawSignature();
  await drawPlans();
  await loadPhrases();
}

for (const input of document.querySelectorAll('[data-field]')) {
  input.addEventListener('input', () => {
    const { field } = input.dataset;
    rep[field] = input.type === 'checkbox' ? input.checked : field === 'perPage' ? Number(input.value) : input.value;
    if (field === 'author') {
      try { localStorage.setItem('author', input.value); } catch { /* privat browsing */ }
    }
    save({ content: !['perPage', 'editable', 'showTime', 'showGps'].includes(field) });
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
  const card = $(isHeading(item) ? 'headingCard' : isWanted(item) ? 'wantedCard' : 'card').content.firstElementChild.cloneNode(true);
  item.card = card;
  if (item.url) card.querySelector('img').src = item.url;
  const text = card.querySelector('textarea, input[type=text]');
  const field = fieldOf(item);
  text.value = item[field];
  text.addEventListener('input', () => {
    item[field] = text.value;
    save();
  });
  if (isPhoto(item)) {
    const taken = item.taken && `${shortDate(item.taken)} ${item.taken.slice(11, 16).replace(':', '.')}`;
    card.querySelector('.taken').textContent = [item.after && 'Efter', taken].filter(Boolean).join(', ');
    const status = card.querySelector('select');
    status.value = item.status ?? '';
    status.addEventListener('change', () => {
      item.status = status.value;
      refresh();
      save();
    });
  }
  return card;
}

function refresh() {
  $('bar').hidden = !rep;
  if (!rep) return;
  let n = 0;
  rep.items.forEach((item, i) => {
    const { card } = item;
    const [back, forward, remove] = ['back', 'forward', 'remove'].map((act) => card.querySelector(`[data-act="${act}"]`));
    back.disabled = i === 0;
    forward.disabled = i === rep.items.length - 1;
    if (isWanted(item)) card.querySelector('.picker').ariaLabel = `Tag billedet: ${item.wanted || 'uden tekst'}`;
    if (!isPhoto(item)) return;
    n++;
    card.querySelector('.number').textContent = n;
    card.querySelector('.photo').ariaLabel = `Åbn og markér billede ${n}`;
    card.querySelector('textarea').ariaLabel = `Beskrivelse af billede ${n}`;
    back.ariaLabel = `Flyt billede ${n} tidligere`;
    forward.ariaLabel = `Flyt billede ${n} senere`;
    remove.ariaLabel = `Fjern billede ${n}`;
    card.dataset.status = item.status ?? '';
    card.querySelector('select').ariaLabel = `Status for billede ${n}`;
    card.querySelector('label[data-act=after]').hidden = item.status !== 'fix';
    const pin = card.querySelector('[data-act=pin]');
    pin.hidden = !rep.plans.length;
    pin.textContent = item.pin ? 'Vis på plan' : 'Sæt på plan';
  });
  $('add').hidden = rep.items.length > 0;
  $('sort').hidden = photosOf(rep).filter((item) => item.taken).length < 2;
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
  if (isPhoto(item)) {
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
  changed();
  keep(store.removeImage(report, item.id));
  toast(isHeading(item) ? 'Overskriften er fjernet.' : isWanted(item) ? 'Det planlagte billede er fjernet.' : 'Billedet er fjernet.', 'Fortryd', () => {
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
  if (act === 'pin') return showPlan(rep.plans.find(({ id }) => id === item.pin?.plan) ?? rep.plans[0], item);
  if (act !== 'back' && act !== 'forward') return;
  move(item, rep.items.indexOf(item) + (act === 'back' ? -1 : 1));
  save();
  item.card.scrollIntoView({ block: 'nearest' });
  if (!button.disabled) button.focus({ preventScroll: true });
});

function append(item) {
  insert({ id: store.newId(), ...item }, rep.items.length);
  save();
  rep.items.at(-1).card.querySelector('input[type=text]').focus();
}
$('addHeading').addEventListener('click', () => append({ heading: '' }));
$('addWanted').addEventListener('click', () => append({ wanted: '' }));

// Billeder sorteres inden for hver overskrift. Planlagte billeder og dem uden tid bliver stående sidst i deres gruppe.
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
  if (!confirm(`Vil du slette rapporten med ${plural(photosOf(rep).length)}? Det kan ikke fortrydes.`)) return;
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
      number: photosOf(report).indexOf(item) + 1,
      onChange: () => {
        changed();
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

/* Plantegninger */

let planUrls = [];

async function drawPlans() {
  const report = rep;
  const thumbs = await store.getThumbs(report.plans.map(({ id }) => id));
  if (rep !== report) return;
  planUrls.forEach((url) => URL.revokeObjectURL(url));
  planUrls = [];
  $('plansHelp').hidden = report.plans.length > 0;
  $('plans').replaceChildren(...report.plans.map((plan, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    const img = new Image();
    if (thumbs[i]) {
      img.src = URL.createObjectURL(thumbs[i]);
      planUrls.push(img.src);
    }
    img.alt = '';
    const count = photosOf(report).filter(({ pin }) => pin?.plan === plan.id).length;
    const text = document.createElement('span');
    text.textContent = `${plan.name.trim() || 'Plantegning'}, ${countOf(count, 'nål', 'nåle') || 'ingen nåle'}`;
    button.append(img, text);
    button.addEventListener('click', () => { if (!busy) showPlan(plan); });
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
}

let shownPlan;
async function showPlan(plan, item) {
  const report = rep;
  try {
    const blob = await store.getImage(plan.id);
    if (rep !== report) return;
    shownPlan = plan;
    await openPlan({ report, plan, blob, item, onChange: () => { refresh(); save(); } });
  } catch (err) {
    console.error(err);
    toast('Tegningen kunne ikke åbnes.');
  }
}
$('planner').addEventListener('close', () => { if (rep) drawPlans().catch(storageFailed); });

$('planFile').addEventListener('change', async () => {
  const [chosen] = $('planFile').files;
  $('planFile').value = '';
  if (!chosen || busy) return;
  const report = rep;
  setBusy(true);
  $('count').textContent = 'Klargør tegning';
  let plans;
  try {
    plans = await importPlan(chosen);
  } catch (err) {
    console.error(err);
    toast(err.name === 'PasswordException' ? 'Tegningen er låst med adgangskode.' : 'Tegningen kunne ikke læses. Prøv med et skærmbillede af den.');
  }
  let saved = false;
  if (plans && rep === report) {
    const added = plans.map(({ name, image, thumb }) => ({ id: store.newId(), name, image, thumb }));
    const before = report.plans;
    report.plans = [...before, ...added.map(({ id, name }) => ({ id, name }))];
    changed();
    try {
      await store.addImages(report, added);
      await drawPlans();
      saved = true;
      if (plans.skipped) toast(`Kun de første ${plans.length} sider er taget med.`);
    } catch (err) {
      report.plans = before;
      storageFailed(err);
    }
  }
  setBusy(false);
  if (saved && rep === report) showPlan(report.plans.at(-plans.length));
});

$('deletePlan').addEventListener('click', () => {
  if (!confirm('Vil du slette tegningen og dens nåle? Billederne bliver i rapporten.')) return;
  const { id } = shownPlan;
  rep.plans = rep.plans.filter((plan) => plan.id !== id);
  for (const item of rep.items) if (item.pin?.plan === id) item.pin = null;
  changed();
  keep(store.removeImage(rep, id));
  refresh();
  $('planner').close();
});

/* Underskrift */

function drawSignature() {
  const { signature } = rep;
  $('sign').textContent = signature ? 'Underskriv igen' : 'Underskriv';
  $('unsign').hidden = !signature;
  $('signInfo').textContent = !signature
    ? 'Lad for eksempel kunden skrive under på skærmen. Underskriften kommer på forsiden.'
    : `${signature.name} skrev under ${new Intl.DateTimeFormat('da-DK', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(signature.at))}.${signature.stale ? ' Rapporten er ændret siden, og det kommer til at stå i PDF\'en.' : ''}`;
}
$('sign').addEventListener('click', () => {
  const report = rep;
  openSigner((signature) => {
    if (rep !== report) return;
    rep.signature = signature;
    drawSignature();
    save({ content: false });
  });
});
$('unsign').addEventListener('click', () => {
  const report = rep;
  const before = report.signature;
  const set = (signature) => { report.signature = signature; drawSignature(); save({ content: false }); };
  set(null);
  toast('Underskriften er fjernet.', 'Fortryd', () => {
    if (rep !== report) return;
    set({ ...before, stale: true }); // der kan være rettet i mellemtiden
  });
});

// En underskrift gælder kun det, der stod i rapporten, da den blev sat.
function changed() {
  if (!rep?.signature || rep.signature.stale) return;
  rep.signature.stale = true;
  drawSignature();
}

/* Skabelon: samme overskrifter, og hvert billede bliver til et planlagt billede. */

$('template').addEventListener('click', async () => {
  const { perPage, editable, showTime, showGps, title, items } = rep;
  const report = {
    ...store.newReport(), perPage, editable, showTime, showGps, title,
    items: items.filter((item) => !item.after).map((item) => (isHeading(item)
      ? { id: store.newId(), heading: item.heading }
      : { id: store.newId(), wanted: item[fieldOf(item)] })),
  };
  try {
    await store.saveReport(report);
    addEventListener('hashchange', () => toast('Ny rapport er lavet ud fra skabelonen.'), { once: true });
    location.hash = report.id;
  } catch (err) {
    storageFailed(err);
  }
});

/* Forslag til beskrivelser ud fra det, der er skrevet før */

let phrases = [];
const chips = document.createElement('div');
chips.className = 'chips';

async function loadPhrases() {
  const counts = new Map();
  for (const report of await store.listReports()) {
    for (const item of report.items) {
      const text = item.description?.trim();
      if (text && text.length <= 80 && !text.includes('\n')) counts.set(text, (counts.get(text) ?? 0) + 1);
    }
  }
  phrases = [...counts].sort((a, b) => b[1] - a[1]).map(([text]) => text);
}

function suggest(area) {
  const typed = area.value.trim().toLocaleLowerCase('da');
  const hits = phrases.filter((text) => {
    const low = text.toLocaleLowerCase('da');
    return low !== typed && low.includes(typed);
  }).slice(0, 4);
  chips.replaceChildren(...hits.map((text) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = text;
    chip.addEventListener('pointerdown', (e) => e.preventDefault()); // tastaturet bliver åbent
    chip.addEventListener('click', () => {
      area.value = text;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      chips.replaceChildren();
    });
    return chip;
  }));
  if (chips.previousElementSibling !== area) area.after(chips);
}
for (const type of ['focusin', 'input']) {
  grid.addEventListener(type, (e) => { if (e.target.matches('textarea')) suggest(e.target); });
}

/* Import */

// source er det kort, billedet blev taget fra: et planlagt billede, der udfyldes, eller en mangel, der er udbedret.
async function importFiles(files, source) {
  if (busy || !rep || files.length === 0) return;
  const report = rep;
  const failed = [];
  let added = 0;
  setBusy(true);
  // Ét billede ad gangen, så hukommelsen på en telefon kan følge med.
  for (const [i, file] of files.entries()) {
    $('count').textContent = `${i + 1} af ${files.length}`;
    let item;
    let undo;
    try {
      const [{ image, thumb }, exif] = await Promise.all([importImage(file), readExif(file)]);
      if (rep !== report) break;
      item = { id: store.newId(), description: '', status: '', turn: 0, marks: [], ...exif, url: URL.createObjectURL(thumb) };
      undo = place(item, added ? undefined : source);
      changed();
      await store.addImages(report, [{ id: item.id, image, thumb }]);
      if (!added++) item.card.scrollIntoView({ block: 'center' });
    } catch (err) {
      console.error(file.name, err);
      if (undo) { // billedet kunne læses, men ikke gemmes, og så vil de næste heller ikke kunne
        if (rep === report) undo();
        storageFailed(err);
        break;
      }
      failed.push(file.name);
    }
  }
  setBusy(false);
  if (failed.length) toast(`Kunne ikke læse ${failed.join(', ')}.${failed.some((n) => /\.hei[cf]$/i.test(n)) ? ' HEIC-billeder kan kun læses i Safari.' : ''}`);
}

// Sætter et nyt billede ind og giver en funktion, der fører rapporten tilbage.
function place(item, source) {
  const take = (it) => { rep.items.splice(rep.items.indexOf(it), 1); it.card.remove(); };
  const at = rep.items.indexOf(source);
  if (at < 0) {
    insert(item, rep.items.length);
    return () => { take(item); refresh(); };
  }
  if (isWanted(source)) {
    item.description = source.wanted;
    take(source);
    insert(item, at);
    return () => { take(item); insert(source, at); };
  }
  item.after = true;
  item.description = source.description;
  // Lidt ved siden af, så begge numre kan ses på tegningen.
  item.pin = source.pin && { ...source.pin, x: source.pin.x + (source.pin.x < 0.9 ? 0.04 : -0.04) };
  const setStatus = (status) => { source.status = source.card.querySelector('select').value = status; };
  setStatus('fixed');
  insert(item, at + 1);
  return () => { take(item); setStatus('fix'); refresh(); };
}

function setBusy(on) {
  busy = on;
  for (const el of document.querySelectorAll('.lockable')) el.disabled = on;
  $('bar').classList.toggle('busy', on);
  $('add').classList.toggle('busy', on);
  refresh();
}

document.addEventListener('change', (e) => {
  const input = e.target;
  if (!input.matches('.picker')) return;
  const files = [...input.files];
  input.value = '';
  importFiles(files, rep?.items.find(({ card }) => card.contains(input)));
});

// Filer kan slippes overalt på siden, når en rapport er åben.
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
    const missing = report.items.filter(isWanted).length;
    if (rep === report) showFile("PDF'en er klar", blob, `${fileName(report)}.pdf`, missing && `${countOf(missing, 'planlagt billede er', 'planlagte billeder er')} ikke taget endnu og er ikke med.`);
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

function showFile(title, blob, name, note) {
  $('doneNote').hidden = !note;
  $('doneNote').textContent = note || '';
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

function save({ content = true } = {}) {
  if (content) changed();
  return keep(store.saveReport(rep));
}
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
