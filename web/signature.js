// Underskrift med finger, pen eller mus. Gemmes som streger, så den er skarp i PDF'en.
const dialog = document.getElementById('signer');
const canvas = dialog.querySelector('canvas');
const name = dialog.querySelector('#signName');
const ok = dialog.querySelector('#signSave');
let strokes = [];
let pointer;
let onSave;

export function openSigner(save) {
  onSave = save;
  strokes = [];
  name.value = '';
  dialog.showModal();
  const r = canvas.getBoundingClientRect();
  canvas.width = Math.round(r.width * 2);
  canvas.height = Math.round(r.height * 2);
  paint();
}

function paint() {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.lineWidth = 5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.strokeStyle = '#1f2023';
  for (const stroke of strokes) {
    ctx.beginPath();
    stroke.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x * canvas.width, y * canvas.width));
    if (stroke.length === 1) ctx.lineTo(stroke[0][0] * canvas.width + 0.1, stroke[0][1] * canvas.width);
    ctx.stroke();
  }
  ok.disabled = !name.value.trim() || !strokes.length;
}

// Begge mål er andele af bredden, så formen bevares.
function pointAt(e) {
  const r = canvas.getBoundingClientRect();
  const round = (v, max) => Math.round(Math.max(0, Math.min(max, v)) * 1e4) / 1e4;
  return [round((e.clientX - r.left) / r.width, 1), round((e.clientY - r.top) / r.width, r.height / r.width)];
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || pointer !== undefined) return;
  pointer = e.pointerId;
  canvas.setPointerCapture(pointer);
  strokes.push([pointAt(e)]);
  paint();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerId !== pointer) return;
  for (const ev of e.getCoalescedEvents?.() ?? [e]) strokes.at(-1).push(pointAt(ev));
  paint();
});
for (const type of ['pointerup', 'pointercancel']) {
  canvas.addEventListener(type, (e) => { if (e.pointerId === pointer) pointer = undefined; });
}
name.addEventListener('input', paint);
dialog.querySelector('#signClear').addEventListener('click', () => { strokes = []; paint(); });
ok.addEventListener('click', () => {
  onSave({ name: name.value.trim(), at: new Date().toISOString(), ratio: canvas.height / canvas.width, strokes, stale: false });
  dialog.close();
});
dialog.addEventListener('close', () => { pointer = undefined; });
