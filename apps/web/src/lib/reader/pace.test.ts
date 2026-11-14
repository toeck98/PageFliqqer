import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PAGES_PER_HOUR,
	EMPTY_PACE,
	MAX_PAGES_PER_HOUR,
	MAX_PAGE_MS,
	MIN_PAGES_PER_HOUR,
	MIN_PAGE_MS,
	createPaceRecorder,
	pagesPerHour,
	paceIsMeasured,
	parsePace,
	recordPage,
	type PaceState
} from './pace.ts';

describe('Lesetempo (FR-615)', () => {
	it('zählt nur sinnvolle Abstände zwischen Seitenwechseln', () => {
		expect(recordPage(EMPTY_PACE, 30_000)).toEqual({ pages: 1, ms: 30_000 });
		expect(recordPage(EMPTY_PACE, MIN_PAGE_MS - 1)).toBe(EMPTY_PACE);
		expect(recordPage(EMPTY_PACE, MAX_PAGE_MS + 1)).toBe(EMPTY_PACE);
		expect(recordPage(EMPTY_PACE, NaN)).toBe(EMPTY_PACE);
		expect(recordPage(EMPTY_PACE, -5)).toBe(EMPTY_PACE);
	});

	it('nimmt den Standardwert, solange zu wenig gemessen ist', () => {
		expect(pagesPerHour(EMPTY_PACE)).toBe(DEFAULT_PAGES_PER_HOUR);
		expect(pagesPerHour({ pages: 10, ms: 600_000 })).toBe(DEFAULT_PAGES_PER_HOUR);
		expect(pagesPerHour({ pages: 100, ms: 60_000 })).toBe(DEFAULT_PAGES_PER_HOUR);
		expect(pagesPerHour(EMPTY_PACE, 120)).toBe(120);
		expect(paceIsMeasured(EMPTY_PACE)).toBe(false);
	});

	it('rechnet genügend Messung in Seiten pro Stunde um', () => {
		// 60 Seiten in 30 Minuten = 120 Seiten pro Stunde
		const state: PaceState = { pages: 60, ms: 30 * 60_000 };
		expect(pagesPerHour(state)).toBe(120);
		expect(paceIsMeasured(state)).toBe(true);
	});

	it('hält das Tempo im Bereich von 10 bis 600', () => {
		expect(pagesPerHour({ pages: 25, ms: 6 * 60_000 })).toBeLessThanOrEqual(MAX_PAGES_PER_HOUR);
		// 20 Seiten in 3 Stunden wären nur gut 6 Seiten pro Stunde
		expect(pagesPerHour({ pages: 20, ms: 3 * 3_600_000 })).toBe(MIN_PAGES_PER_HOUR);
		expect(pagesPerHour({ pages: 5000, ms: 5 * 60_000 })).toBe(MAX_PAGES_PER_HOUR);
	});

	it('staucht die Messung bei sehr vielen Seiten, das Tempo bleibt gleich', () => {
		let state: PaceState = { pages: 2000, ms: 2000 * 30_000 };
		const before = pagesPerHour(state);
		state = recordPage(state, 30_000);
		expect(state.pages).toBeLessThan(1500);
		expect(pagesPerHour(state)).toBe(before);
	});

	it('liest gespeicherte Werte vorsichtig', () => {
		expect(parsePace({ pages: 5, ms: 100 })).toEqual({ pages: 5, ms: 100 });
		expect(parsePace({ pages: -1, ms: 100 })).toEqual(EMPTY_PACE);
		expect(parsePace('x')).toEqual(EMPTY_PACE);
		expect(parsePace(null)).toEqual(EMPTY_PACE);
	});
});

describe('Aufzeichnung im Reader', () => {
	function setup() {
		let now = 0;
		let stored: PaceState = { ...EMPTY_PACE };
		const saves: PaceState[] = [];
		const recorder = createPaceRecorder({
			now: () => now,
			load: async () => stored,
			save: async (s) => {
				stored = s;
				saves.push(s);
			}
		});
		const flush = () => new Promise((r) => setTimeout(r, 0));
		return {
			recorder,
			flush,
			saves,
			advance: (ms: number) => (now += ms)
		};
	}

	it('der erste Wechsel hat keinen Vorgänger und zählt nicht', async () => {
		const t = setup();
		t.recorder.turn();
		await t.flush();
		expect(t.saves).toEqual([]);
	});

	it('bucht die Zeit zwischen Wechseln und ignoriert Pausen', async () => {
		const t = setup();
		t.recorder.turn();
		t.advance(20_000);
		t.recorder.turn();
		t.advance(10 * 60_000);
		t.recorder.turn(); // Pause: zählt nicht
		t.advance(40_000);
		t.recorder.turn();
		await t.flush();
		expect(t.saves.at(-1)).toEqual({ pages: 2, ms: 60_000 });
	});

	it('nach reset beginnt die Messung neu', async () => {
		const t = setup();
		t.recorder.turn();
		t.advance(20_000);
		t.recorder.reset();
		t.recorder.turn();
		await t.flush();
		expect(t.saves).toEqual([]);
	});

	it('Fehler beim Speichern stören den Reader nicht', async () => {
		const recorder = createPaceRecorder({
			now: (() => {
				let t = 0;
				return () => (t += 20_000);
			})(),
			load: async () => ({ ...EMPTY_PACE }),
			save: async () => {
				throw new Error('voll');
			}
		});
		recorder.turn();
		recorder.turn();
		await new Promise((r) => setTimeout(r, 0));
		expect(true).toBe(true);
	});
});
