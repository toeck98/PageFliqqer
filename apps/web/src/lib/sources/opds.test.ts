import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, OfflineError, UnauthorizedError } from './errors.ts';
import { createOpdsSource, type OpdsSource } from './opds.ts';
import { memoryOpdsStore, startOpdsTestEnv, type OpdsTestEnv } from './opds-test-env.ts';

let env: OpdsTestEnv;
beforeAll(async () => {
	env = await startOpdsTestEnv();
});
afterAll(() => env.close());
beforeEach(async () => {
	env.seen.length = 0;
	await fetch(`${env.opdsBase}/__mock/reset`, { method: 'POST' });
});

function make(options: { key?: string; fetch?: typeof fetch; maxWidth?: number } = {}) {
	const memory = memoryOpdsStore();
	const key = options.key ?? env.apiKey;
	const source = createOpdsSource({
		id: 'opds-kavita',
		name: 'Kavita',
		flavor: 'kavita',
		proxyPrefix: '/opds/kavita',
		authHeaders: () => ({ 'x-api-key': key }),
		store: memory.store,
		fetch: options.fetch ?? env.fetch,
		maxWidth: options.maxWidth === undefined ? undefined : () => options.maxWidth,
		search: true
	});
	return { source, ...memory };
}

async function toSeries1(source: OpdsSource) {
	return (await source.catalog.load('/opds/kavita/series/1')).feed;
}

describe('Katalog laden', () => {
	it('liest den Startkatalog über die Proxy-Route und sendet den Schlüssel nur im Header', async () => {
		const { source } = make();
		const { feed, fromCache } = await source.catalog.load(source.catalog.start());
		expect(fromCache).toBe(false);
		expect(feed.entries.length).toBeGreaterThan(3);
		expect(feed.searchUrl).toBe('/opds/kavita/search');
		expect(feed.entries.every((e) => e.navUrl?.startsWith('/opds/kavita/'))).toBe(true);
		expect(env.seen.every((u) => !u.includes(env.apiKey))).toBe(true);
	});

	it('schreibt Cover und Links ohne Schlüssel um und speichert nie den Roh-Feed', async () => {
		const { source, feeds, units } = make();
		const feed = await toSeries1(source);
		const json = [...feeds.values()].join('');
		expect(json).not.toContain(env.apiKey);
		expect(json).not.toContain('fixture-key');
		expect(json).not.toMatch(/apikey/i);
		expect(JSON.stringify([...units.values()])).not.toContain(env.apiKey);
		const covers = feed.entries.map((e) => e.coverUrl);
		expect(covers.every((c) => c?.startsWith('/api/Image/'))).toBe(true);
		expect(covers.every((c) => !c?.includes('apiKey'))).toBe(true);
	});

	it('merkt sich lesbare Einheiten und führt den doppelten "Continue"-Eintrag zusammen', async () => {
		const { source, units } = make();
		const feed = await toSeries1(source);
		expect(feed.entries.map((e) => e.title)).toEqual([
			'Mock Comic Eins - Band 1',
			'Mock Comic Eins - Band 2'
		]);
		expect([...units.keys()].sort()).toEqual(['opds-kavita:101', 'opds-kavita:103']);
		const unit = units.get('opds-kavita:101');
		expect(unit).toMatchObject({
			seriesKey: 'opds-kavita:1',
			volumeKey: 'opds-kavita:11',
			libraryKey: 'opds-kavita:1',
			pages: 30,
			lastReadPage: 14
		});
	});

	it('kennzeichnet Einträge ohne Page Streaming als nicht lesbar', async () => {
		const { source } = make();
		const feed = (await source.catalog.load('/opds/kavita/series/5')).feed;
		expect(feed.entries[0]?.kind).toBe('file-only');
		expect(feed.entries[0]?.stream).toBeNull();
	});

	it('blättert über rel=next', async () => {
		const { source } = make();
		const first = (await source.catalog.load('/opds/kavita/libraries/1?pageNumber=1')).feed;
		expect(first.nextUrl).toBe('/opds/kavita/libraries/1?pageNumber=2');
		const second = (await source.catalog.load(first.nextUrl as string)).feed;
		expect(second.nextUrl).toBeNull();
	});

	it('liefert besuchte Seiten offline aus dem Zwischenspeicher, unbesuchte nicht', async () => {
		const { source } = make({
			fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
				if (offline) throw new TypeError('Failed to fetch');
				return env.fetch(input, init);
			}) as typeof fetch
		});
		let offline = false;
		await source.catalog.load('/opds/kavita/series/1');
		offline = true;
		const cached = await source.catalog.load('/opds/kavita/series/1');
		expect(cached.fromCache).toBe(true);
		expect(cached.feed.entries).toHaveLength(2);
		await expect(source.catalog.load('/opds/kavita/series/5')).rejects.toBeInstanceOf(OfflineError);
	});

	it('meldet 401 bei falschem Schlüssel als UnauthorizedError', async () => {
		const { source } = make({ key: 'falscher-schluessel' });
		await expect(source.status()).rejects.toBeInstanceOf(UnauthorizedError);
	});

	it('lädt nur Pfade auf dem eigenen Host', async () => {
		const { source } = make();
		await expect(source.catalog.load('https://fremd.example/opds/kavita/')).rejects.toThrow();
		await expect(source.catalog.image('//fremd.example/x.png')).rejects.toThrow();
		expect(env.seen).toHaveLength(0);
	});
});

