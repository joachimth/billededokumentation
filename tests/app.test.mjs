// Kører appen i en rigtig browser. BROWSER=webkit bruger samme browsermotor som Safari.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { after, before, beforeEach, afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const { chromium, webkit, devices } = createRequire(import.meta.url)('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));
const photo = (n) => join(root, `billeder/IMG_822${n}.jpeg`);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

let server;
let browser;
let base;
let context;
let page;
let errors;
let version = 'dev';

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    try {
      let body = await readFile(join(root, 'web', path === '/' ? 'index.html' : path));
      if (path === '/sw.js') body = String(body).replace("VERSION = 'dev'", `VERSION = '${version}'`);
      res.writeHead(200, { 'Content-Type': types[extname(path || '')] ?? (path === '/' ? 'text/html' : 'application/octet-stream') }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  base = `http://localhost:${server.address().port}/`;
  browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch();
});
after(async () => { await browser?.close(); server?.close(); });

beforeEach(async () => {
  version = 'dev';
  errors = [];
  context = await browser.newContext({ ...devices['iPhone 14'], deviceScaleFactor: 1 });
  page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto(base);
});
afterEach(async () => {
  await context.close();
  assert.deepEqual(errors, []);
});

const idle = (cards) => page.waitForFunction((n) => document.querySelectorAll('.card').length === n && !document.querySelector('.bar.busy'), cards);
const newReport = async () => {
  await page.click('#create');
  await page.waitForSelector('#reportView:not([hidden])');
};
const addPhotos = async (...files) => {
  const count = await page.locator('.card').count();
  await page.setInputFiles('#bar .picker[multiple]', files);
  await idle(count + files.length);
};
const settled = () => page.waitForTimeout(300); // gemning sker i baggrunden
const reload = async () => {
  await settled();
  await page.reload();
  await page.waitForSelector('#reportView:not([hidden]), #listView:not([hidden])');
};
// Dialogen viser et link til filen. fetch er spærret af sidens CSP, så den hentes som download.
const file = async () => {
  await page.waitForSelector('#done[open]');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
  const bytes = await readFile(await download.path());
  if (process.env.OUT) await download.saveAs(join(process.env.OUT, download.suggestedFilename()));
  await page.click('#done [data-close]');
  return bytes;
};
const makePdf = async () => {
  await page.click('#make');
  return file();
};
const { PDFDocument, StandardFonts, rgb } = await import('../web/vendor/pdf-lib.esm.min.js');
const pageCount = async (bytes) => (await PDFDocument.load(bytes)).getPageCount();
const planPdf = async (pages) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([842, 595]);
    p.drawRectangle({ x: 80, y: 80, width: 680, height: 430, borderWidth: 4, borderColor: rgb(0, 0, 0) });
    p.drawLine({ start: { x: 400, y: 80 }, end: { x: 400, y: 510 }, thickness: 4 });
    p.drawText(`Stueplan ${i + 1}`, { x: 100, y: 470, size: 24, font });
  }
  return { name: 'Stueplan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
};
const drag = async (selector, [x1, y1], [x2, y2]) => {
  const box = await page.locator(selector).boundingBox();
  await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * (x1 + x2) / 2, box.y + box.height * (y1 + y2) / 2);
  await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2);
  await page.mouse.up();
};
const shot = async (name) => { if (process.env.OUT) await page.screenshot({ path: join(process.env.OUT, `${name}.png`) }); };

test('rapport med tid fra billedet, tekst og PDF overlever genindlæsning', async () => {
  await newReport();
  await page.fill('[data-field=title]', 'Ny tavle');
  await addPhotos(photo(3), photo(4));
  assert.equal(await page.locator('.taken').first().textContent(), '01.09.2025 10.01');
  await page.locator('.card textarea').first().fill('Zline 0,15 Ω');
  await reload();
  assert.equal(await page.locator('.card textarea').first().inputValue(), 'Zline 0,15 Ω');
  assert.equal(await pageCount(await makePdf()), 2);
});

test('fjernet billede kan fortrydes', async () => {
  await newReport();
  await addPhotos(photo(3), photo(4));
  await page.locator('.card textarea').first().fill('Første');
  await page.locator('.card [data-act=remove]').first().click();
  await idle(1);
  await page.click('#toast button');
  await idle(2);
  await reload();
  assert.equal(await page.locator('.card textarea').first().inputValue(), 'Første');
});

