/* global self, caches */
const BASE = new URL(self.registration.scope);
const CACHE_PREFIX = "kotoba-tower:" + BASE.pathname + ":";
// Bump this when changing any saved game file so devices install a complete new set.
const CACHE = CACHE_PREFIX + "31";
const ENTRY = new URL("index.html", BASE);
const FILES = [
  "index.html", "tower.css", "tower.mjs", "rules.mjs", "questions.mjs", "dungeon.mjs", "monsters.webp", "kanji-rounds.mjs", "offline-client.mjs",
  "dialogue-clock.mjs", "progress.mjs", "sfx.mjs", "share.mjs",
  "guardian-g3.webp", "guardian-g4.webp", "guardian-g5.webp", "guardian-g6.webp",
  "doors.webp", "review.webp", "guardian.webp", "player.png", "logo.webp", "stage-explore.wav", "stage-review.wav", "guardian-battle.wav",
].map((file) => new URL(file, BASE).href);
const RESOURCES = new Set(FILES);
let saving;

function saveGame() {
  if (!saving) {
    // addAll commits the full set together. A failed fetch leaves the previous set usable.
    saving = caches.open(CACHE)
      .then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" }))))
      .finally(() => { saving = undefined; });
  }
  return saving;
}

async function readState() {
  if (!await caches.has(CACHE)) return { status: "not-ready", missing: FILES.length };
  const cache = await caches.open(CACHE);
  const entries = await Promise.all(FILES.map((file) => cache.match(file)));
  const missing = entries.reduce((count, entry) => count + Number(!entry), 0);
  return { status: missing ? "not-ready" : "ready", missing };
}

self.addEventListener("install", (event) => {
  event.waitUntil(saveGame().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE && (name.startsWith(CACHE_PREFIX) ||
      (BASE.pathname === "/learning-games/kotoba-tower/" && /^kotoba-tower-v[1-3]$/.test(name))))
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const port = event.ports[0];
  const type = event.data?.type;
  if (!port || !["KOTOBA_READ_OFFLINE", "KOTOBA_SAVE_OFFLINE"].includes(type)) return;
  event.waitUntil((async () => {
    try {
      if (type === "KOTOBA_SAVE_OFFLINE") await saveGame();
      port.postMessage(await readState());
    } catch {
      port.postMessage({ status: "error" });
    } finally {
      port.close();
    }
  })());
});

function savedResource(request) {
  const url = new URL(request.url);
  if (url.origin !== BASE.origin) return null;
  if (url.pathname === BASE.pathname || url.pathname === ENTRY.pathname) return ENTRY.href;
  url.search = "";
  url.hash = "";
  return RESOURCES.has(url.href) ? url.href : null;
}

async function withRange(response, range) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
  if (!match || (!match[1] && !match[2])) return response;
  const blob = await response.blob();
  const length = blob.size;
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  if (!Number.isSafeInteger(start) || start > end) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": "bytes */" + length, "Accept-Ranges": "bytes" },
    });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
      "Content-Range": "bytes " + start + "-" + end + "/" + length,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  });
}

function offlinePage() {
  return new Response(`<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>ことばのとう</title>
<body><main><h1>ことばのとう</h1>
<p>ほぞんしたゲームの一部が見つかりません。インターネットにつないで、ゲームを開き直してください。</p>
<p><a href="${BASE.pathname}">もういちど開く</a></p></main></body></html>`, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const resource = savedResource(event.request);
  if (!resource) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(resource);
    if (resource === ENTRY.href && event.request.mode === "navigate") {
      if (cached && (await readState()).status === "ready") return cached;
      // Do not boot an offline shell that depends on a missing script or asset.
      try {
        return await fetch(ENTRY, { cache: "no-store" });
      } catch {
        return offlinePage();
      }
    }
    if (!cached) return fetch(resource === event.request.url ? event.request : new Request(resource, event.request));
    const range = event.request.headers.get("range");
    return range ? withRange(cached, range) : cached;
  })());
});
