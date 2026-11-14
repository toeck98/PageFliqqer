import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	isInsideSource,
	leaksKey,
	resolveLink,
	sourceStartUrl,
	type SourceRoute
} from './links.ts';
import {
	OpdsParseError,
	findLink,
	parseFeed,
	parseSearchDescription,
	streamLink,
	type OpdsFeed
} from './parse.ts';
import {
	fillPseTemplate,
	kavitaStreamIds,
	lastReadToPage,
	maxWidthFor,
	resolveStream
} from './pse.ts';
import { MAX_DEPTH, XmlParseError, parseXml } from './xml.ts';

const FIXTURES = fileURLToPath(
	new URL('../../../../../packages/mock-opds/fixtures/', import.meta.url)
);
const read = (name: string) => readFileSync(`${FIXTURES}${name}`, 'utf8');

/** Platzhalter, der in den Fixtures an der Stelle des Auth Keys steht (kein echter Schlüssel). */
const PLACEHOLDER_KEY = 'fixture-key-0000000000000000';

const KAVITA: SourceRoute = { flavor: 'kavita', proxyPrefix: '/opds/kavita' };
const GENERIC: SourceRoute = { flavor: 'generic', proxyPrefix: '/opds/example' };

const KAVITA_FILES = [
	'kavita/root.xml',
	'kavita/libraries.xml',
	'kavita/library-1-page1.xml',
	'kavita/library-1-page2.xml',
	'kavita/series-1.xml',
	'kavita/series-5-epub.xml',
	'kavita/search-results.xml'
];