test('filer kan trækkes ind på siden', async () => {
  await newReport();
  const data = (await readFile(photo(3))).toString('base64');
  const transfer = await page.evaluateHandle((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'a.jpg', { type: 'image/jpeg' }));
    return dt;
  }, data);
  await page.dispatchEvent('body', 'drop', { dataTransfer: transfer });
  await idle(1);
});

test('mangel, efterbillede og mangelliste', async () => {
  await newReport();
  await addPhotos(photo(3), photo(4));
  await page.locator('.card textarea').first().fill('Afdækning mangler');
  await page.locator('.card select').first().selectOption('fix');
  assert.equal(await pageCount(await makePdf()), 3); // forside, mangelliste, billeder
  await page.locator('.card [data-act=after] input').first().setInputFiles(photo(4));
  await idle(3);
  assert.equal(await page.locator('.card select').first().inputValue(), 'fixed');
  assert.match(await page.locator('.taken').nth(1).textContent(), /^Efter/);
  assert.equal(await page.locator('.card textarea').nth(1).inputValue(), 'Afdækning mangler');
});

test('skabelon giver planlagte billeder, som kan udfyldes', async () => {
  await newReport();
  await page.click('#addHeading');
  await page.fill('.section input[type=text]', 'Tavle');
  await addPhotos(photo(3), photo(4));
  await page.locator('.card textarea').first().fill('Tavle før arbejdet');
  await settled();
  const first = page.url();
  await page.click('#template');
  await page.waitForFunction((url) => location.href !== url && document.querySelectorAll('.wanted').length === 2, first);
  assert.equal(await page.locator('.card').count(), 0);
  await page.locator('.wanted .picker').first().setInputFiles(photo(3));
  await idle(1);
  assert.equal(await page.locator('.card textarea').inputValue(), 'Tavle før arbejdet');
  assert.equal(await page.locator('.wanted').count(), 1);
  await shot('skabelon');
  await page.click('#make');
  await page.waitForSelector('#done[open]');
  assert.match(await page.textContent('#doneNote'), /1 planlagt billede/);
});

