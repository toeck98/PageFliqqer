// Service Worker der App-Shell (D-04, T-102): cacht ausschließlich die Build-Dateien und beantwortet
// Navigationen offline mit der SPA-Fallback-Seite. Keine Laufzeit-Caches für API-Daten; /api/,
// /translate/ und /opds/ gehen nie durch den Service Worker (routing.ts).
import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { probeOpfs } from './opfs-probe';
import { cacheName, classifyRequest, staleCaches } from './routing';

/** Versionierter Cache: jede Version der App hat ihren eigenen, so mischen sich Dateien nie. */
const CACHE = cacheName(version);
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
const SHELL_SET: ReadonlySet<string> = new Set(SHELL);

self.addEventListener('install', (event) => {
	// Bewusst kein skipWaiting(): eine neue Version wartet, bis der Nutzer bestätigt (F-05, FR-701).
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			// Alte Shell-Caches aufräumen; Fremdes (z. B. künftige Daten-Caches) bleibt unberührt.
			for (const key of staleCaches(await caches.keys(), CACHE)) await caches.delete(key);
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
	const action = classifyRequest(
		{
			method: request.method,
			url: new URL(request.url),
			origin: self.location.origin,
			mode: request.mode
		},
		SHELL_SET
	);

	switch (action) {
		case 'shell': {
			// Build-Dateien: immer aus dem Cache dieser Version (die Namen enthalten einen Hash).
			const { pathname } = new URL(request.url);
			event.respondWith(
				caches.open(CACHE).then(async (cache) => (await cache.match(pathname)) ?? fetch(request))
			);
			break;
		}
		case 'navigate':
			// Seitenaufrufe: die Fallback-Seite derselben Version; der Client-Router übernimmt die Route.
			event.respondWith(
				caches.open(CACHE).then(async (cache) => (await cache.match(FALLBACK)) ?? fetch(request))
			);
			break;
		case 'ignore':
			// Nicht abfangen: /api/ und alles Übrige geht unverändert ans Netz.
			break;
	}
});
