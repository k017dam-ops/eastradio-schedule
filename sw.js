// YouTube公開スケジュール Service Worker: アプリ本体のキャッシュだけを扱う。
// 状態データ（status.json）はアプリが開くたびにネットから取り直す。
// 方針はネット優先：新しい版が置かれたら必ず届くようにし、
// 取れた応答でキャッシュも更新する。オフラインのときだけキャッシュを返す。
const CACHE = "eastradio-schedule-v35";
const ASSETS = ["./index.html", "./app.js", "./manifest.webmanifest", "./icon-180.png", "./icon-512.png"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  // View and schedule snapshots must not be silently served from the service-worker cache.
  if (["/stats.json", "/status.json"].some(p => new URL(e.request.url).pathname.endsWith(p))) return;
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request))
  );
});
