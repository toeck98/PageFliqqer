import { describe, expect, it } from 'vitest';
import { READ_AHEAD_RESERVE_BYTES } from './read-ahead.ts';
import {
	MAX_TRIP_HOURS,
	MIN_TRIP_HOURS,
	availableBytes,
	chaptersToDownload,
	clampHours,
	planTrip,
	summarizeTrip,
	targetPagesFor,
	unreadPagesOf,
	type TripCandidate,
	type TripInput
} from './trip-plan.ts';

const MB = 1_000_000;
const GB = 1_000 * MB;

function cand(n: number, over: Partial<TripCandidate> = {}): TripCandidate {
	return {
		chapterKey: `kavita:${n}`,
		title: `K${n}`,
		seriesName: 'Serie',
		pages: 20,
		pagesRead: 0,
		readState: 'unread',
		origin: 'continue',
		estimatedBytes: 50 * MB,
		local: false,
		...over
	};
}

function input(over: Partial<TripInput> & Pick<TripInput, 'candidates'>): TripInput {
	return {
		hours: 1,
		pagesPerHour: 60,
		freeBytes: 10 * GB,
		budgetRemainingBytes: null,
		...over
	};
}

describe('Eingaben', () => {
	it('begrenzt die Dauer', () => {
		expect(clampHours(0)).toBe(MIN_TRIP_HOURS);
		expect(clampHours(1000)).toBe(MAX_TRIP_HOURS);
		expect(clampHours(NaN)).toBe(1);
		expect(clampHours(3)).toBe(3);
	});

	it('rechnet Dauer und Tempo in Seiten um', () => {
		expect(targetPagesFor(2, 60)).toBe(120);
		expect(targetPagesFor(1.5, 55)).toBe(83);
		expect(targetPagesFor(1, 0)).toBe(1);
	});

	it('zählt nur ungelesene Seiten', () => {
		expect(unreadPagesOf({ pages: 20, pagesRead: 5, readState: 'reading' })).toBe(15);
		expect(unreadPagesOf({ pages: 20, pagesRead: 20, readState: 'read' })).toBe(0);
		expect(unreadPagesOf({ pages: 20, pagesRead: 0, readState: 'unread' })).toBe(20);
		expect(unreadPagesOf({ pages: 20, pagesRead: 99, readState: 'reading' })).toBe(0);
	});
});

describe('Verfügbarer Platz', () => {
	it('freier Speicher abzüglich Reserve, begrenzt durch das Budget', () => {
		expect(availableBytes(5 * GB, null)).toBe(5 * GB - READ_AHEAD_RESERVE_BYTES);
		expect(availableBytes(5 * GB, 1 * GB)).toBe(1 * GB);
		expect(availableBytes(null, 1 * GB)).toBe(1 * GB);
		expect(availableBytes(null, null)).toBeNull();
		expect(availableBytes(100 * MB, null)).toBe(0);
	});
});

