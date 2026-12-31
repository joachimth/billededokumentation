// Udgivelsen erstatter 'dev' med commit-id. Hver version får sin egen cache,
// så filer fra to versioner aldrig blandes. Lokalt ('dev') caches intet.
const VERSION = 'dev';
const PREFIX = 'fotodokumentation-';
const CACHE = PREFIX + VERSION;
const FILES = [
  './', 'style.css', 'app.js', 'images.js', 'store.js', 'pdf.js', 'logo.png',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png',
  'vendor/pdf-lib.esm.min.js', 'vendor/fontkit.umd.min.js', 'vendor/LiberationSans-Regular.ttf',
];

addEventListener('install', (event) => {
  if (VERSION === 'dev') return;
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' })))));
});

addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key)))));
});

addEventListener('fetch', (event) => {
  if (VERSION === 'dev' || event.request.method !== 'GET') return;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(event.request, { ignoreSearch: true }))
    .then((hit) => hit ?? fetch(event.request)));
});
