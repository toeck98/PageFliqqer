// Service Worker der App-Shell (D-04): cacht ausschließlich die Build-Dateien und beantwortet
// Navigationen offline mit der SPA-Fallback-Seite. Keine Laufzeit-Caches für API-Daten.
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { probeOpfs } from './opfs-probe';

const CACHE_PREFIX = 'shell-';
const CACHE = `${CACHE_PREFIX}${version}`;
/** Die Fallback-Seite aus adapter-static (siehe vite.config.ts). Die App liegt im Wurzelpfad. */
const FALLBACK = '/200.html';

// Pfade aus $app/manifest sind relativ zum Basispfad ohne führenden Schrägstrich. Die App liegt
// auf einer eigenen Origin im Wurzelpfad (D-05, kein paths.base), daher genügt das Voranstellen.
const absolute = (path: string) => `/${path}`;
const SHELL = [
	...immutable.map((f) => absolute(f.path)),
	...assets.map((f) => absolute(f.path)),
	...prerendered.map((f) => absolute(f.path)),
	FALLBACK
];
const SHELL_SET = new Set<string>(SHELL);

/** Pfade, die der Service Worker nie anfasst: sie gehen immer direkt ans Netz. */
const BYPASS_PREFIXES = ['/api/', '/translate/', '/opds/'];

self.addEventListener('install', (event) => {
	// Bewusst kein skipWaiting(): eine neue Version wartet, bis der Nutzer bestätigt (F-05).
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (key.startsWith(CACHE_PREFIX) && key !== CACHE) await caches.delete(key);
			}
			await self.clients.claim();
		})()
	);
});

self.addEventListener('message', (event) => {
	const data: unknown = event.data;
	if (typeof data !== 'object' || data === null || !('type' in data)) return;
	switch (data.type) {
		case 'SKIP_WAITING':
			void self.skipWaiting();
			break;
		case 'GET_VERSION':
			event.source?.postMessage({ type: 'VERSION', version, cache: CACHE });
			break;
		case 'PROBE_OPFS': // Spike T-007: Ist OPFS im Service Worker nutzbar (Option aus D-10)?
			event.waitUntil(
				probeOpfs().then((result) => event.source?.postMessage({ type: 'OPFS_PROBE', result }))
			);
			break;
	}
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;
	if (BYPASS_PREFIXES.some((p) => url.pathname.startsWith(p))) return;

	// Build-Dateien: immer aus dem Cache dieser Version (die Namen enthalten einen Hash).
	if (SHELL_SET.has(url.pathname)) {
		event.respondWith(
			caches.open(CACHE).then(async (cache) => (await cache.match(url.pathname)) ?? fetch(request))
		);
		return;
	}

	// Navigationen: die Fallback-Seite derselben Version; der Client-Router übernimmt die Route.
	if (request.mode === 'navigate') {
		event.respondWith(
			caches.open(CACHE).then(async (cache) => (await cache.match(FALLBACK)) ?? fetch(request))
		);
	}
	// Alles andere (z. B. /_app/version.json) geht unverändert ans Netz.
});
