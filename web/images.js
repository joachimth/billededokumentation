// 2000 px giver ca. 270 dpi, når et billede fylder en hel side. Mindre felter skaleres ned i pdf.js.
export const MAX_SIDE = 2000;
const THUMB_SIDE = 720;
const QUALITY = 0.85;

// Canvas frigives med det samme, ellers holder Safari på hukommelsen.
const free = (canvas) => { canvas.width = canvas.height = 0; };

async function withImage(blob, use) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await use(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Tegner billedet skaleret og drejet (turn er antal kvarte omgange med uret).
export function rotated(img, turn, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = turn % 2 ? [h, w] : [w, h];
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#fff'; // gennemsigtige områder bliver hvide
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((turn * Math.PI) / 2);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

export async function toJpeg(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  free(canvas);
  if (!blob) throw new Error('Billedet kunne ikke komprimeres');
  return blob;
}

// Retter rotation fra kameraet og skalerer ned. Giver både det gemte billede og en miniature.
export const importImage = (file, maxSide = MAX_SIDE) => withImage(file, async (img) => ({
  image: await toJpeg(rotated(img, 0, maxSide)),
  thumb: await toJpeg(rotated(img, 0, THUMB_SIDE)),
}));

export const loadCanvas = (blob, turn, maxSide = MAX_SIDE) => withImage(blob, (img) => rotated(img, turn, maxSide));

// Billedet, som det skal se ud, med drejning og markeringer.
export async function render(blob, { turn = 0, marks = [] }, maxSide) {
  if (!turn && !marks.length && maxSide >= MAX_SIDE) return blob;
  const crop = cropOf(marks);
  const part = crop ? Math.max(crop[2], crop[3]) : 1;
  const canvas = await loadCanvas(blob, turn, Math.min(MAX_SIDE, Math.ceil(maxSide / part)));
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  marks.forEach((mark) => drawMark(ctx, mark, w, h));
  if (!crop) return toJpeg(canvas);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(crop[2] * w));
  out.height = Math.max(1, Math.round(crop[3] * h));
  out.getContext('2d', { alpha: false }).drawImage(canvas, -Math.round(crop[0] * w), -Math.round(crop[1] * h));
  free(canvas);
  return toJpeg(out);
}
export const renderThumb = (blob, item) => render(blob, item, THUMB_SIDE);

/* Markeringer. Punkter er andele af bredde og højde, så de passer i alle størrelser. */

export const TOOLS = ['arrow', 'ring', 'pen', 'text', 'hide', 'crop'];
export const COLORS = { red: '#e01b24', yellow: '#ffd60a', white: '#ffffff' };

// Den seneste beskæring gælder. Giver [x, y, bredde, højde] som andele.
export function cropOf(marks = []) {
  const crop = marks.findLast(({ tool }) => tool === 'crop');
  if (!crop || crop.points.length < 2) return null;
  const [[x1, y1], [x2, y2]] = crop.points;
  const box = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  return box[2] >= 0.02 && box[3] >= 0.02 ? box : null;
}

export function drawMark(ctx, { tool, color, points, text }, w, h) {
  if (tool === 'crop') return; // klippes i render()
  const size = Math.max(w, h);
  const line = size * 0.006;
  const ink = COLORS[color] ?? COLORS.red;
  const edge = color === 'red' ? '#ffffff' : '#1f2023';
  const [a, b = a] = points.length > 1 ? [points[0], points.at(-1)] : points;
  const [x1, y1, x2, y2] = [a[0] * w, a[1] * h, b[0] * w, b[1] * h];

  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';

  if (tool === 'hide') {
    ctx.fillStyle = '#1f2023'; // helt dækkende, så intet kan genskabes i PDF'en
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  } else if (tool === 'text') {
    let font = size * 0.035;
    const setFont = () => { ctx.font = `600 ${font}px system-ui, -apple-system, sans-serif`; };
    setFont();
    font *= Math.min(1, (w * 0.92) / ctx.measureText(text).width);
    setFont();
    const pad = font * 0.35;
    const width = ctx.measureText(text).width + 2 * pad;
    const height = font + 2 * pad;
    const x = Math.max(0, Math.min(w - width, x1 - width / 2));
    const y = Math.max(0, Math.min(h - height, y1 - height / 2));
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, width, height);
    ctx.fillStyle = edge;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + pad, y + height / 2);
  } else {
    const path = new Path2D();
    if (tool === 'arrow') {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = Math.min(size * 0.045, Math.hypot(x2 - x1, y2 - y1) * 0.6);
      path.moveTo(x1, y1);
      path.lineTo(x2, y2);
      for (const side of [-0.5, 0.5]) {
        path.moveTo(x2, y2);
        path.lineTo(x2 - head * Math.cos(angle + side), y2 - head * Math.sin(angle + side));
      }
    } else if (tool === 'ring') {
      path.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, 2 * Math.PI);
    } else {
      points.forEach(([x, y], i) => path[i ? 'lineTo' : 'moveTo'](x * w, y * h));
    }
    // Kant i modsat farve, så stregen ses på både lys og mørk baggrund.
    ctx.strokeStyle = edge;
    ctx.lineWidth = line * 1.9;
    ctx.stroke(path);
    ctx.strokeStyle = ink;
    ctx.lineWidth = line;
    ctx.stroke(path);
  }
  ctx.restore();
}

// Følger med, når billedet drejes en kvart omgang med uret.
export const turnMarks = (marks) => marks.map((m) => ({ ...m, points: m.points.map(([x, y]) => [1 - y, x]) }));

/* Nåle på plantegninger */

export const STATUS = {
  ok: { label: 'I orden', color: '#1e7d3c' },
  fix: { label: 'Mangel', color: '#ce202f' },
  fixed: { label: 'Udbedret', color: '#0068a8' },
};
export const PLAN_SIDE = 3000;

export function drawPin(ctx, [x, y], number, status, selected) {
  const { width: w, height: h } = ctx.canvas;
  const r = Math.max(w, h) * 0.018;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x * w, y * h, r, 0, 2 * Math.PI);
  ctx.fillStyle = STATUS[status]?.color ?? '#1f2023';
  ctx.fill();
  ctx.lineWidth = r * 0.22;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  if (selected) {
    ctx.beginPath();
    ctx.arc(x * w, y * h, r * 1.45, 0, 2 * Math.PI);
    ctx.strokeStyle = '#0077be';
    ctx.stroke();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${r * (number > 99 ? 0.9 : 1.15)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(number, x * w, y * h);
  ctx.restore();
}