describe('Vorschlag aus Weiterlesen, Leselisten und Regeln (FR-615)', () => {
	it('wählt so viele Kapitel, dass die Lesezeit für die Reise reicht', () => {
		const plan = planTrip(
			input({ hours: 2, pagesPerHour: 30, candidates: [1, 2, 3, 4, 5].map((n) => cand(n)) })
		);
		// 2 h × 30 Seiten = 60 Seiten = drei Kapitel à 20
		expect(plan.targetPages).toBe(60);
		expect(plan.items.filter((i) => i.selected).map((i) => i.chapterKey)).toEqual([
			'kavita:1',
			'kavita:2',
			'kavita:3'
		]);
		expect(plan.summary).toMatchObject({ chapters: 3, pages: 60, coversTrip: true, fits: true });
	});

	it('der Vorschlag nennt je Eintrag die Größe und die Summe gegenüber dem freien Platz', () => {
		const plan = planTrip(
			input({ hours: 1, pagesPerHour: 40, candidates: [cand(1), cand(2)], freeBytes: 2 * GB })
		);
		expect(plan.items.every((i) => i.estimatedBytes === 50 * MB)).toBe(true);
		expect(plan.summary.bytes).toBe(100 * MB);
		expect(plan.summary.availableBytes).toBe(2 * GB - READ_AHEAD_RESERVE_BYTES);
	});

	it('ordnet nach Herkunft: Weiterlesen, Leselisten, Regeln', () => {
		const plan = planTrip(
			input({
				hours: 10,
				candidates: [
					cand(1, { origin: 'rule' }),
					cand(2, { origin: 'list' }),
					cand(3, { origin: 'continue' }),
					cand(4, { origin: 'continue' })
				]
			})
		);
		expect(plan.items.map((i) => i.chapterKey)).toEqual([
			'kavita:3',
			'kavita:4',
			'kavita:2',
			'kavita:1'
		]);
	});

	it('lässt Gelesenes und Doppelte weg', () => {
		const plan = planTrip(
			input({
				hours: 10,
				candidates: [
					cand(1, { readState: 'read', pagesRead: 20 }),
					cand(2),
					cand(2, { origin: 'rule' }),
					cand(3, { pages: 10, pagesRead: 4, readState: 'reading' })
				]
			})
		);
		expect(plan.items.map((i) => i.chapterKey)).toEqual(['kavita:2', 'kavita:3']);
		expect(plan.items[1]?.unreadPages).toBe(6);
	});

	it('Kapitel, die schon lokal sind, kosten keinen Platz, zählen aber zur Lesezeit', () => {
		const plan = planTrip(
			input({
				hours: 1,
				pagesPerHour: 40,
				candidates: [cand(1, { local: true }), cand(2)]
			})
		);
		expect(plan.summary.bytes).toBe(50 * MB);
		expect(plan.summary.pages).toBe(40);
	});

	it('passt die Menge an den freien Speicher an und nennt den Grund', () => {
		const plan = planTrip(
			input({
				hours: 10,
				candidates: [1, 2, 3, 4].map((n) => cand(n, { estimatedBytes: 100 * MB })),
				freeBytes: READ_AHEAD_RESERVE_BYTES + 250 * MB
			})
		);
		expect(plan.items.filter((i) => i.selected)).toHaveLength(2);
		expect(plan.items.filter((i) => !i.selected).map((i) => i.skipped)).toEqual(['space', 'space']);
		expect(plan.summary.fits).toBe(true);
		expect(plan.summary.coversTrip).toBe(false);
	});

	it('beachtet das Speicherbudget und nennt es als Grund', () => {
		const plan = planTrip(
			input({
				hours: 10,
				candidates: [1, 2, 3].map((n) => cand(n, { estimatedBytes: 100 * MB })),
				budgetRemainingBytes: 150 * MB
			})
		);
		expect(plan.items.filter((i) => i.selected)).toHaveLength(1);
		expect(plan.items[1]?.skipped).toBe('budget');
	});

	it('nicht mehr vorausgewählt, was über die Reise hinausgeht, bleibt aber wählbar', () => {
		const plan = planTrip(
			input({ hours: 1, pagesPerHour: 20, candidates: [cand(1), cand(2), cand(3)] })
		);
		expect(plan.items.map((i) => [i.chapterKey, i.selected, i.skipped])).toEqual([
			['kavita:1', true, undefined],
			['kavita:2', false, 'enough'],
			['kavita:3', false, 'enough']
		]);
	});

	it('ohne bekannten freien Speicher wird nicht begrenzt', () => {
		const plan = planTrip(
			input({
				hours: 1,
				pagesPerHour: 100,
				freeBytes: null,
				candidates: [cand(1, { estimatedBytes: 900 * GB })]
			})
		);
		expect(plan.items[0]?.selected).toBe(true);
		expect(plan.summary.availableBytes).toBeNull();
		expect(plan.summary.fits).toBe(true);
	});

	it('ohne Kandidaten gibt es einen leeren Plan', () => {
		const plan = planTrip(input({ candidates: [] }));
		expect(plan.items).toEqual([]);
		expect(plan.summary).toMatchObject({ chapters: 0, pages: 0, coversTrip: false, fits: true });
	});
});

describe('Ab- und Hinzuwählen (FR-615)', () => {
	const base = input({
		hours: 1,
		pagesPerHour: 20,
		freeBytes: READ_AHEAD_RESERVE_BYTES + 120 * MB,
		candidates: [1, 2, 3].map((n) => cand(n, { estimatedBytes: 100 * MB }))
	});
	const plan = planTrip(base);
	const keys = (...n: number[]) => new Set(n.map((i) => `kavita:${i}`));

	it('rechnet die Summen für die geänderte Auswahl neu', () => {
		const withoutFirst = summarizeTrip(plan.items, keys(), base);
		expect(withoutFirst).toMatchObject({ chapters: 0, bytes: 0, fits: true, coversTrip: false });
		const two = summarizeTrip(plan.items, keys(1, 2), base);
		expect(two).toMatchObject({ chapters: 2, bytes: 200 * MB, pages: 40, coversTrip: true });
	});

	it('meldet, wenn die Auswahl nicht in den Speicher passt, und um wie viel', () => {
		const summary = summarizeTrip(plan.items, keys(1, 2, 3), base);
		expect(summary.fits).toBe(false);
		expect(summary.shortBy).toBe(300 * MB - 120 * MB);
	});

	it('liefert nur die Kapitel zum Laden: ausgewählt und nicht lokal', () => {
		const items = planTrip(
			input({ hours: 10, candidates: [cand(1, { local: true }), cand(2), cand(3)] })
		).items;
		expect(chaptersToDownload(items, keys(1, 2))).toEqual(['kavita:2']);
		expect(chaptersToDownload(items, keys())).toEqual([]);
	});
});
