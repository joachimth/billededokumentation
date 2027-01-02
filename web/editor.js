// Billedvisning i fuld størrelse med markeringer.
import { cropOf, drawMark, loadCanvas, turnMarks } from './images.js';

const dialog = document.getElementById('editor');
const canvas = dialog.querySelector('canvas');
const label = dialog.querySelector('#markText');
const $ = (name) => dialog.querySelector(`[data-edit="${name}"]`);

let session; // { item, blob, base, onChange, past }
let tool = 'arrow';
let color = 'red';
let drawing; // markering under tegning
let picked = -1; // valgt markering
let grab; // { from, points } mens en markering flyttes

export async function openEditor({ item, number, blob, onChange }) {
  const base = await loadCanvas(blob, item.turn ?? 0);
  session = { item, blob, base, onChange, past: [] };
  item.marks ??= [];
  drawing = grab = undefined;
  picked = -1;
  if (tool === 'move' || tool === 'crop') tool = 'arrow';
  label.value = '';
  canvas.setAttribute('aria-label', item.description || `Billede ${number}`);
  dialog.querySelector('h2').textContent = `Billede ${number}`;
  paint();
  dialog.showModal();
}

function paint() {
  const { base, item } = session;
  const { width: w, height: h } = base;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(base, 0, 0);
  const marks = drawing ? [...item.marks, drawing] : item.marks;
  marks.forEach((mark) => drawMark(ctx, mark, w, h));

  const crop = cropOf(marks);
  if (crop) {
    const [x, y, cw, ch] = [crop[0] * w, crop[1] * h, crop[2] * w, crop[3] * h];
    ctx.fillStyle = 'rgb(23 24 26 / .72)';
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.rect(x, y, cw, ch);
    ctx.fill('evenodd');
  }
  if (item.marks[picked]) {
    const [x1, y1, x2, y2] = bounds(item.marks[picked], w, h);
    const line = Math.max(w, h) * 0.003;
    ctx.lineWidth = line;
    ctx.setLineDash([line * 4, line * 3]);
    ctx.strokeStyle = '#4db2ff';
    ctx.strokeRect(x1 - line * 5, y1 - line * 5, x2 - x1 + line * 10, y2 - y1 + line * 10);
    ctx.setLineDash([]);
  }

  $('undo').disabled = !item.marks.length && !session.past.length;
  $('delete').hidden = picked < 0;
  for (const b of dialog.querySelectorAll('[data-tool]')) b.ariaPressed = String(b.dataset.tool === tool);
  for (const b of dialog.querySelectorAll('[data-color]')) b.ariaPressed = String(b.dataset.color === color);
  label.hidden = tool !== 'text';
  $('hint').textContent = { move: 'Tryk på en markering for at flytte eller slette den.', crop: 'Træk en ramme om det, der skal med.' }[tool] ?? '';
}

function change(marks, { remember = true } = {}) {
  if (remember) session.past.push(session.item.marks);
  session.item.marks = marks;
  paint();
  session.onChange(session.item, session.blob);
}

/* Valg af markering */

function bounds(mark, w, h) {
  const xs = mark.points.map(([x]) => x * w);
  const ys = mark.points.map(([, y]) => y * h);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (mark.tool !== 'text') return box;
  const size = Math.max(w, h) * 0.03;
  const half = (mark.text.length * size) / 3 + size / 2;
  return [box[0] - half, box[1] - size, box[0] + half, box[1] + size];
}

function distance([px, py], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

function markAt([x, y]) {
  const { width: w, height: h } = canvas;
  const near = Math.max(w, h) * 0.03;
  const p = [x * w, y * h];
  return session.item.marks.findLastIndex((mark) => {
    if (mark.tool === 'crop') return false;
    const points = mark.points.map(([a, b]) => [a * w, b * h]);
    if (mark.tool === 'arrow' || mark.tool === 'pen') {
      return points.some((point, i) => distance(p, points[Math.max(0, i - 1)], point) < near);
    }
    const [x1, y1, x2, y2] = bounds(mark, w, h);
    return p[0] > x1 - near && p[0] < x2 + near && p[1] > y1 - near && p[1] < y2 + near;
  });
}

function shifted(points, dx, dy) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const mx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
  const my = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
  return points.map(([x, y]) => [round(x + mx), round(y + my)]);
}