test('plantegning fra PDF med nåle', async () => {
  await newReport();
  await addPhotos(photo(3), photo(4));
  await page.setInputFiles('#planFile', await planPdf(2));
  await page.waitForSelector('#planner[open]');
  const box = await page.locator('#planner canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await shot('plan');
  await page.click('#planner [data-close]');
  await page.waitForFunction(() => document.querySelector('#plans').textContent.includes('2 nåle'));
  assert.equal(await page.locator('#plans li').count(), 2);
  await reload();
  assert.equal(await page.locator('.card [data-act=pin]').first().textContent(), 'Vis på plan');
  assert.equal(await pageCount(await makePdf()), 3); // kun tegningen med nåle kommer med
  await page.locator('#plans button').first().click();
  await page.waitForSelector('#planner[open]');
  await page.click('#deletePlan');
  await page.waitForFunction(() => document.querySelectorAll('#plans li').length === 1);
  assert.equal(await page.locator('.card').count(), 2);
});

test('markeringer kan tegnes, flyttes, slettes, beskæres og fortrydes', async () => {
  await newReport();
  await addPhotos(photo(3));
  const marks = async () => {
    await settled();
    return page.evaluate(() => new Promise((resolve) => {
      const req = indexedDB.open('fotodokumentation');
      req.onsuccess = () => {
        const all = req.result.transaction('reports').objectStore('reports').getAll();
        all.onsuccess = () => { req.result.close(); resolve(all.result[0].items[0].marks); };
      };
    }));
  };
  await page.click('.photo');
  await page.waitForSelector('#editor[open]');
  await drag('#editor canvas', [0.3, 0.3], [0.6, 0.5]);
  await page.click('[data-tool=ring]');
  await drag('#editor canvas', [0.1, 0.7], [0.4, 0.9]);
  assert.equal((await marks()).length, 2);
  await page.click('[data-tool=move]');
  await drag('#editor canvas', [0.45, 0.4], [0.55, 0.4]);
  const [moved] = await marks();
  assert.ok(Math.abs(moved.points[0][0] - 0.4) < 0.02, `pilen er flyttet til ${moved.points[0]}`);
  await page.click('[data-edit=undo]');
  assert.ok(Math.abs((await marks())[0].points[0][0] - 0.3) < 0.02);
  await drag('#editor canvas', [0.45, 0.4], [0.45, 0.4]);
  await page.click('[data-edit=delete]');
  assert.deepEqual((await marks()).map((m) => m.tool), ['ring']);
  await page.click('[data-tool=crop]');
  await drag('#editor canvas', [0, 0.6], [1, 1]);
  await shot('beskaer');
  await page.click('#editor [data-close]');
  await page.waitForFunction(() => { const i = document.querySelector('.photo img'); return i.naturalWidth > i.naturalHeight; });
  assert.ok((await makePdf()).length > 10000);
});

test('underskrift markeres som forældet, når rapporten ændres', async () => {
  await newReport();
  await addPhotos(photo(3));
  await page.click('#sign');
  await page.fill('#signName', 'Anne Ørsted');
  await drag('#signer canvas', [0.1, 0.5], [0.8, 0.3]);
  await shot('underskrift');
  await page.click('#signSave');
  assert.match(await page.textContent('#signInfo'), /^Anne Ørsted skrev under/);
  const signed = await PDFDocument.load(await makePdf());
  assert.equal(signed.getForm().getFields().length, 0); // teksten kan ikke rettes i en underskrevet PDF
  await page.fill('.card textarea', 'Rettet bagefter');
  assert.match(await page.textContent('#signInfo'), /ændret siden/);
});

test('forslag til beskrivelse fra tidligere tekster', async () => {
  await newReport();
  await addPhotos(photo(3), photo(4));
  await page.locator('.card textarea').first().fill('Gruppe 3 er mærket op');
  await reload();
  await page.locator('.card textarea').nth(1).fill('gruppe');
  await page.click('.chips button');
  assert.equal(await page.locator('.card textarea').nth(1).inputValue(), 'Gruppe 3 er mærket op');
});

test('sikkerhedskopi bevarer alt, og en forkert fil afvises', async () => {
  await newReport();
  await page.fill('[data-field=title]', 'Kopi');
  await addPhotos(photo(3));
  await page.locator('.card select').selectOption('fix');
  await page.setInputFiles('#planFile', await planPdf(1));
  await page.waitForSelector('#planner[open]');
  await page.click('#planner canvas');
  await page.click('#planner [data-close]');
  await page.click('#addWanted');
  await page.fill('.wanted input[type=text]', 'Måling');
  await settled();
  await page.click('#backupOne');
  const zip = await file();
  await page.click('#home');
  await page.setInputFiles('#restore', { name: 'kopi.zip', mimeType: 'application/zip', buffer: zip });
  await page.waitForFunction(() => document.querySelectorAll('#reports li').length === 2);
  await page.locator('#reports a').first().click();
  await idle(1);
  assert.equal(await page.locator('.card select').inputValue(), 'fix');
  assert.equal(await page.locator('.card [data-act=pin]').textContent(), 'Vis på plan');
  assert.equal(await page.inputValue('.wanted input[type=text]'), 'Måling');
  await page.click('#home');
  await page.waitForSelector('#listView:not([hidden])');
  await page.setInputFiles('#restore', photo(3));
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('kunne ikke indlæses'));
  assert.equal(await page.locator('#reports li').count(), 2);
});

test('kladden fra den første version bliver til en rapport', async () => {
  await context.close();
  context = await browser.newContext();
  page = await context.newPage();
  await page.route('**/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto(base);
  const data = (await readFile(photo(3))).toString('base64');
  await page.evaluate((b64) => new Promise((resolve, reject) => {
    localStorage.setItem('title', 'Gammel kladde');
    const req = indexedDB.open('fotodokumentation', 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('images'); req.result.createObjectStore('draft'); };
    req.onerror = reject;
    req.onsuccess = () => {
      const tx = req.result.transaction(['images', 'draft'], 'readwrite');
      tx.objectStore('images').put(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer, 'a');
      tx.objectStore('draft').put([{ id: 'a', description: 'Gammel tekst' }], 'items');
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  }), data);
  await page.unroute('**/app.js');
  await page.goto(base);
  await page.click('#reports a');
  await idle(1);
  assert.equal(await page.inputValue('.card textarea'), 'Gammel tekst');
});

// Playwrights WebKit kan ikke sættes offline med en service worker, så denne køres kun i Chromium.
test('virker uden net og kan opdateres', { skip: process.env.BROWSER === 'webkit' }, async () => {
  await context.close();
  version = 'v1';
  context = await browser.newContext();
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await page.reload();
  await newReport();
  await addPhotos(photo(3));
  await page.setInputFiles('#planFile', await planPdf(1));
  await page.waitForSelector('#planner[open]');
  await page.click('#planner [data-close]');
  await makePdf();
  await context.setOffline(false);
  version = 'v2';
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('ny version'));
  await page.click('#toast button');
  await page.waitForFunction(async () => (await caches.keys()).join() === 'fotodokumentation-v2');
});
