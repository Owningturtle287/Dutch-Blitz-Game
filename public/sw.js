const scope = self.registration.scope;
const CACHE_PREFIX = `overcurrent:${scope}:`;
const CACHE = `${CACHE_PREFIX}local-v1`;
const APP_FILES = [
  './', './index.html', './style.css', './engine.js', './main.js', './match.js', './profiles.js', './tally.js', './rival-ai.js', './rival-names.js',
  './sound.js', './dialogue.js', './hand-contact.js', './manifest.webmanifest',
  './assets/card-art.svg', './assets/walnut-table.webp', './assets/card-hand.webp',
  './assets/icon-192.png', './assets/icon-512.png',
  './assets/audio/fan.mp3', './assets/audio/flip-1.mp3', './assets/audio/flip-2.mp3',
  './assets/audio/place-1.mp3', './assets/audio/place-2.mp3', './assets/audio/place-3.mp3', './assets/audio/shuffle.mp3',
  './assets/audio/voice-male.mp3', './assets/audio/voice-female.mp3',
  './assets/audio/bump.mp3', './assets/audio/catch.mp3',
];
const appUrls = new Set(APP_FILES.map(path => new URL(path, scope).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP_FILES.map(path => new Request(new URL(path, scope), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (!appUrls.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(url.href)) ?? fetch(request);
  })());
});
