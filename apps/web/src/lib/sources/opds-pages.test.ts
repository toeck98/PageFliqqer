import { describe, expect, it } from 'vitest';
import type { CatalogEntry, CatalogStream } from '#lib/opds/catalog.ts';
import { createSpreadPlan } from '#lib/reader/spreads.ts';
import {
	buildUnit,
	isWideSize,
	maxWidthForScreen,
	mergeMeasured,
	pageUrl,
	shapesFrom,
	shortHash,
	unitKeys,
	unitToReadable,
	type UnitRecord
} from './opds-pages.ts';

const kavitaStream: CatalogStream = {
	template:
		'/opds/kavita/image?libraryId=1&seriesId=2&volumeId=3&chapterId=4&pageNumber={pageNumber}',
	count: 20,
	lastRead: 5,
	lastReadDate: null,
	supportsMaxWidth: false,
	kavitaIds: { libraryId: 1, seriesId: 2, volumeId: 3, chapterId: 4 }
};

const genericStream: CatalogStream = {
	template: '/opds/komga/books/9/pages/{pageNumber}?width={maxWidth}',
	count: 12,
	lastRead: 3,
	lastReadDate: null,
	supportsMaxWidth: true,
	kavitaIds: null
};

const entry = (stream: CatalogStream): CatalogEntry => ({
	id: 'e',
	title: 'Titel',
	summary: '',
	authors: [],
	categories: [],
	updated: '',
	format: '',
	extent: '',
	kind: 'readable',
	navUrl: null,
	unreachable: null,
	coverUrl: '/api/Image/chapter-cover?chapterId=4',
	stream,
	hasFile: false
});

describe('Schlüssel', () => {
	it('Kavita: Kennungen aus dem Link', () => {
		expect(unitKeys('opds-kavita', 'kavita', kavitaStream, '/opds/kavita/series/2')).toEqual({
			key: 'opds-kavita:4',
			seriesKey: 'opds-kavita:2',
			volumeKey: 'opds-kavita:3',
			libraryKey: 'opds-kavita:1'
		});
	});

	it('andere Server: stabiler Kurzcode aus der Vorlage, Serie ist der Feed', () => {
		const a = unitKeys('opds-komga', 'generic', genericStream, '/opds/komga/series/1?page=1');
		const b = unitKeys('opds-komga', 'generic', genericStream, '/opds/komga/series/1?page=2');
		expect(a.key).toBe(b.key);
		expect(a.seriesKey).toBe(b.seriesKey);
		expect(a.key).toMatch(/^opds-komga:e-[a-z0-9]+$/);
		const other = unitKeys(
			'opds-komga',
			'generic',
			{ ...genericStream, template: '/opds/komga/books/10/pages/{pageNumber}' },
			'/opds/komga/series/1'
		);
		expect(other.key).not.toBe(a.key);
		expect(shortHash('x')).toBe(shortHash('x'));
	});
});

describe('Einheit', () => {
	it('baut den Datensatz und rechnet pse:lastRead je Server um', () => {
		const k = buildUnit('opds-kavita', 'kavita', '/opds/kavita/series/2', entry(kavitaStream), 7);
		expect(k).toMatchObject({ key: 'opds-kavita:4', pages: 20, lastReadPage: 5, order: 7 });
		// Andere Server zählen laut Spezifikation ab 1.
		const g = buildUnit('opds-komga', 'generic', '/opds/komga/series/1', entry(genericStream), 0);
		expect(g?.lastReadPage).toBe(2);
		expect(unitToReadable(k as UnitRecord)).toMatchObject({
			format: 'image',
			pages: 20,
			lastReadPage: 5
		});
	});

	it('baut nichts für Einträge ohne Page Streaming', () => {
		expect(
			buildUnit(
				'opds-kavita',
				'kavita',
				'/x',
				{ ...entry(kavitaStream), kind: 'file-only', stream: null },
				0
			)
		).toBeNull();
	});
});

