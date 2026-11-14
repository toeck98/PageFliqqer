import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import type { Neighbor } from '#lib/reader/context.ts';
import {
	DEFAULT_PREFS,
	listScope,
	loadPrefs,
	parsePrefs,
	resolvePrefs,
	savePrefs,
	seriesScope
} from '#lib/reader/prefs.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos } from '#lib/storage/repos/index.ts';
import {
	READ_AHEAD_RESERVE_BYTES,
	READ_AHEAD_RETRY_MS,
	createReadAheadTrigger,
	decideReadAhead,
	effectiveReadAhead,
	hasSpaceFor,
	thresholdReached,
	type ReadAheadInput,
	type ReadAheadTriggerDeps
} from './read-ahead.ts';

const NEXT: Neighbor = { status: 'found', chapterKey: 'kavita:102' };

const base: ReadAheadInput = {
	enabled: true,
	threshold: 0.8,
	page: 24,
	pageCount: 30,
	online: true,
	next: NEXT,
	existing: undefined,
	estimateBytes: 50_000_000,
	freeBytes: 5_000_000_000
};
const decide = (changes: Partial<ReadAheadInput>) => decideReadAhead({ ...base, ...changes });

describe('Schwelle', () => {
	it('zählt die angezeigte Seite mit: nullbasierte Seite 23 von 30 sind 24/30 = 80 %', () => {
		expect(thresholdReached(22, 30, 0.8)).toBe(false);
		expect(thresholdReached(23, 30, 0.8)).toBe(true);
		expect(thresholdReached(29, 30, 0.8)).toBe(true);
	});

	it('behandelt Randfälle', () => {
		expect(thresholdReached(0, 1, 0.8)).toBe(true);
		expect(thresholdReached(0, 0, 0.8)).toBe(false);
		expect(thresholdReached(5, 10, Number.NaN)).toBe(false);
		expect(thresholdReached(-4, 10, 0.1)).toBe(true);
	});

	it('berücksichtigt eine andere Schwelle', () => {
		expect(thresholdReached(4, 10, 0.5)).toBe(true);
		expect(thresholdReached(3, 10, 0.5)).toBe(false);
		expect(thresholdReached(8, 10, 0.95)).toBe(false);
		expect(thresholdReached(9, 10, 0.95)).toBe(true);
	});
});

describe('decideReadAhead (FR-314)', () => {
	it('reiht in einer Serie das nächste Kapitel ein', () => {
		expect(decide({})).toEqual({ action: 'enqueue', chapterKey: 'kavita:102' });
	});

	it('gilt gleichermaßen in einer Leseliste (der Lesekontext liefert den Nachfolger, auch aus einer anderen Serie)', () => {
		expect(decide({ next: { status: 'found', chapterKey: 'kavita:201' } })).toEqual({
			action: 'enqueue',
			chapterKey: 'kavita:201'
		});
	});

	it('lädt nichts beim letzten Element', () => {
		expect(decide({ next: { status: 'none' } })).toEqual({ action: 'skip', reason: 'no-next' });
	});

	it('lädt nichts ohne Netz', () => {
		expect(decide({ online: false })).toEqual({ action: 'skip', reason: 'offline' });
		expect(decide({ next: { status: 'unavailable', chapterKey: 'kavita:102' } })).toEqual({
			action: 'skip',
			reason: 'offline'
		});
	});

	it('lädt nichts bei zu wenig freiem Speicher', () => {
		expect(decide({ freeBytes: 100_000_000 })).toEqual({ action: 'skip', reason: 'no-space' });
		expect(decide({ estimateBytes: 4_900_000_000 })).toEqual({
			action: 'skip',
			reason: 'no-space'
		});
		// Genau Schätzung plus Reserve reicht.
		expect(
			decide({ estimateBytes: 1000, freeBytes: 1000 + READ_AHEAD_RESERVE_BYTES })
		).toMatchObject({ action: 'enqueue' });
	});

	it('blockiert nicht, wenn Größe oder freier Platz unbekannt sind', () => {
		expect(decide({ freeBytes: null })).toMatchObject({ action: 'enqueue' });
		expect(decide({ estimateBytes: null })).toMatchObject({ action: 'enqueue' });
		expect(decide({ estimateBytes: null, freeBytes: READ_AHEAD_RESERVE_BYTES - 1 })).toEqual({
			action: 'skip',
			reason: 'no-space'
		});
		expect(hasSpaceFor(null, null)).toBe(true);
	});

	it('lädt nichts, wenn es abgeschaltet ist', () => {
		expect(decide({ enabled: false })).toEqual({ action: 'skip', reason: 'disabled' });
	});

	it('lädt nichts unterhalb der Schwelle', () => {
		expect(decide({ page: 10 })).toEqual({ action: 'skip', reason: 'below-threshold' });
	});

	it('lädt nichts, wenn das nächste Element schon vorhanden oder vorgemerkt ist', () => {
		for (const state of ['complete', 'queued', 'running', 'paused'] as const) {
			expect(decide({ existing: { state } }), state).toEqual({
				action: 'skip',
				reason: 'already-local'
			});
		}
		// Ein fehlgeschlagener Eintrag wird neu gestartet.
		expect(decide({ existing: { state: 'error' } })).toMatchObject({ action: 'enqueue' });
	});

	it('lädt nichts, wenn der Nachfolger nicht bestimmbar ist', () => {
		expect(decide({ next: { status: 'unknown' } })).toEqual({
			action: 'skip',
			reason: 'unknown-next'
		});
	});

	it('nennt den ersten zutreffenden Grund in fester Reihenfolge', () => {
		expect(decide({ enabled: false, online: false, page: 0 })).toMatchObject({
			reason: 'disabled'
		});
		expect(decide({ online: false, page: 0 })).toMatchObject({ reason: 'below-threshold' });
		expect(decide({ online: false, next: { status: 'none' } })).toMatchObject({
			reason: 'offline'
		});
	});
});

