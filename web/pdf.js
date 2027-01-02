import { PDFDocument, LineCapStyle, PDFName, StandardFonts, TextAlignment, layoutMultilineText, rgb } from './vendor/pdf-lib.esm.min.js';
import { STATUS, render } from './images.js';
import { renderPlan } from './plans.js';
import { isHeading, isPhoto, photosOf } from './store.js';

// Mål i punkter (1/72 tomme), A4.
const PAGE = [595.28, 841.89];
const [W, H] = PAGE;
const MARGIN = 36;
const TOP = H - 66;
const BOTTOM = 40;
const GAP = 16;
const HEADING = 26;
const META = 16; // linjen med nummer og tid
const DPI = 300;
const LAYOUTS = {
  1: { columns: 1, rows: 1, field: 90 },
  2: { columns: 1, rows: 2, field: 62 },
  4: { columns: 2, rows: 2, field: 70 },
  6: { columns: 2, rows: 3, field: 46 },
};
const FIELD_SIZES = [10, 9, 8, 7, 6, 5, 4];
const INK = rgb(0.12, 0.125, 0.14);
const MUTED = rgb(0.38, 0.4, 0.42);
const LINE = rgb(0.78, 0.78, 0.76);
const DEFECTS_PER_PAGE = 26;
const hex = (value) => rgb(...[1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255));

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

