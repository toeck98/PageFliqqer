// Mock-OPDS-Server (T-903): liefert die Fixtures aus ../fixtures/kavita so aus, wie Kavitas OPDS-Server es tut
// (Pfade unter /api/opds/<Schlüssel>/…), und erzeugt für Page Streaming synthetische Seitenbilder.
//
// Nachgebildet nach dem Quelltext von Kavitas OPDS-Server (siehe fixtures/README.md); nicht an einem echten
// Server gemessen:
//  - Der Auth Key steht im Pfad. Falscher oder fehlender Schlüssel: 401.
//  - Die Feeds tragen den Schlüssel in allen Links (die Fixtures nennen den Platzhalter, der Server setzt den
//    eingestellten Schlüssel ein). Der Client muss ihn entfernen.
//  - Die Bildroute /image liefert die Seite (pageNumber nullbasiert) und wertet maxWidth aus (Skalierung der
//    synthetischen Seite). Sie speichert einen Lesestand, außer bei einem User-Agent "Panels…" ohne
//    saveProgress; Schreibzugriffe stehen unter GET /__mock/state (progressWrites), damit Tests prüfen können,
//    dass Herunterladen und Vorladen den Lesestand nicht verändern (FR-906).
//  - Pfade werden ohne Beachtung der Groß-/Kleinschreibung verglichen (wie ASP.NET).
//
// Testwerkzeuge: Header x-mock-status (Fehler erzwingen), x-mock-delay (Verzögerung in ms), MOCK_LATENCY_MS,
// POST /__mock/reset, GET /__mock/state.

import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { renderPage } from './png.ts';

export const DEFAULT_KEY = 'mock-auth-key-0000000000000000';
/** Platzhalter in den Fixtures; er ist kein Schlüssel. */
export const FIXTURE_KEY = 'fixture-key-0000000000000000';

const FIXTURES = fileURLToPath(new URL('../fixtures/kavita/', import.meta.url));

/** Seitenbreite und -höhe der synthetischen Seiten. */
const PAGE_WIDTH = 600;
const PAGE_HEIGHT = 900;

export interface MockOpdsOptions {
	apiKey?: string;
	latencyMs?: number;
	/** Verzeichnis der Kavita-Fixtures (Standard: ../fixtures/kavita). */
	fixturesDir?: string;
}

interface ChapterSpec {
	pages: number;
	hue: number;
	/** Nullbasierte Seiten mit doppelter Breite. */
	wide: number[];
}

/** Zeichenketten der Form  rel=".../stream" … chapterId=N … count="M"  aus den Fixtures. */
export function chaptersFromFixtures(dir: string, files: string[]): Map<number, ChapterSpec> {
	const found = new Map<number, ChapterSpec>();
	for (const file of files) {
		const xml = readFileSync(`${dir}${file}`, 'utf8');
		for (const link of xml.matchAll(/<link [^>]*opds-pse\/stream[^>]*>/g)) {
			const tag = link[0];
			const chapterId = /chapterId=(\d+)/.exec(tag)?.[1];
			const count = /:count="(\d+)"/.exec(tag)?.[1];
			if (!chapterId || !count) continue;
			const id = Number(chapterId);
			// Kapitel 101 hat eine breite Seite (14), wie im Mock-Kavita.
			found.set(id, {
				pages: Number(count),
				hue: (id * 47) % 360,
				wide: id === 101 ? [14] : []
			});
		}
	}
	return found;
}

const FEEDS: Record<string, string> = {
	'': 'root.xml',
	libraries: 'libraries.xml',
	search: 'search-description.xml',
	'series/1': 'series-1.xml',
	'series/5': 'series-5-epub.xml'
};

export interface ProgressWrite {
	chapterId: number;
	page: number;
}

