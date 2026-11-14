import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_IMAGE_ONLY_KEY, DEFAULT_KEY, createMockKavita } from './server.ts';
import { pngSize } from './png.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';

beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());
beforeEach(async () => {
	await fetch(`${base}/__mock/reset`, { method: 'POST' });
	await fetch(`${base}/__mock/config`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ latencyMs: 0, failRate: 0, requireApiKeyQuery: false })
	});
});

const get = (path: string, headers: Record<string, string> = { 'x-api-key': DEFAULT_KEY }) =>
	fetch(base + path, { headers });
const post = (path: string, body: unknown = {}) =>
	fetch(base + path, {
		method: 'POST',
		headers: { 'x-api-key': DEFAULT_KEY, 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
const progress = async (chapterId: number) =>
	(await (await get(`/api/Reader/get-progress?chapterId=${chapterId}`)).json()) as {
		pageNum: number;
		lastModifiedUtc: string;
	};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Authentifizierung', () => {
	it('lässt Health ohne Schlüssel zu', async () => {
		expect((await get('/api/Health', {})).status).toBe(200);
	});

	it('verlangt sonst den Header x-api-key', async () => {
		expect((await get('/api/Library/libraries', {})).status).toBe(401);
		expect((await get('/api/Library/libraries', { 'x-api-key': 'falsch' })).status).toBe(401);
		expect((await get('/api/Library/libraries')).status).toBe(200);
	});

	it('nimmt den Schlüssel auch als Query-Parameter an, ein leerer Parameter überstimmt den Header', async () => {
		expect((await get(`/api/Library/libraries?apiKey=${DEFAULT_KEY}`, {})).status).toBe(200);
		expect((await get('/api/Library/libraries?apiKey=')).status).toBe(401);
	});

	it('behält die Standardwerte, wenn Optionen ausdrücklich undefined sind', async () => {
		const m = createMockKavita({ apiKey: undefined, latencyMs: undefined });
		const port = await m.listen(0);
		const r = await fetch(`http://127.0.0.1:${port}/api/Library/libraries`, {
			headers: { 'x-api-key': DEFAULT_KEY }
		});
		expect(r.status).toBe(200);
		await m.close();
	});

	it('lässt den Image-only-Schlüssel nur für Bilder und Buch-Ressourcen gelten', async () => {
		const k = DEFAULT_IMAGE_ONLY_KEY;
		expect((await get(`/api/Book/401/book-resources?apiKey=${k}&file=cover.svg`, {})).status).toBe(
			200
		);
		expect((await get(`/api/Library/libraries?apiKey=${k}`, {})).status).toBe(401);
	});
});

describe('Bibliothek', () => {
	it('liefert zwei Bibliotheken und paginiert Serien mit Pagination-Header', async () => {
		const libs = (await (await get('/api/Library/libraries')).json()) as unknown[];
		expect(libs).toHaveLength(2);

		const res = await post('/api/Series/v2?PageNumber=2&PageSize=2', {
			statements: [],
			combination: 1,
			limitTo: 0
		});
		const items = (await res.json()) as { name: string }[];
		expect(items).toHaveLength(2);
		expect(JSON.parse(res.headers.get('pagination') ?? '{}')).toEqual({
			currentPage: 2,
			itemsPerPage: 2,
			totalItems: 5,
			totalPages: 3
		});
	});

	it('filtert Serien nach Bibliothek (Feld 19)', async () => {
		const res = await post('/api/Series/v2', {
			statements: [{ comparison: 0, field: 19, value: '1' }]
		});
		expect(((await res.json()) as unknown[]).length).toBe(2);
	});

	it('beantwortet Pfade ohne Beachtung der Schreibweise, im strikten Modus nicht', async () => {
		expect((await get('/api/library/LIBRARIES')).status).toBe(200);
		const strict = createMockKavita({ strictCase: true });
		const port = await strict.listen(0);
		const r = await fetch(`http://127.0.0.1:${port}/api/library/libraries`, {
			headers: { 'x-api-key': DEFAULT_KEY }
		});
		expect(r.status).toBe(404);
		await strict.close();
	});
});

describe('Reader', () => {
	it('liefert chapter-info mit Seitenmaßen und einer breiten Seite', async () => {
		const info = (await (
			await get('/api/Reader/chapter-info?chapterId=101&includeDimensions=true')
		).json()) as {
			pages: number;
			pageDimensions: { pageNumber: number; isWide: boolean; width: number }[];
		};
		expect(info.pages).toBe(30);
		expect(info.pageDimensions).toHaveLength(30);
		expect(info.pageDimensions.filter((d) => d.isWide).map((d) => d.pageNumber)).toEqual([14]);
		expect(info.pageDimensions[14]?.width).toBe(240);
	});

	it('liefert doublePairs als Objekt (nicht als Array), breite Seite allein', async () => {
		const info = (await (
			await get('/api/Reader/chapter-info?chapterId=101&includeDimensions=true')
		).json()) as { doublePairs: Record<string, number> };
		expect(Array.isArray(info.doublePairs)).toBe(false);
		expect(Object.keys(info.doublePairs)).toHaveLength(30);
		const v = info.doublePairs;
		expect(v['0']).toBe(v['1']); // erstes Paar
		expect(v['13']).not.toBe(v['14']); // breite Seite steht allein
		expect(v['14']).not.toBe(v['15']);
	});

	it('liefert Seitenbilder als PNG in den angegebenen Maßen', async () => {
		const res = await get('/api/Reader/image?chapterId=101&page=14');
		expect(res.headers.get('content-type')).toBe('image/png');
		expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual({ width: 240, height: 180 });
		expect((await get('/api/Reader/image?chapterId=101&page=30')).status).toBe(404);
	});

	it('bildet auf Wunsch die Pflicht des apiKey-Parameters nach', async () => {
		await fetch(`${base}/__mock/config`, {
			method: 'POST',
			body: JSON.stringify({ requireApiKeyQuery: true })
		});
		expect((await get('/api/Reader/image?chapterId=101&page=0')).status).toBe(400);
		expect(
			(await get(`/api/Reader/image?chapterId=101&page=0&apiKey=${DEFAULT_KEY}`, {})).status
		).toBe(200);
	});

	it('ermittelt vorheriges und nächstes Kapitel (-1 am Rand)', async () => {
		expect(
			await (
				await get('/api/Reader/next-chapter?seriesId=1&volumeId=11&currentChapterId=101')
			).json()
		).toBe(-1);
		expect(
			await (
				await get('/api/Reader/prev-chapter?seriesId=1&volumeId=11&currentChapterId=101')
			).json()
		).toBe(-1);
	});
});

describe('Lesefortschritt (Semantik aus dem Kavita-Quelltext)', () => {
	it('legt bei pageNum 0 ohne Vorgänger keinen Eintrag an', async () => {
		await post('/api/Reader/progress', { chapterId: 101, pageNum: 0 });
		expect((await progress(101)).pageNum).toBe(0);
		expect(
			(
				(await (await get('/api/Reader/get-progress?chapterId=101')).json()) as {
					lastModifiedUtc: string;
				}
			).lastModifiedUtc
		).toBe('0001-01-01T00:00:00');
	});

	it('begrenzt pageNum auf die Seitenzahl und wertet pageNum == Seitenzahl als gelesen', async () => {
		await post('/api/Reader/progress', { chapterId: 101, pageNum: 99 });
		expect((await progress(101)).pageNum).toBe(30);
		const vols = (await (await get('/api/Series/volumes?seriesId=1')).json()) as {
			chapters: { id: number; pages: number; pagesRead: number }[];
		}[];
		const c = vols[0]?.chapters[0];
		expect(c?.pagesRead).toBe(c?.pages);
	});

	it('lässt lastModifiedUtc bei unverändertem Wert stehen, setzt es bei Änderung neu und ignoriert den Body-Wert', async () => {
		await post('/api/Reader/progress', {
			chapterId: 101,
			pageNum: 3,
			lastModifiedUtc: '2000-01-01T00:00:00Z'
		});
		const first = await progress(101);
		expect(first.lastModifiedUtc.startsWith('2000')).toBe(false);
		await wait(20);
		await post('/api/Reader/progress', { chapterId: 101, pageNum: 3 });
		expect((await progress(101)).lastModifiedUtc).toBe(first.lastModifiedUtc);
		await wait(20);
		await post('/api/Reader/progress', { chapterId: 101, pageNum: 4 });
		expect((await progress(101)).lastModifiedUtc).not.toBe(first.lastModifiedUtc);
	});

	it('speichert bookScrollId und mark-chapter-read', async () => {
		await post('/api/Reader/progress', { chapterId: 401, pageNum: 2, bookScrollId: 'id("p-2-1")' });
		const p = (await (await get('/api/Reader/get-progress?chapterId=401')).json()) as {
			bookScrollId: string;
		};
		expect(p.bookScrollId).toBe('id("p-2-1")');
		await post('/api/Reader/mark-chapter-read', { seriesId: 5, chapterId: 401 });
		expect((await progress(401)).pageNum).toBe(5);
	});
});

describe('Gelesen-Status, Sammlungen und Merkliste (T-606)', () => {
	it('markiert Kapitel, Band und Serie als gelesen und wieder als ungelesen', async () => {
		await post('/api/Reader/mark-chapter-read', { seriesId: 1, chapterId: 101 });
		expect((await progress(101)).pageNum).toBe(30);
		await post('/api/Reader/mark-multiple-unread', {
			seriesId: 1,
			chapterIds: [101],
			volumeIds: []
		});
		expect((await progress(101)).pageNum).toBe(0);

		await post('/api/Reader/mark-volume-read', { seriesId: 1, volumeId: 11 });
		expect((await progress(101)).pageNum).toBe(30);
		await post('/api/Reader/mark-volume-unread', { seriesId: 1, volumeId: 11 });
		expect((await progress(101)).pageNum).toBe(0);

		await post('/api/Reader/mark-read', { seriesId: 1 });
		expect((await progress(101)).pageNum).toBe(30);
		await post('/api/Reader/mark-unread', { seriesId: 1 });
		expect((await progress(101)).pageNum).toBe(0);
	});

	it('lehnt eine unbekannte Serie beim Markieren ab', async () => {
		expect((await post('/api/Reader/mark-read', { seriesId: 999 })).status).toBe(400);
	});

	it('liefert die Sammlung und ihre Serien seitenweise', async () => {
		const collections = (await (await get('/api/Collection')).json()) as { id: number }[];
		expect(collections.map((c) => c.id)).toEqual([1]);
		const response = await get(
			'/api/Series/series-by-collection?collectionId=1&PageNumber=1&PageSize=1'
		);
		const series = (await response.json()) as { id: number }[];
		expect(series.map((s) => s.id)).toEqual([1]);
		expect(JSON.parse(response.headers.get('Pagination') ?? '{}')).toMatchObject({
			totalItems: 2,
			totalPages: 2
		});
		expect((await get('/api/Series/series-by-collection?collectionId=99')).status).toBe(404);
	});

	it('liefert die Merkliste', async () => {
		const wanted = (await (await post('/api/want-to-read/v2?PageNumber=1&PageSize=10')).json()) as {
			id: number;
		}[];
		expect(wanted.map((s) => s.id)).toEqual([2]);
	});
});

describe('Leseliste über zwei Serien', () => {
	it('liefert die Einträge in Listenreihenfolge', async () => {
		const items = (await (await get('/api/ReadingList/items?readingListId=1')).json()) as {
			order: number;
			seriesId: number;
			chapterId: number;
		}[];
		expect(items.map((i) => i.chapterId)).toEqual([101, 102]);
		expect(new Set(items.map((i) => i.seriesId)).size).toBe(2);
		expect(
			await (await get('/api/ReadingList/next-chapter?currentChapterId=101&readingListId=1')).json()
		).toBe(102);
		expect(
			await (await get('/api/ReadingList/next-chapter?currentChapterId=102&readingListId=1')).json()
		).toBe(-1);
	});

	it('kann Einträge verschieben', async () => {
		const items = (await (await get('/api/ReadingList/items?readingListId=1')).json()) as {
			id: number;
		}[];
		await post('/api/ReadingList/update-position', {
			readingListId: 1,
			readingListItemId: items[1]?.id,
			fromPosition: 1,
			toPosition: 0
		});
		const after = (await (await get('/api/ReadingList/items?readingListId=1')).json()) as {
			chapterId: number;
		}[];
		expect(after.map((i) => i.chapterId)).toEqual([102, 101]);
	});
});

describe('EPUB', () => {
	it('liefert book-info, Inhaltsverzeichnis und Seiten mit Ressourcen-URLs nach Kavita-Vorbild', async () => {
		const info = (await (await get('/api/Book/401/book-info')).json()) as { pages: number };
		expect(info.pages).toBe(5);
		expect(((await (await get('/api/Book/401/chapters')).json()) as unknown[]).length).toBe(5);
		const res = await get('/api/Book/401/book-page?page=1');
		// Gemessen (T-008): rohes HTML als Text, kein JSON-String.
		expect(res.headers.get('content-type')).toContain('text/html');
		const html = await res.text();
		// Kavita bettet einen eigenen Schlüssel und kleingeschriebene Pfade in die URLs ein.
		expect(html).toMatch(
			/src="\/\/127\.0\.0\.1:\d+\/api\/book\/401\/book-resources\?apiKey=[^&]+&file=cover\.svg"/
		);
		expect(html).not.toContain(DEFAULT_KEY);
		expect(html).toContain(DEFAULT_IMAGE_ONLY_KEY);
	});
});

describe('Fehler und Verzögerungen', () => {
	it('liefert auf Wunsch einen festen Fehlerstatus', async () => {
		expect(
			(await get('/api/Library/libraries', { 'x-api-key': DEFAULT_KEY, 'x-mock-status': '503' }))
				.status
		).toBe(503);
	});

	it('streut Fehler nach Konfiguration ein und verzögert Antworten', async () => {
		await fetch(`${base}/__mock/config`, {
			method: 'POST',
			body: JSON.stringify({ failRate: 1, failStatus: 502 })
		});
		expect((await get('/api/Library/libraries')).status).toBe(502);
		await fetch(`${base}/__mock/config`, {
			method: 'POST',
			body: JSON.stringify({ failRate: 0, latencyMs: 60 })
		});
		const t = Date.now();
		await get('/api/Library/libraries');
		expect(Date.now() - t).toBeGreaterThanOrEqual(55);
	});
});

describe('Vertrag', () => {
	it('beantwortet jeden Endpunkt aus plan.yaml (api_contract) mit einem anderen Status als 404/405 für den Pfad', async () => {
		const yaml = readFileSync(new URL('../../../plan/plan.yaml', import.meta.url), 'utf8');
		const section = yaml.slice(
			yaml.indexOf('api_contract:'),
			yaml.indexOf('enums:', yaml.indexOf('api_contract:'))
		);
		const eps = [
			...section.matchAll(/\{id: (A-\d+), method: (\w+), path: (?:"([^"]+)"|([^,}]+))/g)
		].map((m) => ({
			id: m[1],
			method: m[2] as string,
			path: (m[3] ?? m[4]) as string
		}));
		expect(eps.length).toBe(59);
		const missing: string[] = [];
		for (const e of eps) {
			const path = e.path.replace('{seriesId}', '1').replace('{chapterId}', '401');
			const res = await fetch(
				`${base}${path}?chapterId=101&seriesId=1&volumeId=11&readingListId=1`,
				{
					method: e.method,
					headers: { 'x-api-key': DEFAULT_KEY, 'content-type': 'application/json' },
					body: e.method === 'GET' ? undefined : '{}'
				}
			);
			// 404 mit JSON-Titel kommt von Fachfehlern (unbekannte Seite), "Not found"/405 vom Router
			const text = await res.text();
			if (res.status === 405 || (res.status === 404 && text.includes('"Not found"')))
				missing.push(`${e.id} ${e.method} ${e.path}`);
		}
		expect(missing).toEqual([]);
	});
});