export const formatDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('da-DK', { dateStyle: 'long' }).format(new Date(y, m - 1, d));
};
export const formatTaken = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)} kl. ${iso.slice(11, 16).replace(':', '.')}`;

// Fordeler billeder på sider. En overskrift begynder altid en ny række og følger sit første billede.
export function paginate(items, { columns, rows }) {
  const pages = [];
  let pending = [];
  let row;
  let number = 0;
  for (const item of items) {
    if (isHeading(item)) {
      if (item.heading.trim()) pending.push(oneLine(item.heading));
      continue;
    }
    if (!isPhoto(item)) continue; // planlagte billeder, der ikke er taget
    if (!row || row.cells.length === columns || pending.length) {
      if (!pages.length || pages.at(-1).length === rows) pages.push([]);
      row = { headings: pending, cells: [] };
      pages.at(-1).push(row);
      pending = [];
    }
    row.cells.push({ item, number: ++number });
  }
  return pages;
}

export async function buildPdf({ report, getImage, onProgress = () => {} }) {
  const title = oneLine(report.title) || 'Fotodokumentation';
  const layout = LAYOUTS[report.perPage] ?? LAYOUTS[4];
  const pages = paginate(report.items, layout);
  const photos = photosOf(report);
  const defects = photos.filter(({ status }) => status === 'fix' || status === 'fixed');
  const plans = report.plans.filter(({ id }) => photos.some(({ pin }) => pin?.plan === id));
  const defectPages = Math.ceil(defects.length / DEFECTS_PER_PAGE);
  const firstPhotoPage = 2 + defectPages + plans.length;
  const pageCount = firstPhotoPage - 1 + pages.length;
  const { signature } = report;
  const editable = report.editable && !signature; // en underskrevet rapport skal ikke kunne rettes
  const total = pages.flat().reduce((n, row) => n + row.cells.length, 0);

  const doc = await PDFDocument.create();
  doc.setTitle(title, { showInWindowTitleBar: true });
  doc.setAuthor(report.author);
  doc.setLanguage('da');

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(await fetchBytes('./logo.png'));

  // Standardskrifterne mangler bl.a. Ω. Den fulde skrift er stor, så den hentes kun ved behov.
  let unicode;
  const fontFor = async (text, preferred) => {
    if (canEncode(preferred, text)) return preferred;
    unicode ??= loadUnicodeFont(doc);
    return unicode;
  };
  // Skriver én linje og gør skriften mindre, hvis den ellers ikke kan være der.
  const line = async (page, text, { x, y, size, width, font: preferred = regular, color = INK, align = 'left' }) => {
    const font = await fontFor(text, preferred);
    const fitted = Math.min(size, (size * width) / font.widthOfTextAtSize(text, size));
    const used = font.widthOfTextAtSize(text, fitted);
    page.drawText(text, { x: align === 'right' ? x + width - used : x, y, size: fitted, font, color });
  };
  const paragraph = async (page, text, box, sizes) => {
    const font = await fontFor(text, regular);
    const size = fitSize(text, font, box, sizes);
    const { lines } = layoutText(text, font, size, box);
    for (const l of lines) page.drawText(l.text, { x: l.x, y: l.y, size, font, color: INK });
  };

  const addPage = async () => {
    const page = doc.addPage(PAGE);
    page.drawImage(logo, { x: MARGIN, y: H - 46, width: 80, height: (80 * logo.height) / logo.width });
    await line(page, title, { x: MARGIN + 92, y: H - 39, size: 11, width: W - 2 * MARGIN - 92, font: bold });
    await line(page, `Side ${doc.getPageCount()} af ${pageCount}`, { x: MARGIN, y: 18, size: 9, width: W - 2 * MARGIN, color: MUTED, align: 'right' });
    if (report.caseNo.trim()) await line(page, `Sag ${oneLine(report.caseNo)}`, { x: MARGIN, y: 18, size: 9, width: 300, color: MUTED });
    return page;
  };

  await drawCover();
  await drawDefects();
  for (const plan of plans) await drawPlan(plan);

  let form;
  let done = 0;
  for (const rows of pages) {
    const page = await addPage();
    const headings = rows.reduce((n, row) => n + row.headings.length, 0);
    const cellH = (TOP - BOTTOM - headings * HEADING - (layout.rows - 1) * GAP) / layout.rows;
    const cellW = (W - 2 * MARGIN - (layout.columns - 1) * GAP) / layout.columns;
    let y = TOP;
    for (const row of rows) {
      for (const heading of row.headings) {
        await line(page, heading, { x: MARGIN, y: y - 14, size: 13, width: W - 2 * MARGIN, font: bold });
        y -= HEADING;
      }
      const maxH = cellH - layout.field - META;
      const images = [];
      for (const { item } of row.cells) {
        const jpeg = await render(await getImage(item.id), item, Math.ceil((Math.max(cellW, maxH) / 72) * DPI));
        const image = await doc.embedJpg(await jpeg.arrayBuffer());
        images.push({ image, ...image.scaleToFit(cellW, maxH) });
        onProgress(++done, total);
      }
      // Rækken er kun så høj som sit højeste billede, så brede billeder ikke efterlader tomrum.
      const rowH = Math.max(...images.map(({ height }) => height)) + META + layout.field;
      for (const [c, cell] of row.cells.entries()) {
        await drawCell(page, cell, images[c], { x: MARGIN + c * (cellW + GAP), y: y - rowH, width: cellW });
      }
      y -= rowH + GAP;
    }
  }

  const bytes = await doc.save({ updateFieldAppearances: false });
  return new Blob([bytes], { type: 'application/pdf' });

  async function drawCover() {
    const page = doc.addPage(PAGE);
    const left = 72;
    const width = W - 2 * left;
    page.drawImage(logo, { x: left, y: H - 190, width: 220, height: (220 * logo.height) / logo.width });

    const titleFont = await fontFor(title, bold);
    let size = 30;
    let lines;
    do {
      ({ lines } = layoutMultilineText(title, { alignment: TextAlignment.Left, font: titleFont, fontSize: size, bounds: { x: 0, y: 0, width, height: 200 } }));
      size -= 2;
    } while (size > 14 && (lines.length > 3 || lines.some((l) => l.width > width)));
    size += 2;
    let y = H - 290;
    for (const l of lines) {
      page.drawText(l.text, { x: left, y, size, font: titleFont, color: INK });
      y -= size * 1.2;
    }
    y -= 20;

    const open = defects.filter(({ status }) => status === 'fix').length;
    const facts = [
      ['Sted', report.place], ['Kunde', report.client], ['Sagsnummer', report.caseNo],
      ['Udført af', report.author], ['Dato', report.date && formatDate(report.date)],
      ['Billeder', String(total)],
      ['Mangler', defects.length ? [[open, 'åbne'], [defects.length - open, 'udbedret']].filter(([n]) => n).map(([n, word]) => `${n} ${n === 1 && word === 'åbne' ? 'åben' : word}`).join(', ') : ''],
    ].filter(([, value]) => value?.trim());
    for (const [name, value] of facts) {
      await line(page, name, { x: left, y, size: 11, width: 90, color: MUTED });
      await line(page, oneLine(value), { x: left + 100, y, size: 11, width: width - 100 });
      page.drawLine({ start: { x: left, y: y - 9 }, end: { x: left + width, y: y - 9 }, thickness: 0.5, color: LINE });
      y -= 26;
    }
    const bottom = signature ? 190 : 60;
    if (signature) await drawSignature(page, left, width);
    const notes = report.notes.trim();
    if (notes) {
      y -= 12;
      await line(page, 'Bemærkninger', { x: left, y, size: 11, width, font: bold });
      await paragraph(page, notes, { x: left, y: bottom, width, height: y - bottom - 10 }, [11, 10, 9, 8, 7, 6]);
    }
  }

  async function drawSignature(page, x, width) {
    const boxW = 220;
    const boxH = 80;
    const scale = Math.min(boxW, boxH / signature.ratio);
    const path = signature.strokes.map((stroke) => {
      const points = stroke.length > 1 ? stroke : [stroke[0], stroke[0].map((v) => v + 0.002)];
      return points.map(([px, py], i) => `${i ? 'L' : 'M'}${(px * scale).toFixed(2)} ${(py * scale).toFixed(2)}`).join(' ');
    }).join(' ');
    page.drawSvgPath(path, { x, y: 100 + signature.ratio * scale, borderColor: INK, borderWidth: 1.3, borderLineCap: LineCapStyle.Round });
    page.drawLine({ start: { x, y: 96 }, end: { x: x + boxW, y: 96 }, thickness: 0.75, color: INK });
    const at = new Date(signature.at);
    const when = new Intl.DateTimeFormat('da-DK', { dateStyle: 'long', timeStyle: 'short' }).format(at);
    await line(page, oneLine(signature.name), { x, y: 82, size: 11, width });
    await line(page, `Underskrevet ${when}`, { x, y: 68, size: 9, width, color: MUTED });
    if (signature.stale) await line(page, 'Rapporten er ændret efter underskriften.', { x, y: 54, size: 9, width, color: hex(STATUS.fix.color) });
  }

  async function drawDefects() {
    const where = new Map(); // billede → nummer, side og overskrift
    let heading = '';
    for (const [p, rows] of pages.entries()) {
      for (const row of rows) {
        heading = row.headings.at(-1) ?? heading;
        for (const { item, number } of row.cells) where.set(item, { number, page: firstPhotoPage + p, heading });
      }
    }
    const right = W - MARGIN;
    const columns = { number: MARGIN, text: MARGIN + 34, status: right - 110, page: right - 34 };
    let page;
    let y;
    for (const [i, item] of defects.entries()) {
      if (i % DEFECTS_PER_PAGE === 0) {
        page = await addPage();
        await line(page, 'Mangler', { x: MARGIN, y: TOP - 14, size: 13, width: 300, font: bold });
        y = TOP - 42;
        for (const [key, label] of [['number', 'Nr.'], ['text', 'Beskrivelse'], ['status', 'Status'], ['page', 'Side']]) {
          await line(page, label, { x: columns[key], y, size: 9, width: 100, color: MUTED });
        }
        y -= 22;
      }
      const at = where.get(item);
      const text = [at.heading, oneLine(item.description) || 'Uden beskrivelse'].filter(Boolean).join(': ');
      const font = await fontFor(text, regular);
      const room = columns.status - columns.text - 10;
      let shown = text;
      while (font.widthOfTextAtSize(shown, 10) > room) shown = `${shown.replace(/…$/, '').slice(0, -1).trimEnd()}…`.replace(/^…$/, '');
      await line(page, String(at.number), { x: columns.number, y, size: 10, width: 30, font: bold });
      await line(page, shown, { x: columns.text, y, size: 10, width: room });
      await line(page, STATUS[item.status].label, { x: columns.status, y, size: 10, width: 70, font: bold, color: hex(STATUS[item.status].color) });
      await line(page, String(at.page), { x: columns.page, y, size: 10, width: 34 });
      page.drawLine({ start: { x: MARGIN, y: y - 8 }, end: { x: right, y: y - 8 }, thickness: 0.5, color: LINE });
      y -= 24;
    }
  }

  async function drawPlan(plan) {
    const page = await addPage();
    await line(page, oneLine(plan.name) || 'Plantegning', { x: MARGIN, y: TOP - 14, size: 13, width: W - 2 * MARGIN, font: bold });
    const jpeg = await renderPlan(await getImage(plan.id), plan, photos);
    const image = await doc.embedJpg(await jpeg.arrayBuffer());
    const { width, height } = image.scaleToFit(W - 2 * MARGIN, TOP - HEADING - BOTTOM);
    page.drawImage(image, { x: (W - width) / 2, y: TOP - HEADING - height, width, height });
  }

  async function drawCell(page, { item, number }, { image, width, height }, cell) {
    page.drawImage(image, { x: cell.x + (cell.width - width) / 2, y: cell.y + layout.field + META, width, height });

    const metaY = cell.y + layout.field + 4.5;
    await line(page, String(number), { x: cell.x, y: metaY, size: 9, width: 24, font: bold });
    const status = STATUS[item.status];
    const tag = [item.after && 'Efter', status?.label].filter(Boolean).join(', ');
    if (tag) await line(page, tag, { x: cell.x + 22, y: metaY, size: 9, width: 90, font: bold, color: status ? hex(status.color) : INK });
    const tagW = tag ? 22 + bold.widthOfTextAtSize(tag, 9) + 8 : 30;
    const info = [
      report.showTime && item.taken && formatTaken(item.taken),
      report.showGps && item.gps && item.gps.map((v) => v.toFixed(5)).join(', '),
    ].filter(Boolean).join('   ');
    if (info) await line(page, info, { x: cell.x + tagW, y: metaY, size: 8, width: cell.width - tagW, color: MUTED, align: 'right' });

    const text = item.description.trim();
    const box = { x: cell.x, y: cell.y, width: cell.width, height: layout.field };
    if (editable) await drawField(page, number, text, box);
    else if (text) await paragraph(page, text, box, FIELD_SIZES);
  }

  async function drawField(page, number, text, box) {
    if (!form) {
      form = doc.getForm();
      // Feltets skrift skal kunne findes af læseren, når teksten rettes bagefter.
      form.acroForm.dict.set(PDFName.of('DR'), doc.context.obj({ Font: { [regular.name]: regular.ref } }));
    }
    const font = await fontFor(text, regular);
    const size = fitSize(text, font, box, FIELD_SIZES);
    const field = form.createTextField(`comment_${number - 1}`);
    field.enableMultiline();
    field.addToPage(page, { ...box, font: regular, textColor: INK, borderColor: LINE, backgroundColor: rgb(1, 1, 1), borderWidth: 1 });
    field.setFontSize(size);
    if (text) field.setText(text);
    field.updateAppearances(font);
    if (font !== regular) field.acroField.setDefaultAppearance(`0 0 0 rg /${regular.name} ${size} Tf`);
  }
}

function canEncode(font, text) {
  try {
    font.encodeText(text.replace(/\s/g, ' '));
    return true;
  } catch {
    return false;
  }
}

const layoutText = (text, font, fontSize, { x, y, width, height }) =>
  layoutMultilineText(text, { alignment: TextAlignment.Left, font, fontSize, bounds: { x: x + 3, y: y + 3, width: width - 6, height: height - 6 } });

function fitSize(text, font, box, sizes) {
  return sizes.find((size) => {
    const { lines, lineHeight } = layoutText(text, font, size, box);
    return lines.length * lineHeight <= box.height - 6;
  }) ?? sizes.at(-1);
}

async function loadUnicodeFont(doc) {
  const [, bytes] = await Promise.all([
    import('./vendor/fontkit.umd.min.js'),
    fetchBytes('./vendor/LiberationSans-Regular.ttf'),
  ]);
  doc.registerFontkit(globalThis.fontkit); // UMD-filen lægger sig på globalThis
  return doc.embedFont(bytes);
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Kunne ikke hente ${url}`);
  return res.arrayBuffer();
}