export function createMockOpds(options: MockOpdsOptions = {}) {
	const o = {
		apiKey: options.apiKey ?? DEFAULT_KEY,
		latencyMs: options.latencyMs ?? 0,
		fixturesDir: options.fixturesDir ?? FIXTURES
	};
	const files = [
		'root.xml',
		'libraries.xml',
		'library-1-page1.xml',
		'library-1-page2.xml',
		'series-1.xml',
		'series-5-epub.xml',
		'search-results.xml',
		'search-description.xml'
	];
	const chapters = chaptersFromFixtures(o.fixturesDir, files);
	const progressWrites: ProgressWrite[] = [];
	const requests: { path: string; userAgent: string }[] = [];

	const read = (file: string): string =>
		readFileSync(`${o.fixturesDir}${file}`, 'utf8').replaceAll(FIXTURE_KEY, o.apiKey);

	function feedFile(rest: string, query: URLSearchParams): string | undefined {
		if (rest === 'libraries/1') {
			return query.get('pageNumber') === '2' ? 'library-1-page2.xml' : 'library-1-page1.xml';
		}
		if (rest === 'series' && query.has('query')) return 'search-results.xml';
		return FEEDS[rest];
	}

	function send(res: ServerResponse, status: number, type: string, body: string | Uint8Array) {
		res.statusCode = status;
		res.setHeader('Content-Type', type);
		res.setHeader('Cache-Control', 'no-store');
		res.end(body);
	}

	function image(res: ServerResponse, query: URLSearchParams, userAgent: string) {
		const num = (name: string) => {
			const raw = query.get(name);
			return raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
		};
		const chapterId = num('chapterId');
		const page = num('pageNumber');
		const spec = chapterId === undefined ? undefined : chapters.get(chapterId);
		if (!spec || chapterId === undefined) return send(res, 404, 'text/plain', 'Not found');
		if (page === undefined || page >= spec.pages) return send(res, 400, 'text/plain', 'Bad page');
		const saveProgress = /^true$/i.test(query.get('saveProgress') ?? '');
		if (!(userAgent.startsWith('Panels') && !saveProgress)) {
			progressWrites.push({ chapterId, page });
		}
		const nativeWidth = spec.wide.includes(page) ? PAGE_WIDTH * 2 : PAGE_WIDTH;
		const maxWidth = num('maxWidth');
		const width = maxWidth && maxWidth > 0 ? Math.min(maxWidth, nativeWidth) : nativeWidth;
		const height = Math.max(1, Math.round((PAGE_HEIGHT * width) / nativeWidth));
		const png = renderPage({ width, height, label: page + 1, hue: spec.hue });
		send(res, 200, 'image/png', png);
	}

	async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = new URL(req.url ?? '/', 'http://mock-opds.local');
		const path = decodeURIComponent(url.pathname);
		const userAgent = String(req.headers['user-agent'] ?? '');

		if (path === '/__mock/state') {
			return send(
				res,
				200,
				'application/json',
				JSON.stringify({ progressWrites, requests: requests.length })
			);
		}
		if (path === '/__mock/reset' && req.method === 'POST') {
			progressWrites.length = 0;
			requests.length = 0;
			return send(res, 200, 'application/json', '{"ok":true}');
		}

		const forced = Number(req.headers['x-mock-status']);
		if (Number.isInteger(forced) && forced >= 400) return send(res, forced, 'text/plain', 'Mock');
		const delay = Number(req.headers['x-mock-delay'] ?? o.latencyMs);
		if (delay > 0) await new Promise((r) => setTimeout(r, delay));

		const match = /^\/api\/opds(?:\/([^/]*))?(?:\/(.*))?$/i.exec(path);
		if (!match) return send(res, 404, 'text/plain', 'Not found');
		requests.push({ path: `/api/opds/…/${match[2] ?? ''}`, userAgent });
		if (match[1] !== o.apiKey) return send(res, 401, 'text/plain', 'Unauthorized');
		const rest = (match[2] ?? '').replace(/\/+$/, '').toLowerCase();

		if (rest === 'image') return image(res, url.searchParams, userAgent);
		if (rest === 'favicon')
			return send(res, 200, 'image/png', renderPage({ width: 32, height: 32, label: 0, hue: 0 }));
		const file = feedFile(rest, url.searchParams);
		if (!file) return send(res, 404, 'text/plain', 'Not found');
		const type = file.startsWith('search-description')
			? 'application/opensearchdescription+xml'
			: 'application/atom+xml;profile=opds-catalog';
		return send(res, 200, `${type}; charset=utf-8`, read(file));
	}

	const server: Server = createServer((req, res) => {
		handle(req, res).catch(() => send(res, 500, 'text/plain', 'Mock error'));
	});

	return {
		server,
		progressWrites,
		listen(port = 0, host = '127.0.0.1'): Promise<number> {
			return new Promise((resolve) =>
				server.listen(port, host, () => resolve((server.address() as { port: number }).port))
			);
		},
		close(): Promise<void> {
			return new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
		}
	};
}