describe('Wirksamer Schalter und gespeicherte Einstellungen', () => {
	it('lässt Liste vor Serie vor Bibliothek vor der Voreinstellung gelten, Standard: an', () => {
		expect(effectiveReadAhead({})).toBe(true);
		expect(effectiveReadAhead({ global: false })).toBe(false);
		expect(effectiveReadAhead({ global: false, series: true })).toBe(true);
		expect(effectiveReadAhead({ global: true, library: false, series: undefined })).toBe(false);
		expect(effectiveReadAhead({ global: true, series: false, list: true })).toBe(true);
	});

	it('hat die Voreinstellung "an" mit Schwelle 80 % und liest gültige Werte', () => {
		expect(DEFAULT_PREFS).toMatchObject({ readAhead: true, readAheadAt: 0.8 });
		expect(parsePrefs({ readAhead: false, readAheadAt: 0.9 })).toEqual({
			readAhead: false,
			readAheadAt: 0.9
		});
		expect(parsePrefs({ readAhead: 'nein', readAheadAt: 0.1 })).toEqual({});
		expect(parsePrefs({ readAheadAt: 1.5 })).toEqual({});
	});

	it('speichert den Schalter je Serie und je Leseliste in readerPrefs', async () => {
		const db = new ReaderDb(`readahead-${Math.random()}`);
		try {
			const repos = createRepos(db);
			const scopes = { libraryKey: 'kavita:1', seriesKey: 'kavita:10' };
			// Voreinstellung aus
			await savePrefs(repos, 'global', { readAhead: false });
			expect((await loadPrefs(repos, scopes)).readAhead).toBe(false);
			// für diese Serie an
			await savePrefs(repos, seriesScope('kavita:10'), { readAhead: true });
			expect((await loadPrefs(repos, scopes)).readAhead).toBe(true);
			// im Kontext einer Liste gilt die Liste
			await savePrefs(repos, listScope('kavita:500'), { readAhead: false });
			expect((await loadPrefs(repos, { ...scopes, listKey: 'kavita:500' })).readAhead).toBe(false);
			expect((await loadPrefs(repos, scopes)).readAhead).toBe(true);
			// Andere gespeicherte Werte der Serie bleiben beim Umschalten erhalten.
			await savePrefs(repos, seriesScope('kavita:10'), { direction: 'rtl' });
			await savePrefs(repos, seriesScope('kavita:10'), { readAhead: false });
			expect((await repos.readerPrefs.get(seriesScope('kavita:10')))?.prefs).toEqual({
				direction: 'rtl',
				readAhead: false
			});
			expect(resolvePrefs({ list: { readAhead: false } }).readAhead).toBe(false);
		} finally {
			db.close();
			await db.delete();
		}
	});
});