describe('Suche', () => {
	it('sucht über die OpenSearch-Beschreibung', async () => {
		const { source } = make();
		const start = (await source.catalog.load(source.catalog.start())).feed;
		const result = await source.catalog.search(start.searchUrl as string, 'comic');
		expect(result.feed.entries.length).toBeGreaterThan(0);
		expect(env.seen.some((u) => u.startsWith('/opds/kavita/series?query=comic'))).toBe(true);
		expect(env.seen.every((u) => !u.includes(env.apiKey))).toBe(true);
	});
});

describe('Seiten', () => {
	it('holt Seiten über die Vorlage, nullbasiert, ohne saveProgress', async () => {
		// Kavitas Page-Streaming-Link nennt {maxWidth} nicht (Quelltextbefund, siehe T-901): die Breite
		// bleibt weg, auch wenn die Quelle eine Breite kennt.
		const { source } = make({ maxWidth: 300 });
		await toSeries1(source);
		env.seen.length = 0;
		const blob = await source.fetchPage('opds-kavita:101', 2);
		expect(blob.type).toBe('image/png');
		const url = env.seen.at(-1) ?? '';
		expect(url).toContain('pageNumber=2');
		expect(url).not.toContain('maxWidth');
		expect(url).not.toMatch(/saveProgress/i);
		expect(url).not.toContain(env.apiKey);
		// Herunterladen und Vorladen verändern den Lesestand auf dem Server nicht (FR-906).
		expect(env.opds.progressWrites).toEqual([]);
	});

	it('beschreibt die Einheit aus pse:count und lässt Seiten außerhalb abweisen', async () => {
		const { source } = make();
		await toSeries1(source);
		const unit = await source.describeUnit('opds-kavita:101');
		expect(unit).toMatchObject({ pages: 30, format: 'image', lastReadPage: 14 });
		expect(unit.dimensions).toBeUndefined();
		await expect(source.fetchPage('opds-kavita:101', 30)).rejects.toThrow(RangeError);
		await expect(source.describeUnit('opds-kavita:999')).rejects.toBeInstanceOf(NotFoundError);
	});

	it('findet das nächste und vorherige Kapitel einer Serie', async () => {
		const { source } = make();
		await toSeries1(source);
		const base = {
			seriesKey: 'opds-kavita:1',
			volumeKey: 'opds-kavita:11',
			chapterKey: 'opds-kavita:101'
		};
		expect(await source.adjacentChapter({ ...base, direction: 'next' })).toBe('opds-kavita:103');
		expect(await source.adjacentChapter({ ...base, direction: 'prev' })).toBeNull();
	});
});

describe('Fähigkeiten', () => {
	it('meldet Page Streaming, keine Seitenmaße, Lesestand-Abgleich nur bei Kavita', () => {
		const { source } = make();
		expect(source.capabilities).toMatchObject({
			pageStreaming: true,
			pageDimensions: false,
			progressSync: true,
			search: true,
			fileDownload: false,
			epub: false
		});
		const generic = createOpdsSource({
			id: 'opds-calibre',
			name: 'Calibre',
			flavor: 'generic',
			proxyPrefix: '/opds/calibre',
			authHeaders: () => ({}),
			store: memoryOpdsStore().store
		});
		expect(generic.capabilities.progressSync).toBe(false);
		expect(generic.capabilities.search).toBe(false);
	});
});