describe('Seitenadresse', () => {
	const unit = (supportsMaxWidth: boolean): UnitRecord => ({
		...(buildUnit(
			'opds-komga',
			'generic',
			'/opds/komga/s',
			entry({ ...genericStream, supportsMaxWidth }),
			0
		) as UnitRecord),
		template: supportsMaxWidth
			? '/opds/komga/books/9/pages/{pageNumber}?width={maxWidth}&x=1'
			: '/opds/komga/books/9/pages/{pageNumber}?x=1',
		supportsMaxWidth
	});

	it('füllt Seite und Breite; ohne Unterstützung bleibt die Breite weg', () => {
		expect(pageUrl(unit(true), 3, 1024)).toBe('/opds/komga/books/9/pages/3?width=1024&x=1');
		expect(pageUrl(unit(true), 3)).toBe('/opds/komga/books/9/pages/3?x=1');
		expect(pageUrl(unit(false), 3, 1024)).toBe('/opds/komga/books/9/pages/3?x=1');
	});

	it('hängt nie saveProgress an und weist Seiten außerhalb ab', () => {
		expect(pageUrl(unit(true), 0, 512)).not.toMatch(/saveProgress/i);
		expect(() => pageUrl(unit(true), 12)).toThrow(RangeError);
		expect(() => pageUrl(unit(true), -1)).toThrow(RangeError);
	});

	it('wählt die Breite aus der Bildschirmgröße (kürzere Seite mal Pixeldichte, auf Stufen)', () => {
		expect(maxWidthForScreen({ width: 810, height: 1080, devicePixelRatio: 2 })).toBe(2048);
		expect(maxWidthForScreen({ width: 1080, height: 810, devicePixelRatio: 2 })).toBe(2048);
		expect(maxWidthForScreen({ width: 0, height: 0, devicePixelRatio: 2 })).toBeUndefined();
	});
});

describe('gemessene Maße und Seitenplan (T-906)', () => {
	const options = { direction: 'ltr', layout: 'double', offset: false, coverAlone: true } as const;

	it('erkennt breite Seiten am Seitenverhältnis', () => {
		expect(isWideSize({ width: 600, height: 900 })).toBe(false);
		expect(isWideSize({ width: 1200, height: 900 })).toBe(true);
		expect(isWideSize({ width: 0, height: 0 })).toBe(false);
	});

	it('ergänzt nur Fehlendes und ändert Bekanntes nie', () => {
		const known = [{ page: 1, width: 600, height: 900, isWide: false }];
		const merged = mergeMeasured(
			known,
			{
				1: { width: 1300, height: 900 },
				2: { width: 1200, height: 900 },
				99: { width: 1, height: 1 }
			},
			10
		);
		expect(merged.map((d) => [d.page, d.isWide])).toEqual([
			[1, false],
			[2, true]
		]);
		expect(mergeMeasured(undefined, { 3: { width: 0, height: 5 } }, 10)).toEqual([]);
	});

	it('der Plan bleibt stabil: die aktuelle Seite liegt vor und nach jeder Messung in ihrer Ansicht', () => {
		const pageCount = 12;
		let dimensions = mergeMeasured(undefined, {}, pageCount);
		const current = 7;
		const measuredOrder = [9, 2, 7, 6, 8, 5];
		for (const page of measuredOrder) {
			const before = createSpreadPlan(shapesFrom(dimensions, pageCount), options);
			expect(before.spreads[before.spreadOf(current)]?.pages).toContain(current);
			dimensions = mergeMeasured(dimensions, { [page]: { width: 1200, height: 900 } }, pageCount);
			const after = createSpreadPlan(shapesFrom(dimensions, pageCount), options);
			expect(after.spreads[after.spreadOf(current)]?.pages).toContain(current);
			// Jede Seite kommt weiterhin genau einmal vor.
			expect(after.spreads.flatMap((s) => s.pages).toSorted((a, b) => a - b)).toEqual(
				Array.from({ length: pageCount }, (_, i) => i)
			);
		}
		// Eine zweite Messung derselben Seite (andere Breite) ändert nichts.
		const again = mergeMeasured(dimensions, { 9: { width: 300, height: 900 } }, pageCount);
		expect(again).toEqual(dimensions);
	});
});