describe('createReadAheadTrigger', () => {
	function setup(overrides: Partial<ReadAheadTriggerDeps> = {}) {
		const clock = { now: 0 };
		const deps: ReadAheadTriggerDeps = {
			settings: () => ({ enabled: true, threshold: 0.8 }),
			isOnline: () => true,
			next: vi.fn(async () => NEXT),
			existing: vi.fn(async () => undefined),
			estimate: vi.fn(async () => 50_000_000),
			freeBytes: vi.fn(async () => 5_000_000_000),
			enqueue: vi.fn(async () => undefined),
			now: () => clock.now,
			...overrides
		};
		return { trigger: createReadAheadTrigger(deps), deps, clock };
	}

	it('fragt unterhalb der Schwelle nichts ab', async () => {
		const t = setup();
		for (let page = 0; page < 23; page++) expect(await t.trigger.onPage(page, 30)).toBeNull();
		expect(t.deps.next).not.toHaveBeenCalled();
		expect(t.deps.enqueue).not.toHaveBeenCalled();
	});

	it('reiht bei Erreichen der Schwelle genau einmal ein', async () => {
		const t = setup();
		expect(await t.trigger.onPage(24, 30)).toEqual({ action: 'enqueue', chapterKey: 'kavita:102' });
		expect(await t.trigger.onPage(25, 30)).toBeNull();
		expect(await t.trigger.onPage(29, 30)).toBeNull();
		expect(t.deps.enqueue).toHaveBeenCalledTimes(1);
		expect(t.deps.enqueue).toHaveBeenCalledWith('kavita:102');
	});

	it('reagiert sofort auf den Schalter im Reader und auf die Schwelle', async () => {
		let enabled = false;
		let threshold = 0.8;
		const t = setup({ settings: () => ({ enabled, threshold }) });
		expect(await t.trigger.onPage(28, 30)).toBeNull();
		expect(t.deps.next).not.toHaveBeenCalled();
		enabled = true;
		threshold = 0.95;
		expect(await t.trigger.onPage(25, 30)).toBeNull();
		threshold = 0.8;
		expect(await t.trigger.onPage(25, 30)).toMatchObject({ action: 'enqueue' });
	});

	it('stellt vorübergehende Gründe zurück und prüft später erneut', async () => {
		let online = false;
		const t = setup({ isOnline: () => online });
		expect(await t.trigger.onPage(25, 30)).toEqual({ action: 'skip', reason: 'offline' });
		expect(t.deps.next).not.toHaveBeenCalled();
		// Innerhalb der Wartezeit keine neue Prüfung, auch wenn das Netz da ist.
		online = true;
		expect(await t.trigger.onPage(26, 30)).toBeNull();
		t.clock.now += READ_AHEAD_RETRY_MS;
		expect(await t.trigger.onPage(27, 30)).toMatchObject({ action: 'enqueue' });
	});

	it('merkt sich endgültige Ergebnisse (schon da, kein Nachfolger)', async () => {
		const have = setup({ existing: vi.fn(async () => ({ state: 'complete' as const })) });
		expect(await have.trigger.onPage(25, 30)).toEqual({ action: 'skip', reason: 'already-local' });
		expect(await have.trigger.onPage(26, 30)).toBeNull();
		expect(have.deps.next).toHaveBeenCalledTimes(1);

		const last = setup({ next: vi.fn(async () => ({ status: 'none' as const })) });
		expect(await last.trigger.onPage(25, 30)).toEqual({ action: 'skip', reason: 'no-next' });
		expect(await last.trigger.onPage(29, 30)).toBeNull();
	});

	it('lädt bei zu wenig Speicher nichts und fragt Größe und Platz nur dann ab, wenn nötig', async () => {
		const full = setup({ freeBytes: vi.fn(async () => 1000) });
		expect(await full.trigger.onPage(25, 30)).toEqual({ action: 'skip', reason: 'no-space' });
		expect(full.deps.enqueue).not.toHaveBeenCalled();

		const have = setup({ existing: vi.fn(async () => ({ state: 'queued' as const })) });
		await have.trigger.onPage(25, 30);
		expect(have.deps.estimate).not.toHaveBeenCalled();
		expect(have.deps.freeBytes).not.toHaveBeenCalled();
	});

	it('übersteht eine fehlgeschlagene Größenabfrage', async () => {
		const t = setup({
			estimate: vi.fn(async () => {
				throw new Error('Proxy');
			})
		});
		expect(await t.trigger.onPage(25, 30)).toMatchObject({ action: 'enqueue' });
	});

	it('führt keine zwei Prüfungen gleichzeitig aus', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const t = setup({
			next: vi.fn(async () => {
				await gate;
				return NEXT;
			})
		});
		const first = t.trigger.onPage(25, 30);
		expect(await t.trigger.onPage(26, 30)).toBeNull();
		release();
		await first;
		expect(t.deps.enqueue).toHaveBeenCalledTimes(1);
	});
});
