import { PDFDocument, PDFName, StandardFonts, TextAlignment, layoutMultilineText, rgb } from './vendor/pdf-lib.esm.min.js';

// Mål i punkter (1/72 tomme), A4.
const PAGE = [595.28, 841.89];
const [W, H] = PAGE;
const MARGIN_X = 30;
const MARGIN_Y = 60;
const COLUMNS = 2;
const ROWS = 2;
const IMAGE = 260;
const FIELD_HEIGHT = 70;
const FIELD_SIZES = [10, 9, 8, 7, 6, 5, 4];
const BLACK = rgb(0, 0, 0);

const PER_PAGE = COLUMNS * ROWS;
const STEP_X = W - 2 * MARGIN_X - IMAGE;
const STEP_Y = H - 2 * MARGIN_Y - IMAGE - 60;

export async function buildPdf({ title, author, items, onProgress = () => {} }) {
  const doc = await PDFDocument.create();
  doc.setTitle(title, { showInWindowTitleBar: true });
  doc.setAuthor(author);
  doc.setLanguage('da');

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(await fetchBytes('./logo.png'));
  const form = doc.getForm();
  // Feltets skrift skal kunne findes af læseren, når teksten rettes bagefter.
  form.acroForm.dict.set(PDFName.of('DR'), doc.context.obj({ Font: { [regular.name]: regular.ref } }));

  // Standardskrifterne mangler bl.a. Ω. Den fulde skrift er stor, så den hentes kun ved behov.
  let unicode;
  const fontFor = async (text, preferred) => {
    if (canEncode(preferred, text)) return preferred;
    unicode ??= loadUnicodeFont(doc);
    return unicode;
  };

  const drawCentered = async (page, text, preferred, size, y) => {
    const font = await fontFor(text, preferred);
    const fitted = Math.min(size, (size * (W - 2 * MARGIN_X)) / font.widthOfTextAtSize(text, size));
    page.drawText(text, { x: (W - font.widthOfTextAtSize(text, fitted)) / 2, y, size: fitted, font });
  };

  const cover = doc.addPage(PAGE);
  const logoHeight = (314 * logo.height) / logo.width;
  cover.drawImage(logo, { x: (W - 314) / 2, y: H / 2, width: 314, height: logoHeight });
  await drawCentered(cover, title, bold, 24, H / 2 - 150);
  const month = new Intl.DateTimeFormat('da-DK', { month: 'long', year: 'numeric' }).format(new Date());
  await drawCentered(cover, `Rapport genereret ${month}`, regular, 16, H / 2 - 180);
  if (author) await drawCentered(cover, author, regular, 16, H / 2 - 210);

  let page;
  for (const [i, item] of items.entries()) {
    const slot = i % PER_PAGE;
    if (slot === 0) {
      page = doc.addPage(PAGE);
      page.drawImage(logo, { x: MARGIN_X, y: H - 40, width: 100, height: (100 * logo.height) / logo.width });
      page.drawText('Fotodokumentation', { x: MARGIN_X + 110, y: H - 30, size: 12, font: bold });
      const label = `Side ${doc.getPageCount()}`;
      page.drawText(label, { x: W - MARGIN_X - regular.widthOfTextAtSize(label, 10), y: 15, size: 10, font: regular });
    }
    const x = MARGIN_X + (slot % COLUMNS) * STEP_X;
    const y = H - MARGIN_Y - IMAGE - Math.floor(slot / COLUMNS) * STEP_Y;

    const image = await doc.embedJpg(await item.blob.arrayBuffer());
    const { width, height } = image.scaleToFit(IMAGE, IMAGE);
    page.drawImage(image, { x: x + (IMAGE - width) / 2, y: y + (IMAGE - height) / 2, width, height });
    page.drawLine({ start: { x: x + 10, y: y - 15 }, end: { x: x + IMAGE - 10, y: y - 15 }, thickness: 1, color: BLACK });

    const box = { x: x + 10, y: y - 20 - FIELD_HEIGHT, width: IMAGE - 20, height: FIELD_HEIGHT };
    const text = item.description.trim();
    const font = await fontFor(text, regular);
    const field = form.createTextField(`comment_${i}`);
    field.enableMultiline();
    field.addToPage(page, { ...box, font: regular, textColor: BLACK, borderColor: rgb(0.5, 0.5, 0.5), backgroundColor: rgb(1, 1, 1), borderWidth: 1 });
    field.setFontSize(fitSize(text, font, box));
    if (text) field.setText(text);
    field.updateAppearances(font);
    if (font !== regular) field.acroField.setDefaultAppearance(`0 0 0 rg /${regular.name} ${fitSize(text, font, box)} Tf`);

    onProgress(i + 1, items.length);
  }

  const bytes = await doc.save({ updateFieldAppearances: false });
  return new Blob([bytes], { type: 'application/pdf' });
}

function canEncode(font, text) {
  try {
    font.encodeText(text.replace(/\s/g, ' '));
    return true;
  } catch {
    return false;
  }
}

function fitSize(text, font, box) {
  const bounds = { x: 0, y: 0, width: box.width - 6, height: box.height - 6 };
  return FIELD_SIZES.find((fontSize) => {
    const { lines, lineHeight } = layoutMultilineText(text, { alignment: TextAlignment.Left, font, fontSize, bounds });
    return lines.length * lineHeight <= bounds.height;
  }) ?? FIELD_SIZES.at(-1);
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
