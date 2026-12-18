// HomePlan 3D 서비스 워커: 같은 출처의 정적 파일을 캐시해 오프라인에서도 실행
// 네트워크 우선 → 실패 시 캐시 (배포 업데이트가 바로 반영되도록)
// 배포마다 이름이 바뀌는 빌드 파일(assets/이름-해시.js|css)은 같은 이름의 예전 판을 지워 캐시가 쌓이지 않게 함
const CACHE = 'homeplan3d-v2';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './assets/floorplan.png', './icon.svg'])).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

/** assets/index-AbC123.js → assets/index.js (해시를 뺀 이름) */
const HASHED = /^(.*\/assets\/[^/]+?)-[A-Za-z0-9_-]{6,}(\.(?:js|css))$/;
function baseName(url) {
  const m = new URL(url).pathname.match(HASHED);
  return m ? m[1] + m[2] : null;
}

async function put(req, res) {
  const c = await caches.open(CACHE);
  const base = baseName(req.url);
  if (base) {
    for (const old of await c.keys()) {
      if (old.url !== req.url && baseName(old.url) === base) await c.delete(old);
    }
  }
  await c.put(req, res);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  // 페이지(index.html)는 브라우저 HTTP 캐시(GitHub Pages 10분)도 건너뛰고 서버에 확인 → 배포 직후 새로고침하면 바로 새 판
  const net = req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req);
  e.respondWith(
    net
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(put(req, copy).catch(() => {}));
        }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))),
  );
});
