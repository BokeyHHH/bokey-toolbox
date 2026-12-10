/*! © 2026 黃柏偉 版權所有 All rights reserved. 未經書面同意，不得重製、改作或散布。 */
/**
 * Bokey 營造工具箱：Service Worker（離線優先）
 *
 * 策略（規格：docs/OFFLINE-ARCHITECTURE.md）
 *   1. 預快取：FILES 全部在 install 時以 cache:'reload' 下載，下載完才啟用 → 「已就緒」＝真的可以離線。
 *   2. fetch：同源 GET 一律先讀快取（cache-first）；快取沒有才連網路。
 *      導覽請求（mode: navigate）若快取與網路都拿不到（離線且是未知網址），回快取的首頁，避免出現瀏覽器錯誤頁。
 *   3. 更新：首次安裝自動啟用；改版時新 worker 停在 waiting，由頁面提示使用者按「套用更新」
 *      （postMessage SKIP_WAITING）或關閉所有分頁後自然接手。不在 update 時無條件 skipWaiting，
 *      避免使用者填到一半被換版。
 *   4. VERSION 由 tools/stamp-sw.mjs 依檔案內容雜湊產生；版本變了才會建新快取並清舊的。
 */
const VERSION = 'unlocked-c76b746b6d';
const CACHE = `selfcheck-offline-${VERSION}`;
const FILES = [
  './',
  'index.html',
  'offline-store.js',
  'manifest.webmanifest',
  'css/style.css',
  'css/app.css',
  'css/plan-notes.css',
  'css/rebar.css',
  'css/site-diary.css',
  'css/unlocked-fixes.css',
  'css/bokey.css',
  'css/pages.css',
  'js/app-shell.js',
  'js/inapp.js',
  'js/dl-progress.js',
  'js/pages/self-check.js',
  'js/pages/self-check-print.js',
  'js/pages/self-check-guides.js',
  'js/pages/guides/formwork.js',
  'js/pages/guides/concrete.js',
  'js/pages/guides/foundation.js',
  'js/pages/guides/finishing.js',
  'js/pages/guides/facade.js',
  'js/pages/guides/mep.js',
  'js/pages/guides/addon.js',
  'js/pages/plan-notes.js',
  'js/pages/rebar.js',
  'js/pages/defects.js',
  'js/pages/site-diary.js',
  'js/pages/daily-log.js',
  'js/pages/schedule.js',
  'js/vendor/html2pdf.bundle.min.js',
  'js/vendor/pdfjs/pdf.min.js',
  'js/vendor/pdfjs/pdf.worker.min.js',
  'js/vendor/xlsx.full.min.js',
  'data/templates.json',
  'data/updates.json',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'icons/logo-bokey.svg',
];

self.addEventListener('install', e => {
  // cache: 'reload'：略過瀏覽器的 HTTP 快取，確保存下的是網站上的最新檔案
  // （否則新版本可能存到舊檔，例如 GitHub Pages 允許瀏覽器暫存 10 分鐘）
  const fresh = FILES.map(f => new Request(f, { cache: 'reload' }));
  // 不呼叫 skipWaiting()：改版時讓新 worker 停在 waiting，由頁面提示使用者決定何時換版；
  // 首次安裝沒有舊 worker，瀏覽器會自然啟用。
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(fresh)));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('selfcheck-offline-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then(list => list.forEach(c => c.postMessage({ type: 'SW_ACTIVATED', version: VERSION }))),
  );
});

// 頁面按「套用更新」時送進來
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => {
      if (hit) return hit;
      return fetch(req).catch(err => {
        // 離線又沒快取：導覽請求回快取的首頁（避免瀏覽器錯誤頁）；其他資源就讓它失敗
        if (req.mode === 'navigate') {
          return caches.match('index.html', { ignoreSearch: true }).then(shell => {
            if (shell) return shell;
            throw err;
          });
        }
        throw err;
      });
    }),
  );
});