describe('Fixtures', () => {
	it('enthalten keinen Auth Key: nur der Platzhalter steht an Schlüsselstellen', () => {
		const files = [
			...readdirSync(`${FIXTURES}kavita`).map((f) => `kavita/${f}`),
			...readdirSync(`${FIXTURES}generic`).map((f) => `generic/${f}`)
		];
		expect(files.length).toBeGreaterThanOrEqual(9);
		for (const file of files) {
			const text = read(file);
			for (const [, segment] of text.matchAll(/\/api\/opds\/([^/"?<\s]+)/gi)) {
				expect(segment, `${file}: Schlüsselsegment`).toBe(PLACEHOLDER_KEY);
			}
			for (const [, value] of text.matchAll(/apiKey=([^&"<\s]*)/g)) {
				expect(['', PLACEHOLDER_KEY, 'platzhalter'], `${file}: apiKey`).toContain(value);
			}
		}
	});
});

describe('parseFeed: Kavita-Feeds', () => {
	it.each(KAVITA_FILES)('%s wird fehlerfrei gewandelt', (file) => {
		const feed = parseFeed(read(file));
		expect(feed.title).not.toBe('');
		expect(findLink(feed.links, 'start')).toBeDefined();
		expect(findLink(feed.links, 'search')?.type).toBe('application/opensearchdescription+xml');
	});

	it('Wurzel: sechs Navigationseinträge', () => {
		const feed = parseFeed(read('kavita/root.xml'));
		expect(feed.kind).toBe('navigation');
		expect(feed.entries.map((e) => e.kind)).toEqual(Array(6).fill('navigation'));
		expect(feed.entries.map((e) => e.title)).toContain('All Libraries');
	});

	it('Bibliothek: Blättern über rel=next, Gesamtzahl und Seitengröße', () => {
		const first = parseFeed(read('kavita/library-1-page1.xml'));
		expect(first.kind).toBe('acquisition');
		expect(first.totalResults).toBe(25);
		expect(first.itemsPerPage).toBe(20);
		expect(first.startIndex).toBe(1);
		expect(findLink(first.links, 'next')?.href).toContain('pageNumber=2');
		expect(findLink(first.links, 'prev')).toBeUndefined();
		const second = parseFeed(read('kavita/library-1-page2.xml'));
		expect(findLink(second.links, 'next')).toBeUndefined();
		expect(findLink(second.links, 'prev')?.href).toContain('pageNumber=1');
	});

	it('Serieneintrag: Titel, Autor, Genre, Zusammenfassung, Cover und Navigationslink', () => {
		const entry = parseFeed(read('kavita/library-1-page1.xml')).entries[0]!;
		expect(entry.title).toBe('Mock Comic Eins');
		expect(entry.authors).toEqual(['Erika Beispiel']);
		expect(entry.categories).toEqual(['Abenteuer']);
		expect(entry.summary).toContain('Eine erfundene Testserie');
		expect(entry.kind).toBe('navigation');
		expect(findLink(entry.links, 'image')?.href).toContain('series-cover?seriesId=1');
		expect(findLink(entry.links, 'thumbnail')).toBeDefined();
	});

	it('Serie: lesbare Einträge mit Page Streaming, Seitenzahl und Lesestand (pse:lastRead)', () => {
		const feed = parseFeed(read('kavita/series-1.xml'));
		expect(feed.entries.map((e) => e.kind)).toEqual(['readable', 'readable', 'readable']);
		// "Continue from" und der Band selbst tragen dieselbe Kennung (so erzeugt es Kavita).
		expect(feed.entries[0]!.id).toBe(feed.entries[1]!.id);
		const stream = streamLink(feed.entries[1]!.links)!;
		expect(stream.pse).toEqual({ count: 30, lastRead: 14, lastReadDate: '2026-11-13T21:15:00' });
		expect(stream.href).toContain('pageNumber={pageNumber}');
		expect(feed.entries[1]!.format).toBe('Archive');
		expect(feed.entries[1]!.extent).toBe('4.2 MB');
		// Ein Band ohne Lesestand hat keinen lastRead.
		expect(streamLink(feed.entries[2]!.links)!.pse!.lastRead).toBeNull();
	});

	it('EPUB ohne Page Streaming ist "nur Datei" (FR-904: als nicht lesbar zu kennzeichnen)', () => {
		const entry = parseFeed(read('kavita/series-5-epub.xml')).entries[0]!;
		expect(entry.kind).toBe('file-only');
		expect(streamLink(entry.links)).toBeUndefined();
		expect(findLink(entry.links, 'acquisition')?.type).toBe('application/epub+zip');
	});

	it('OpenSearch-Beschreibung: Vorlage mit {searchTerms}', () => {
		const description = parseSearchDescription(read('kavita/search-description.xml'));
		expect(description?.template).toBe(`/api/opds/${PLACEHOLDER_KEY}/series?query={searchTerms}`);
		expect(description?.type).toContain('atom+xml');
	});

	it('OpenSearch ohne Vorlage liefert null; ein Feed ist keine Beschreibung', () => {
		expect(
			parseSearchDescription(
				'<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/" />'
			)
		).toBeNull();
		expect(() => parseSearchDescription(read('kavita/root.xml'))).toThrow(OpdsParseError);
	});

	it('doppelt maskierte Entitäten in Paginierungs-Links werden aufgelöst', () => {
		const feed = parseFeed(
			'<feed xmlns="http://www.w3.org/2005/Atom"><link rel="next" href="/api/opds/K/series?query=a&amp;amp;pageNumber=2"/></feed>'
		);
		expect(feed.links[0]!.href).toBe('/api/opds/K/series?query=a&pageNumber=2');
	});
});

describe('parseFeed: allgemeine Feeds und Fehler', () => {
	it('liest das Beispiel nach Spezifikation; Text bleibt Text', () => {
		const feed = parseFeed(read('generic/spec-example.xml'));
		expect(feed.title).toBe('Beispielkatalog & Co. <b>fett</b>');
		const book = feed.entries.find((e) => e.id === 'urn:example:book:1')!;
		expect(book.summary).toBe('Ein erfundener Band. <img src=x onerror=alert(1)>');
		expect(book.kind).toBe('readable');
		expect(book.format).toBe('cbz');
		expect(feed.entries.find((e) => e.id === 'urn:example:book:2')!.kind).toBe('file-only');
		expect(feed.entries.find((e) => e.id === 'urn:example:nav:1')!.kind).toBe('navigation');
	});

	it('wirft OpdsParseError bei Text, der kein Atom-Feed ist', () => {
		expect(() => parseFeed('')).toThrow(OpdsParseError);
		expect(() => parseFeed('<html><body/></html>')).toThrow(OpdsParseError);
		expect(() => parseFeed('<feed xmlns="urn:other"/>')).toThrow(OpdsParseError);
		expect(() => parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry></feed>')).toThrow(
			OpdsParseError
		);
	});

	it('ein Link ohne Adresse wird übergangen, ein Eintrag ohne Links ist "info"', () => {
		const feed = parseFeed(
			'<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>x</title><link rel="subsection"/></entry></feed>'
		);
		expect(feed.entries[0]!.links).toEqual([]);
		expect(feed.entries[0]!.kind).toBe('info');
	});

	it('Streaming-Link ohne pse:count gilt nicht als lesbar', () => {
		const feed = parseFeed(
			'<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>1</id><title>x</title><link rel="http://vaemendis.net/opds-pse/stream" href="/p/{pageNumber}"/></entry></feed>'
		);
		expect(feed.entries[0]!.kind).toBe('info');
	});
});

describe('XML-Leser', () => {
	it('löst Namensräume über URI statt über Präfix auf', () => {
		const root = parseXml(
			'<a:r xmlns:a="urn:a" xmlns:b="urn:b"><b:c b:x="1" y="2">t &amp; &#x41;&#66;</b:c></a:r>'
		);
		expect(root).toMatchObject({ name: 'r', ns: 'urn:a' });
		const child = root.children[0]!;
		expect(child).toMatchObject({ name: 'c', ns: 'urn:b', text: 't & AB' });
		expect(child.attrs.get('{urn:b}x')).toBe('1');
		expect(child.attrs.get('y')).toBe('2');
	});

	it('lehnt DOCTYPE und eigene Entitäten ab (kein Entity-Bomb)', () => {
		const bomb =
			'<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]><lolz>&lol2;</lolz>';
		expect(() => parseXml(bomb)).toThrow(XmlParseError);
		expect(() => parseXml('<r>&eigene;</r>')).toThrow(XmlParseError);
		expect(() => parseXml('<r>&#0;</r>')).toThrow(XmlParseError);
	});

	it('lehnt zu tiefe Verschachtelung, doppelte Attribute und unbekannte Präfixe ab', () => {
		const deep = '<a>'.repeat(MAX_DEPTH + 1) + '</a>'.repeat(MAX_DEPTH + 1);
		expect(() => parseXml(deep)).toThrow(XmlParseError);
		expect(() => parseXml('<r a="1" a="2"/>')).toThrow(XmlParseError);
		expect(() => parseXml('<x:r/>')).toThrow(XmlParseError);
		expect(() => parseXml('<r/><s/>')).toThrow(XmlParseError);
	});

	it('liest CDATA, Kommentare und Byte-Order-Mark', () => {
		const root = parseXml('﻿<?xml version="1.0"?><!-- c --><r><![CDATA[<b>&amp;</b>]]></r>');
		expect(root.text).toBe('<b>&amp;</b>');
	});
});

describe('Links umschreiben', () => {
	it('Kavita: jedes Segment mit Schlüssel verschwindet, alle Fixture-Links bleiben erreichbar', () => {
		let checked = 0;
		for (const file of KAVITA_FILES) {
			const feedUrl = '/opds/kavita/';
			const feed = parseFeed(read(file));
			const links = [...feed.links, ...feed.entries.flatMap((e) => e.links)];
			for (const link of links) {
				if (link.kind === 'self') continue;
				const result = resolveLink(KAVITA, feedUrl, link.href.replace(/\{pageNumber\}/g, '0'));
				expect(result.ok, `${file}: ${link.href}`).toBe(true);
				if (result.ok) {
					expect(leaksKey(result.url, PLACEHOLDER_KEY), result.url).toBe(false);
					expect(
						result.url.startsWith('/opds/kavita') || result.url.startsWith('/api/Image/')
					).toBe(true);
					checked++;
				}
			}
		}
		expect(checked).toBeGreaterThan(40);
	});

	it.each([
		['/api/opds/K', '/opds/kavita/'],
		['/api/opds/K/', '/opds/kavita/'],
		['/api/opds/', '/opds/kavita/'],
		['/api/opds/K/libraries/1?pageNumber=2', '/opds/kavita/libraries/1?pageNumber=2'],
		// Basisadresse von Kavita (Server-Einstellung BaseUrl): Pfadpräfix vor /api/opds fällt weg.
		['/kavita/api/opds/K/series/9', '/opds/kavita/series/9'],
		['/API/OPDS/K/series/9', '/opds/kavita/series/9'],
		['/api/image/series-cover?seriesId=1&apiKey=K', '/api/Image/series-cover?seriesId=1'],
		['/api/image/chapter-cover?apiKey=K&chapterId=7', '/api/Image/chapter-cover?chapterId=7'],
		['series/2', '/opds/kavita/series/2']
	])('Kavita: %s -> %s', (href, expected) => {
		expect(resolveLink(KAVITA, '/opds/kavita/', href)).toEqual({ ok: true, url: expected });
	});

	it('Kavita: Adressen anderer Hosts, anderer Schemata und fremder Pfade sind nicht erreichbar', () => {
		const r = (href: string) => resolveLink(KAVITA, '/opds/kavita/', href);
		expect(r('https://fremd.example/api/opds/K/series/1')).toEqual({
			ok: false,
			reason: 'foreign-host'
		});
		expect(r('//fremd.example/x')).toEqual({ ok: false, reason: 'foreign-host' });
		expect(r('javascript:alert(1)')).toEqual({ ok: false, reason: 'scheme' });
		expect(r('data:image/png;base64,AAAA')).toEqual({ ok: false, reason: 'scheme' });
		expect(r('/api/Admin/users')).toEqual({ ok: false, reason: 'outside-source' });
		expect(r('/andere/seite')).toEqual({ ok: false, reason: 'outside-source' });
		expect(r('http://user:pw@host/x')).toEqual({ ok: false, reason: 'invalid' });
		// Ausbrechen über ".." landet außerhalb der Route.
		expect(r('../../api/Admin/x')).toEqual({ ok: false, reason: 'outside-source' });
	});

	it('eigene Herkunft: absolute Adressen dorthin gelten als eigene, andere nicht', () => {
		const route: SourceRoute = { ...KAVITA, ownOrigin: 'https://reader.example' };
		expect(
			resolveLink(
				route,
				'https://reader.example/opds/kavita/',
				'https://reader.example/api/opds/K/series/1'
			)
		).toEqual({ ok: true, url: '/opds/kavita/series/1' });
		expect(
			resolveLink(
				route,
				'https://reader.example/opds/kavita/',
				'https://kavita.lan:5000/api/opds/K/x'
			)
		).toEqual({ ok: false, reason: 'foreign-host' });
	});

	it('allgemeine Quelle: nur Adressen unter der Proxy-Route, Schlüssel-Parameter entfernt', () => {
		const feed = parseFeed(read('generic/spec-example.xml'));
		const base = '/opds/example/';
		const hrefOf = (id: string, kind: string) =>
			feed.entries.find((e) => e.id === id)!.links.find((l) => l.kind === kind)!.href;
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:nav:1', 'subsection'))).toEqual({
			ok: true,
			url: '/opds/example/new?sort=title'
		});
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:book:1', 'image'))).toEqual({
			ok: true,
			url: '/opds/example/books/1/cover'
		});
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:book:1', 'thumbnail'))).toEqual({
			ok: true,
			url: '/opds/example/books/1/thumb'
		});
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:nav:2', 'subsection'))).toEqual({
			ok: false,
			reason: 'foreign-host'
		});
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:nav:3', 'subsection'))).toEqual({
			ok: false,
			reason: 'scheme'
		});
		expect(resolveLink(GENERIC, base, hrefOf('urn:example:nav:3', 'image'))).toEqual({
			ok: false,
			reason: 'scheme'
		});
		// Weder der Pfad einer anderen Route noch die Wurzel der App gehören zur Quelle.
		expect(resolveLink(GENERIC, base, '/opds/kavita/series/1')).toEqual({
			ok: false,
			reason: 'outside-source'
		});
		expect(resolveLink(GENERIC, base, '/')).toEqual({ ok: false, reason: 'outside-source' });
	});

	it('Hilfen: Startadresse und Zugehörigkeit', () => {
		expect(sourceStartUrl('/opds/kavita')).toBe('/opds/kavita/');
		expect(sourceStartUrl('opds/kavita/')).toBe('/opds/kavita/');
		expect(isInsideSource('/opds/kavita', '/opds/kavita/series/1?x=1')).toBe(true);
		expect(isInsideSource('/opds/kavita', '/opds/kavita2/series/1')).toBe(false);
		expect(leaksKey('/x?apiKey=1')).toBe(true);
		expect(leaksKey('/a/secret123/b', 'secret123')).toBe(true);
		expect(leaksKey('/a/b')).toBe(false);
	});
});

