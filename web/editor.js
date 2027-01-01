// Billedvisning i fuld størrelse med markeringer.
import { drawMark, loadCanvas, turnMarks } from './images.js';

const dialog = document.getElementById('editor');
const canvas = dialog.querySelector('canvas');
const label = dialog.querySelector('#markText');
const $ = (name) => dialog.querySelector(`[data-edit="${name}"]`);

let session; // { item, blob, base, onChange }
let tool = 'arrow';
let color = 'red';
let drawing;

export async function openEditor({ item, number, blob, onChange }) {
  const base = await loadCanvas(blob, item.turn ?? 0);
  session = { item, blob, base, onChange };
  drawing = undefined;
  label.value = '';
  canvas.setAttribute('aria-label', item.description || `Billede ${number}`);
  dialog.querySelector('h2').textContent = `Billede ${number}`;
  paint();
  dialog.showModal();
}

function paint() {
  const { base, item } = session;
  if (canvas.width !== base.width) canvas.width = base.width;
  if (canvas.height !== base.height) canvas.height = base.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(base, 0, 0);
  for (const mark of [...(item.marks ?? []), ...(drawing ? [drawing] : [])]) drawMark(ctx, mark, canvas.width, canvas.height);
  $('undo').disabled = !item.marks?.length;
  for (const b of dialog.querySelectorAll('[data-tool]')) b.ariaPressed = String(b.dataset.tool === tool);
  for (const b of dialog.querySelectorAll('[data-color]')) b.ariaPressed = String(b.dataset.color === color);
  label.hidden = tool !== 'text';
}

function commit() {
  paint();
  session.onChange(session.item, session.blob);
}

function pointAt(e) {
  const r = canvas.getBoundingClientRect();
  const clamp = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1e4) / 1e4;
  return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
}

let pointer;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (pointer !== undefined) { // to fingre zoomer i stedet for at tegne
    drawing = undefined;
    paint();
    return;
  }
  pointer = e.pointerId;
  canvas.setPointerCapture(pointer);
  drawing = { tool, color, points: [pointAt(e)], ...(tool === 'text' && { text: label.value.trim() }) };
  if (tool === 'text' && !drawing.text) drawing = undefined;
  paint();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointer || !drawing) return;
  const point = pointAt(e);
  if (tool === 'text') drawing.points = [point];
  else if (tool === 'pen') drawing.points.push(point);
  else drawing.points = [drawing.points[0], point];
  paint();
});
canvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== pointer) return;
  pointer = undefined;
  const mark = drawing;
  drawing = undefined;
  if (!mark) {
    if (tool === 'text') label.focus(); // der mangler en tekst at sætte
    return;
  }
  const r = canvas.getBoundingClientRect();
  const [x0, y0] = mark.points[0];
  const moved = mark.points.some(([x, y]) => Math.hypot((x - x0) * r.width, (y - y0) * r.height) > 8);
  if (mark.tool !== 'text' && !moved) return paint(); // et enkelt tryk er ikke en markering
  session.item.marks = [...(session.item.marks ?? []), mark];
  if (mark.tool === 'text') label.value = '';
  commit();
});
canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== pointer) return;
  pointer = undefined;
  drawing = undefined;
  if (session) paint();
});

dialog.addEventListener('click', async (e) => {
  const button = e.target.closest('button');
  if (!button || !session) return;
  if (button.dataset.tool) {
    tool = button.dataset.tool;
    paint();
    if (tool === 'text') label.focus();
  } else if (button.dataset.color) {
    color = button.dataset.color;
    paint();
  } else if (button.dataset.edit === 'undo') {
    session.item.marks = session.item.marks.slice(0, -1);
    commit();
  } else if (button.dataset.edit === 'turn') {
    button.disabled = true;
    const current = session;
    const turn = ((current.item.turn ?? 0) + 1) % 4;
    try {
      const base = await loadCanvas(current.blob, turn);
      if (session !== current) return;
      current.base.width = 0;
      current.base = base;
      current.item.turn = turn;
      current.item.marks = turnMarks(current.item.marks ?? []);
      commit();
    } finally {
      button.disabled = false;
    }
  }
});

label.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') label.blur(); // tastaturet væk, så billedet kan ses
});

dialog.addEventListener('close', () => {
  if (session) session.base.width = session.base.height = 0;
  canvas.width = canvas.height = 0;
  session = drawing = pointer = undefined;
});