/* Tegning */

const round = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1e4) / 1e4;
function pointAt(e) {
  const r = canvas.getBoundingClientRect();
  return [round((e.clientX - r.left) / r.width), round((e.clientY - r.top) / r.height)];
}

let pointer;
function cancel() {
  if (grab && session) session.item.marks = session.past.pop();
  drawing = grab = undefined;
  if (session) paint();
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (pointer !== undefined) return cancel(); // to fingre zoomer i stedet for at tegne
  pointer = e.pointerId;
  canvas.setPointerCapture(pointer);
  const point = pointAt(e);
  if (tool === 'move') {
    picked = markAt(point);
    if (picked >= 0) {
      grab = { from: point, points: session.item.marks[picked].points, moved: false };
      session.past.push(session.item.marks);
    }
  } else {
    drawing = { tool, color, points: [point], ...(tool === 'text' && { text: label.value.trim() }) };
    if (tool === 'text' && !drawing.text) drawing = undefined;
  }
  paint();
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointer) return;
  const point = pointAt(e);
  if (grab) {
    grab.moved = true;
    const points = shifted(grab.points, point[0] - grab.from[0], point[1] - grab.from[1]);
    session.item.marks = session.item.marks.map((mark, i) => (i === picked ? { ...mark, points } : mark));
  } else if (drawing) {
    if (tool === 'text') drawing.points = [point];
    else if (tool === 'pen') drawing.points.push(point);
    else drawing.points = [drawing.points[0], point];
  } else return;
  paint();
});

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== pointer) return;
  pointer = undefined;
  if (grab) {
    if (grab.moved) change(session.item.marks, { remember: false });
    else session.past.pop();
    grab = undefined;
    return;
  }
  const mark = drawing;
  drawing = undefined;
  if (!mark) {
    if (tool === 'text') label.focus(); // der mangler en tekst at sætte
    return;
  }
  const r = canvas.getBoundingClientRect();
  const [x0, y0] = mark.points[0];
  const moved = mark.points.some(([x, y]) => Math.hypot((x - x0) * r.width, (y - y0) * r.height) > 8);
  if ((mark.tool !== 'text' && !moved) || (mark.tool === 'crop' && !cropOf([mark]))) return paint(); // et enkelt tryk er ikke en markering
  if (mark.tool === 'text') label.value = '';
  change([...session.item.marks.filter((m) => mark.tool !== 'crop' || m.tool !== 'crop'), mark]);
});

canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== pointer) return;
  pointer = undefined;
  cancel();
});

dialog.addEventListener('click', async (e) => {
  const button = e.target.closest('button');
  if (!button || !session) return;
  const { item, past } = session;
  if (button.dataset.tool) {
    tool = button.dataset.tool;
    picked = -1;
    paint();
    if (tool === 'text') label.focus();
  } else if (button.dataset.color) {
    color = button.dataset.color;
    if (item.marks[picked]) change(item.marks.map((mark, i) => (i === picked ? { ...mark, color } : mark)));
    else paint();
  } else if (button.dataset.edit === 'undo') {
    picked = -1;
    change(past.pop() ?? item.marks.slice(0, -1), { remember: false });
  } else if (button.dataset.edit === 'delete') {
    const marks = item.marks.filter((_, i) => i !== picked);
    picked = -1;
    change(marks);
  } else if (button.dataset.edit === 'turn') {
    button.disabled = true;
    const current = session;
    const turn = ((item.turn ?? 0) + 1) % 4;
    try {
      const base = await loadCanvas(current.blob, turn);
      if (session !== current) return;
      current.base.width = 0;
      current.base = base;
      item.turn = turn;
      current.past = current.past.map(turnMarks);
      change(turnMarks(item.marks), { remember: false });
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
  session = drawing = grab = pointer = undefined;
});
