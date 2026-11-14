// Testumgebung für OPDS (T-903 bis T-907): Mock-OPDS und Mock-Kavita hinter einem Proxy, der die Regeln der
// Caddy-Routen aus docs/deploy/opds.md nachbildet. Nur für Tests.
//
//  - /opds/kavita/…  -> Mock-OPDS unter /api/opds/<Schlüssel aus x-api-key>/…; ohne gültigen Header 401.
//    Für die Bildroute wird ein vom Client gesendeter saveProgress entfernt und der User-Agent
//    "Panels (PageFliqqer)" gesetzt (deploy/docker/opds-routes.sh).
//  - /api/…          -> Mock-Kavita (native Schnittstelle).
//  - alles andere    -> 404.

import { createMockKavita, DEFAULT_KEY } from '../../../../../packages/mock-kavita/src/server.ts';
import { createMockOpds } from '../../../../../packages/mock-opds/src/server.ts';

export interface OpdsTestEnv {
	kavita: ReturnType<typeof createMockKavita>;
	opds: ReturnType<typeof createMockOpds>;
	kavitaBase: string;
	opdsBase: string;
	apiKey: string;
	/** Jede Adresse (Pfad mit Query), die der Client angefragt hat. */
	seen: string[];
	/** Wie Caddy: jede Anfrage des Clients, mit Header. */
	fetch: typeof fetch;
	close(): Promise<void>;
}

const KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;

export async function startOpdsTestEnv(): Promise<OpdsTestEnv> {
	const apiKey = DEFAULT_KEY;
	const kavita = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
	const opds = createMockOpds({ apiKey });
	const kavitaBase = `http://127.0.0.1:${await kavita.listen(0)}`;
	const opdsBase = `http://127.0.0.1:${await opds.listen(0)}`;
	const seen: string[] = [];

	const proxyFetch: typeof fetch = async (input, init) => {
		const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		const url = new URL(raw, 'http://app.local');
		seen.push(url.pathname + url.search);
		const headers = new Headers(init?.headers);

		if (url.pathname === '/opds/kavita' || url.pathname.startsWith('/opds/kavita/')) {
			const key = headers.get('x-api-key');
			if (!key || !KEY_RE.test(key)) return new Response('Unauthorized', { status: 401 });
			const rest = url.pathname.slice('/opds/kavita'.length).replace(/^\/$/, '');
			const target = new URL(`${opdsBase}/api/opds/${key}${rest}`);
			target.search = url.search;
			const outgoing = new Headers();
			if (rest === '/image') {
				target.searchParams.delete('saveProgress');
				outgoing.set('user-agent', 'Panels (PageFliqqer)');
			}
			return fetch(target, { headers: outgoing, signal: init?.signal });
		}
		if (url.pathname.startsWith('/api/')) {
			return fetch(`${kavitaBase}${url.pathname}${url.search}`, {
				method: init?.method,
				body: init?.body,
				headers,
				signal: init?.signal
			});
		}
		return new Response('Not found', { status: 404 });
	};

	return {
		kavita,
		opds,
		kavitaBase,
		opdsBase,
		apiKey,
		seen,
		fetch: proxyFetch,
		async close() {
			await Promise.all([kavita.close(), opds.close()]);
		}
	};
}

/** Speicher im Arbeitsspeicher für createOpdsSource. */
export function memoryOpdsStore() {
	const units = new Map<string, import('./opds-pages.ts').UnitRecord>();
	const feeds = new Map<string, string>();
	const store: import('./opds.ts').OpdsStore = {
		getUnit: async (key) => units.get(key),
		putUnits: async (list) => {
			for (const unit of list) units.set(unit.key, unit);
		},
		siblings: async (seriesKey) =>
			[...units.values()]
				.filter((u) => u.seriesKey === seriesKey)
				.map((u) => ({ key: u.key, order: u.order }))
				.sort((a, b) => a.order - b.order),
		getFeed: async (sourceId, url) => feeds.get(`${sourceId}|${url}`),
		putFeed: async (sourceId, url, json) => void feeds.set(`${sourceId}|${url}`, json)
	};
	return { store, units, feeds };
}
