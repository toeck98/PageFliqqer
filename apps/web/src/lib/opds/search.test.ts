import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appendFeed, buildCatalogFeed, safeFeedUrl } from './catalog.ts';
import type { SourceRoute } from './links.ts';
import { parseFeed } from './parse.ts';
import { fillSearchTemplate, hasSearch, readSearchDescription, searchTarget } from './search.ts';

const fixture = (name: string) =>
	readFileSync(
		new URL(`../../../../../packages/mock-opds/fixtures/${name}`, import.meta.url),
		'utf8'
	);

const kavita: SourceRoute = { flavor: 'kavita', proxyPrefix: '/opds/kavita' };

describe('Suche (FR-903)', () => {
	it('füllt die Vorlage mit kodiertem Suchbegriff', () => {
		expect(fillSearchTemplate('/x/series?query={searchTerms}', 'Mock Comic & Co')).toBe(
			'/x/series?query=Mock%20Comic%20%26%20Co'
		);
		expect(fillSearchTemplate('/s?q={searchTerms}&p={startPage?}', 'a')).toBe('/s?q=a');
	});

	it('Kavita: Beschreibung ergibt eine Adresse unter der Proxy-Route, ohne Schlüssel', () => {
		const description = readSearchDescription(fixture('kavita/search-description.xml'));
		const target = searchTarget(kavita, '/opds/kavita/search', description, 'comic');
		expect(target).toEqual({ ok: true, url: '/opds/kavita/series?query=comic' });
	});

	it('lehnt leere Begriffe, fehlende Vorlagen und fremde Hosts ab', () => {
		const description = readSearchDescription(fixture('kavita/search-description.xml'));
		expect(searchTarget(kavita, '/opds/kavita/search', description, '  ')).toEqual({
			ok: false,
			reason: 'empty'
		});
		expect(searchTarget(kavita, '/opds/kavita/search', null, 'a')).toEqual({
			ok: false,
			reason: 'no-template'
		});
		const foreign = { template: 'https://fremd.example/s?q={searchTerms}', type: '' };
		expect(searchTarget(kavita, '/opds/kavita/search', foreign, 'a')).toEqual({
			ok: false,
			reason: 'unreachable'
		});
	});

	it('liefert null für Text, der kein OpenSearch ist', () => {
		expect(readSearchDescription('<html/>')).toBeNull();
		expect(readSearchDescription('kein xml')).toBeNull();
	});

	it('ohne Such-Link im Feed ist die Suche aus', () => {
		const withSearch = buildCatalogFeed(
			kavita,
			'/opds/kavita/',
			parseFeed(fixture('kavita/root.xml'))
		);
		expect(withSearch.searchUrl).toBe('/opds/kavita/search');
		expect(hasSearch(withSearch)).toBe(true);
		const xml = fixture('kavita/root.xml').replace(/<link rel="search"[^>]*>/, '');
		const without = buildCatalogFeed(kavita, '/opds/kavita/', parseFeed(xml));
		expect(without.searchUrl).toBeNull();
		expect(hasSearch(without)).toBe(false);
	});
});

describe('Katalogmodell', () => {
	it('enthält für alle Fixtures keinen Schlüssel', () => {
		for (const [file, url] of [
			['root.xml', '/opds/kavita/'],
			['libraries.xml', '/opds/kavita/libraries'],
			['library-1-page1.xml', '/opds/kavita/libraries/1?pageNumber=1'],
			['series-1.xml', '/opds/kavita/series/1'],
			['series-5-epub.xml', '/opds/kavita/series/5'],
			['search-results.xml', '/opds/kavita/series?query=comic']
		] as const) {
			const feed = buildCatalogFeed(kavita, url, parseFeed(fixture(`kavita/${file}`)));
			const json = JSON.stringify(feed);
			expect(json, file).not.toContain('fixture-key');
			expect(json, file).not.toMatch(/apikey/i);
		}
	});

	it('markiert Links auf fremde Hosts als nicht erreichbar, ohne sie zu laden', () => {
		const generic: SourceRoute = { flavor: 'generic', proxyPrefix: '/opds/calibre' };
		const feed = buildCatalogFeed(
			generic,
			'/opds/calibre/',
			parseFeed(fixture('generic/spec-example.xml'))
		);
		const foreign = feed.entries.filter((e) => e.unreachable === 'foreign-host');
		expect(foreign.length).toBeGreaterThan(0);
		for (const entry of foreign) {
			expect(entry.navUrl).toBeNull();
			expect(entry.kind === 'readable').toBe(false);
		}
	});

	it('hängt nachgeladene Seiten an, ohne Streaming-Doppelte', () => {
		const first = buildCatalogFeed(
			kavita,
			'/opds/kavita/libraries/1?pageNumber=1',
			parseFeed(fixture('kavita/library-1-page1.xml'))
		);
		const second = buildCatalogFeed(
			kavita,
			'/opds/kavita/libraries/1?pageNumber=2',
			parseFeed(fixture('kavita/library-1-page2.xml'))
		);
		const merged = appendFeed(first, second);
		expect(merged.entries).toHaveLength(first.entries.length + second.entries.length);
		expect(merged.nextUrl).toBe(second.nextUrl);
	});

	it('safeFeedUrl lässt nur Pfade unter der Route der Quelle zu', () => {
		const start = '/opds/kavita/';
		expect(safeFeedUrl('/opds/kavita', '/opds/kavita/series/1?x=1')).toBe(
			'/opds/kavita/series/1?x=1'
		);
		for (const bad of [
			null,
			'',
			'/api/Series/all',
			'//fremd.example/opds/kavita/',
			'https://fremd.example/opds/kavita/',
			'/opds/kavita-evil/',
			'/opds/kavita/\\..\\x',
			'/opds/kavita/a\nb'
		]) {
			expect(safeFeedUrl('/opds/kavita', bad), String(bad)).toBe(start);
		}
	});
});
