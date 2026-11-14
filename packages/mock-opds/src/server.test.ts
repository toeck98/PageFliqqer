import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pngSize } from './png.ts';
import { createMockOpds, DEFAULT_KEY, FIXTURE_KEY } from './server.ts';

const mock = createMockOpds();
let base = '';

beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());
beforeEach(async () => {
	await fetch(`${base}/__mock/reset`, { method: 'POST' });
});

const opds = (rest = '') => `${base}/api/opds/${DEFAULT_KEY}${rest}`;

describe('Feeds', () => {
	it('liefert den Startkatalog und setzt den eingestellten Schlüssel ein', async () => {
		const res = await fetch(opds());
		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('application/atom+xml');
		const xml = await res.text();
		expect(xml).toContain('<feed');
		expect(xml).toContain(DEFAULT_KEY);
		expect(xml).not.toContain(FIXTURE_KEY);
	});

	it('kennt Bibliothek mit Blättern, Serie, Suche und Suchbeschreibung', async () => {
		const page1 = await (await fetch(opds('/libraries/1?pageNumber=1'))).text();
		const page2 = await (await fetch(opds('/libraries/1?pageNumber=2'))).text();
		expect(page1).toContain('rel="next"');
		expect(page2).not.toContain('rel="next"');
		expect((await fetch(opds('/series/1'))).status).toBe(200);
		expect((await fetch(opds('/series?query=comic'))).status).toBe(200);
		const description = await fetch(opds('/search'));
		expect(description.headers.get('content-type')).toContain('opensearchdescription+xml');
	});

	it('antwortet auf einen unbekannten Pfad mit 404', async () => {
		expect((await fetch(opds('/gibt-es-nicht'))).status).toBe(404);
		expect((await fetch(`${base}/api/Series/all`)).status).toBe(404);
	});
});

describe('Anmeldung', () => {
	it('verlangt den Schlüssel im Pfad (401 sonst)', async () => {
		expect((await fetch(`${base}/api/opds/falsch`)).status).toBe(401);
		expect((await fetch(`${base}/api/opds/`)).status).toBe(401);
		expect((await fetch(`${base}/api/opds/falsch/image?chapterId=101&pageNumber=0`)).status).toBe(
			401
		);
	});
});

describe('Page Streaming', () => {
	const image = (query: string, init?: RequestInit) =>
		fetch(opds(`/image?libraryId=1&seriesId=1&volumeId=11&chapterId=101&${query}`), init);

	it('liefert nullbasiert Seitenbilder', async () => {
		const first = await image('pageNumber=0');
		expect(first.status).toBe(200);
		expect(first.headers.get('content-type')).toBe('image/png');
		const size = pngSize(new Uint8Array(await first.arrayBuffer()));
		expect(size).toEqual({ width: 600, height: 900 });
		expect((await image('pageNumber=29')).status).toBe(200);
		expect((await image('pageNumber=30')).status).toBe(400);
	});

	it('liefert die breite Seite 14 in doppelter Breite', async () => {
		const res = await image('pageNumber=14');
		const size = pngSize(new Uint8Array(await res.arrayBuffer()));
		expect(size).toEqual({ width: 1200, height: 900 });
	});

	it('wertet maxWidth aus und vergrößert nie', async () => {
		const small = pngSize(
			new Uint8Array(await (await image('pageNumber=0&maxWidth=300')).arrayBuffer())
		);
		expect(small).toEqual({ width: 300, height: 450 });
		const large = pngSize(
			new Uint8Array(await (await image('pageNumber=0&maxWidth=4000')).arrayBuffer())
		);
		expect(large?.width).toBe(600);
	});

	it('speichert einen Lesestand, außer bei User-Agent "Panels" ohne saveProgress', async () => {
		await image('pageNumber=3');
		expect(mock.progressWrites).toEqual([{ chapterId: 101, page: 3 }]);

		await image('pageNumber=4', { headers: { 'user-agent': 'Panels (PageFliqqer)' } });
		expect(mock.progressWrites).toHaveLength(1);

		await image('pageNumber=5&saveProgress=true', {
			headers: { 'user-agent': 'Panels (PageFliqqer)' }
		});
		expect(mock.progressWrites).toHaveLength(2);

		const state = (await (await fetch(`${base}/__mock/state`)).json()) as {
			progressWrites: unknown[];
		};
		expect(state.progressWrites).toHaveLength(2);
	});

	it('lehnt unbekannte Kapitel ab', async () => {
		const res = await fetch(opds('/image?chapterId=999&pageNumber=0'));
		expect(res.status).toBe(404);
	});
});

describe('Testwerkzeuge', () => {
	it('x-mock-status erzwingt einen Fehler', async () => {
		const res = await fetch(opds(), { headers: { 'x-mock-status': '503' } });
		expect(res.status).toBe(503);
	});
});