describe('Page Streaming', () => {
	const series = parseFeed(read('kavita/series-1.xml'));
	const stream = (entry: number) => streamLink(series.entries[entry]!.links)!;

	it('Kavita: Vorlage unter der Proxy-Route, ohne Schlüssel, ohne maxWidth', () => {
		const result = resolveStream(KAVITA, '/opds/kavita/series/1', stream(1))!;
		expect(result.template).toBe(
			'/opds/kavita/image?libraryId=1&seriesId=1&volumeId=11&chapterId=101&pageNumber={pageNumber}'
		);
		expect(result).toMatchObject({ count: 30, lastRead: 14, supportsMaxWidth: false });
		expect(leaksKey(result.template, PLACEHOLDER_KEY)).toBe(false);
	});

	it('Vorlage mit {pageNumber} im Pfad bleibt nach dem Auflösen erhalten', () => {
		const feed = parseFeed(read('generic/spec-example.xml'));
		const link = streamLink(feed.entries.find((e) => e.id === 'urn:example:book:1')!.links)!;
		const result = resolveStream(GENERIC, '/opds/example/', link)!;
		expect(result.template).toBe('/opds/example/books/1/pages/{pageNumber}?maxWidth={maxWidth}');
		expect(result.supportsMaxWidth).toBe(true);
	});

	it('ein Streaming-Link auf einen fremden Host liefert keine Vorlage', () => {
		const link = {
			rel: 'http://vaemendis.net/opds-pse/stream',
			kind: 'stream' as const,
			type: 'image/jpeg',
			href: 'https://fremd.example/p/{pageNumber}',
			title: '',
			pse: { count: 3, lastRead: null, lastReadDate: null }
		};
		expect(resolveStream(GENERIC, '/opds/example/', link)).toBeNull();
		expect(
			resolveStream(GENERIC, '/opds/example/', { ...link, href: '/opds/example/p/1' })
		).toBeNull();
	});

	it('fillPseTemplate setzt die Seite (nullbasiert) und die Breite oder lässt sie weg', () => {
		const t = '/opds/example/books/1/pages/{pageNumber}?maxWidth={maxWidth}&x=1';
		expect(fillPseTemplate(t, { pageNumber: 4, maxWidth: 1024 })).toBe(
			'/opds/example/books/1/pages/4?maxWidth=1024&x=1'
		);
		expect(fillPseTemplate(t, { pageNumber: 0 })).toBe('/opds/example/books/1/pages/0?x=1');
		expect(fillPseTemplate('/p/{pageNumber}?maxWidth={maxWidth}', { pageNumber: 2 })).toBe('/p/2');
		expect(
			fillPseTemplate('/i?c=1&pageNumber={pageNumber}', { pageNumber: 7, maxWidth: 800 })
		).toBe('/i?c=1&pageNumber=7');
		expect(() => fillPseTemplate(t, { pageNumber: -1 })).toThrow(RangeError);
		expect(() => fillPseTemplate(t, { pageNumber: 1.5 })).toThrow(RangeError);
	});

	it('maxWidthFor wählt die nächste Stufe passend zu Bildschirm und Zoom', () => {
		expect(maxWidthFor(820, 2)).toBe(2048); // iPad, hochkant: 1640 Gerätepixel
		expect(maxWidthFor(820, 2, 1.5)).toBe(3072); // 2460 Pixel -> 3072
		expect(maxWidthFor(820, 2, 2)).toBe(4096); // doppelt gezoomt: 3280 Pixel -> 4096
		expect(maxWidthFor(100, 1)).toBe(512);
		expect(maxWidthFor(2000, 3)).toBe(4096);
		expect(maxWidthFor(0, 2)).toBeUndefined();
		expect(maxWidthFor(Number.NaN, 2)).toBeUndefined();
	});

	it('lastReadToPage: Kavita zählt wie die native Anbindung, andere Server nach Spezifikation ab 1', () => {
		expect(lastReadToPage('kavita', 14, 30)).toBe(14);
		expect(lastReadToPage('kavita', 30, 30)).toBe(29); // ganz gelesen
		expect(lastReadToPage('kavita', 0, 30)).toBe(0);
		expect(lastReadToPage('generic', 5, 12)).toBe(4);
		expect(lastReadToPage('generic', 1, 12)).toBe(0);
		expect(lastReadToPage('generic', 99, 12)).toBe(11);
		expect(lastReadToPage('generic', null, 12)).toBeNull();
		expect(lastReadToPage('kavita', 3, 0)).toBeNull();
	});

	it('kavitaStreamIds liest alle vier Kennungen und lehnt Lücken ab', () => {
		expect(
			kavitaStreamIds(
				'/opds/kavita/image?libraryId=1&seriesId=2&volumeId=3&chapterId=4&pageNumber={pageNumber}'
			)
		).toEqual({ libraryId: 1, seriesId: 2, volumeId: 3, chapterId: 4 });
		expect(kavitaStreamIds('/opds/kavita/image?libraryId=1&seriesId=2&volumeId=3')).toBeNull();
		expect(
			kavitaStreamIds('/opds/kavita/image?libraryId=1&seriesId=x&volumeId=3&chapterId=4')
		).toBeNull();
		expect(
			kavitaStreamIds('/opds/kavita/image?libraryId=0&seriesId=2&volumeId=3&chapterId=4')
		).toBeNull();
		expect(kavitaStreamIds('/opds/kavita/image')).toBeNull();
	});
});

describe('Modell', () => {
	it('liefert einen Feed ohne Einträge als leeren Katalog', () => {
		const feed: OpdsFeed = parseFeed(
			'<feed xmlns="http://www.w3.org/2005/Atom"><title>leer</title></feed>'
		);
		expect(feed.entries).toEqual([]);
		expect(feed.kind).toBe('navigation');
		expect(feed.totalResults).toBeNull();
	});
});
