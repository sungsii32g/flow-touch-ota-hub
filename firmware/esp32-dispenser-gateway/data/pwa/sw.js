/**
 * SHIBURG WORKS - Flow Touch Service Worker
 * Offline Cache & Rapid PWA Delivery
 * Copyright (C) 2026 SHIBURG WORKS. All Rights Reserved.
 */

const CACHE_NAME = 'flow-touch-shiburg-v1.6.9';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './sw.js',
  './src/assets/logo.png',
  './src/assets/vue.global.prod.js',
  './src/assets/tailwind.cdn.js',
  './src/assets/audio-haptics.js',
  './src/assets/profile-backup.js',
  './src/assets/ota-client.js',
  './src/assets/voice/start.mp3',
  './src/assets/voice/heating.mp3',
  './src/assets/voice/done.mp3',
  './src/assets/voice/stopped.mp3',
  './src/assets/voice/unlocked.mp3',
  './src/assets/voice/err_no_resp.mp3',
  './src/assets/voice/filter_expired.mp3',
  './src/assets/voice/voice_ready.mp3',
  './src/components/DashboardPanels.js',
  './src/components/EngineeringModal.js',
  './src/assets/icon-192.svg',
  './src/assets/icon-512.svg'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('[SW] Pre-caching offline assets v1.6.9...');
      return cache.addAll(ASSETS_TO_CACHE);
    }).catch(err => {
      console.warn('[SW] Pre-cache error:', err);
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            console.log('[SW] Purging outdated cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Bypass WebSocket and API calls
  if (event.request.url.includes('/ws') || 
      event.request.url.startsWith('ws:') || 
      event.request.url.startsWith('wss:')) {
    return;
  }

  // Network-First for HTML/JS during development to avoid stale cache lock
  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(() => {
        return caches.match(event.request);
      })
  );
});
