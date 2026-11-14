import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEY, createMockKavita } from '../../../../../packages/mock-kavita/src/server.ts';
import { OfflineError, ServerError } from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import { createKavitaSource } from '#lib/sources/kavita.ts';
import type { ContentSource, SourceProgress } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord, DownloadRecord, VolumeRecord } from '#lib/storage/schema.ts';
import {
	continueChapter,
	createProgressTracker,
	fromReportedPage,
	resolveChapterChange,
	resumeChapter,
	serverTimeMs,
	toReportedPage,
	type ProgressDeps,
	type ProgressOutboxPayload,
	type ProgressTarget,
	type Scheduler
} from './progress.ts';

const mock = createMockKavita({ pageWidth: 120, pageHeight: 180, random: () => 0.5 });
let base = '';
beforeAll(async () => {
	base = `http://127.0.0.1:${await mock.listen(0)}`;
});
afterAll(() => mock.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`progress-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

const target: ProgressTarget = {
	chapterKey: 'kavita:101',
	seriesKey: 'kavita:1',
	volumeKey: 'kavita:11',
	libraryKey: 'kavita:1',
	pages: 30
};

/** Steuerbare Quelle: speichert, was gesendet wird, und liefert einen einstellbaren Serverstand. */
function fakeServer(initial?: Partial<SourceProgress>) {
	const state = {
		server: {
			chapterKey: target.chapterKey,
			seriesKey: target.seriesKey,
			volumeKey: target.volumeKey,
			libraryKey: target.libraryKey,
			pageNum: 0,
			bookScrollId: null,
			lastModifiedUtc: '0001-01-01T00:00:00',
			...initial
		} as SourceProgress,
		saved: [] as SourceProgress[],
		failSave: undefined as unknown,
		failGet: undefined as unknown,
		clock: '2026-05-01T10:00:00'
	};
	const source: ContentSource = {
		...createFakeSource({ id: 'kavita', capabilities: { progressSync: true } }),
		getProgress: vi.fn(async () => {
			if (state.failGet) throw state.failGet;
			return { ...state.server };
		}),
		saveProgress: vi.fn(async (p: SourceProgress) => {
			if (state.failSave) throw state.failSave;
			state.saved.push(p);
			state.server = { ...p, lastModifiedUtc: state.clock };
		})
	};
	return { state, source };
}

function manualScheduler() {
	let handle = 0;
	const timers = new Map<number, { at: number; fn: () => void }>();
	let now = 0;
	const scheduler: Scheduler = {
		setTimeout(fn, ms) {
			timers.set(++handle, { at: now + ms, fn });
			return handle;
		},
		clearTimeout(h) {
			timers.delete(h as number);
		}
	};
	return {
		scheduler,
		pending: () => timers.size,
		advance(ms: number) {
			now += ms;
			for (const [h, t] of [...timers]) {
				if (t.at <= now) {
					timers.delete(h);
					t.fn();
				}
			}
		}
	};
}

const settle = async (): Promise<void> => {
	for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

function depsWith(
	source: ContentSource | undefined,
	extra: { online?: () => boolean; now?: () => number } = {}
): ProgressDeps {
	return {
		source,
		repos,
		isOnline: extra.online ?? (() => true),
		now: extra.now ?? (() => Date.now())
	};
}

describe('Seitenzählung', () => {
	it('meldet auf der letzten Seite die Seitenzahl, sonst die Seite', () => {
		expect(toReportedPage(0, 30)).toBe(0);
		expect(toReportedPage(28, 30)).toBe(28);
		expect(toReportedPage(29, 30)).toBe(30);
		expect(toReportedPage(99, 30)).toBe(30);
		expect(toReportedPage(5, 0)).toBe(0);
		expect(toReportedPage(-3, 30)).toBe(0);
	});

	it('begrenzt beim Öffnen auf die letzte Seite', () => {
		expect(fromReportedPage(30, 30)).toBe(29);
		expect(fromReportedPage(7, 30)).toBe(7);
		expect(fromReportedPage(-2, 30)).toBe(0);
		expect(fromReportedPage(3, 0)).toBe(0);
	});

	it('liest Zeitstempel des Servers mit und ohne Zeitzone als UTC', () => {
		expect(serverTimeMs('2026-05-01T10:00:00')).toBe(Date.parse('2026-05-01T10:00:00Z'));
		expect(serverTimeMs('2026-05-01T10:00:00Z')).toBe(Date.parse('2026-05-01T10:00:00Z'));
		expect(serverTimeMs('2026-05-01T12:00:00+02:00')).toBe(Date.parse('2026-05-01T10:00:00Z'));
		expect(serverTimeMs(null)).toBeNaN();
		expect(serverTimeMs('kaputt')).toBeNaN();
	});
});

describe('Abgleich beim Öffnen (D-11)', () => {
	const T_LOCAL = Date.parse('2026-05-01T10:00:00Z');

	const putLocal = (pageNum: number, dirty: boolean, updatedAtLocal = T_LOCAL) =>
		repos.progress.put({
			chapterId: target.chapterKey,
			seriesId: target.seriesKey,
			volumeId: target.volumeKey,
			libraryId: target.libraryKey,
			pageNum,
			bookScrollId: null,
			updatedAtLocal,
			serverLastModifiedUtc: null,
			dirty
		});

	it('beginnt ohne jeden Stand auf Seite 0 und legt nichts an', async () => {
		const { source } = fakeServer();
		const result = await resumeChapter(depsWith(source), target);
		expect(result).toEqual({ page: 0, bookScrollId: null, origin: 'none', needsSync: false });
		expect(await repos.progress.get(target.chapterKey)).toBeUndefined();
	});

	it('übernimmt den Serverstand, wenn es lokal nichts gibt', async () => {
		const { source } = fakeServer({ pageNum: 12, lastModifiedUtc: '2026-05-01T09:00:00' });
		const result = await resumeChapter(depsWith(source), target);
		expect(result).toEqual({ page: 12, bookScrollId: null, origin: 'server', needsSync: false });
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({
			pageNum: 12,
			dirty: false,
			serverLastModifiedUtc: '2026-05-01T09:00:00'
		});
	});

	it('Server neuer als lokal: der Server gewinnt, der lokale Stand und sein Outbox-Eintrag fallen weg', async () => {
		await putLocal(5, true);
		await repos.outbox.putProgress(target.chapterKey, { pageNum: 5 });
		const { source } = fakeServer({ pageNum: 20, lastModifiedUtc: '2026-05-01T11:00:00' });
		const result = await resumeChapter(depsWith(source), target);
		expect(result).toEqual({ page: 20, bookScrollId: null, origin: 'server', needsSync: false });
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({
			pageNum: 20,
			dirty: false
		});
		expect(await repos.outbox.byChapter(target.chapterKey)).toEqual([]);
	});

	it('Lokal neuer als der Server: der lokale Stand gilt und bleibt zu senden', async () => {
		await putLocal(8, true);
		const { source } = fakeServer({ pageNum: 3, lastModifiedUtc: '2026-05-01T09:00:00' });
		const result = await resumeChapter(depsWith(source), target);
		expect(result).toEqual({ page: 8, bookScrollId: null, origin: 'local', needsSync: true });
		expect((await repos.progress.get(target.chapterKey))?.pageNum).toBe(8);
	});

	it('Server ohne echten Stand (0001-01-01) schlägt einen lokalen Stand nie', async () => {
		await putLocal(8, true);
		const { source } = fakeServer({ pageNum: 0, lastModifiedUtc: '0001-01-01T00:00:00' });
		expect((await resumeChapter(depsWith(source), target)).page).toBe(8);
	});

	it('ohne Netz oder bei Fehler zählt der lokale Stand', async () => {
		await putLocal(8, true);
		const { source } = fakeServer({ pageNum: 20, lastModifiedUtc: '2026-05-01T11:00:00' });
		const offline = await resumeChapter(depsWith(source, { online: () => false }), target);
		expect(offline).toMatchObject({ page: 8, origin: 'local' });
		expect(source.getProgress).not.toHaveBeenCalled();

		const broken = fakeServer();
		broken.state.failGet = new OfflineError('/x');
		expect(await resumeChapter(depsWith(broken.source), target)).toMatchObject({
			page: 8,
			origin: 'local'
		});
	});

	it('begrenzt einen "gelesen"-Stand (pageNum = Seitenzahl) auf die letzte Seite', async () => {
		const { source } = fakeServer({ pageNum: 30, lastModifiedUtc: '2026-05-01T11:00:00' });
		expect((await resumeChapter(depsWith(source), target)).page).toBe(29);
	});

	it('reicht Abbruch weiter', async () => {
		const { source, state } = fakeServer();
		state.failGet = new DOMException('abgebrochen', 'AbortError');
		await expect(resumeChapter(depsWith(source), target)).rejects.toBe(state.failGet);
	});

	it('funktioniert gegen den Mock-Kavita (Stand vom Server, Zeitstempel als UTC ohne Z)', async () => {
		const source = createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });
		await source.saveProgress({
			chapterKey: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			pageNum: 9,
			lastModifiedUtc: null
		});
		const result = await resumeChapter(depsWith(source), target);
		expect(result).toMatchObject({ page: 9, origin: 'server' });
	});
});

describe('Speichern beim Blättern', () => {
	it('speichert sofort lokal und sendet erst nach dem Entprellfenster', async () => {
		const { source, state } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, {
			scheduler: clock.scheduler,
			debounceMs: 1500
		});
		await tracker.update(1);
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({ pageNum: 1, dirty: true });
		expect(source.saveProgress).not.toHaveBeenCalled();
		clock.advance(1499);
		expect(source.saveProgress).not.toHaveBeenCalled();
		clock.advance(2);
		await settle();
		expect(state.saved).toHaveLength(1);
		expect(state.saved[0]).toMatchObject({ pageNum: 1, chapterKey: 'kavita:101' });
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({
			dirty: false,
			serverLastModifiedUtc: state.clock
		});
		expect(await repos.outbox.count()).toBe(0);
	});

	it('entprellt schnelles Blättern zu einer einzigen Sendung mit der letzten Seite', async () => {
		const { source, state } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		for (const page of [1, 2, 3, 4, 5]) {
			await tracker.update(page);
			clock.advance(300);
		}
		expect(source.saveProgress).not.toHaveBeenCalled();
		clock.advance(2000);
		await settle();
		expect(state.saved.map((p) => p.pageNum)).toEqual([5]);
	});

	it('meldet die Seitenzahl, sobald die letzte Seite erreicht ist', async () => {
		const { source, state } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(29);
		await tracker.flush();
		expect(state.saved.map((p) => p.pageNum)).toEqual([30]);
	});

	it('meldet die Ausgangsseite nicht und wiederholt keine gleiche Seite', async () => {
		const { source } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		tracker.setBaseline(12);
		await tracker.update(12);
		expect(clock.pending()).toBe(0);
		expect(await repos.progress.get(target.chapterKey)).toBeUndefined();
		await tracker.update(13);
		await tracker.update(13);
		expect(clock.pending()).toBe(1);
	});

	it('flush sendet sofort', async () => {
		const { source, state } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(4);
		await tracker.flush();
		expect(state.saved.map((p) => p.pageNum)).toEqual([4]);
		expect(clock.pending()).toBe(0);
	});

	it('dispose sendet den ausstehenden Stand und nimmt danach nichts mehr an', async () => {
		const { source, state } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(6);
		await tracker.dispose();
		expect(state.saved.map((p) => p.pageNum)).toEqual([6]);
		await tracker.update(7);
		expect((await repos.progress.get(target.chapterKey))?.pageNum).toBe(6);
	});

	it('hält die Reihenfolge ein und löscht dirty nicht, wenn während des Sendens weitergeblättert wurde', async () => {
		const { source, state } = fakeServer();
		let release!: () => void;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const original = source.saveProgress;
		source.saveProgress = vi.fn(async (p, o) => {
			await gate;
			return original(p, o);
		});
		let t = 1000;
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source, { now: () => t }), target, {
			scheduler: clock.scheduler
		});
		await tracker.update(2);
		const sending = tracker.flush();
		await settle();
		t += 10;
		await tracker.update(3); // während die Sendung noch läuft
		release();
		await sending;
		await settle();
		expect(state.saved.map((p) => p.pageNum)).toEqual([2]);
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({ pageNum: 3, dirty: true });
		await tracker.flush();
		expect(state.saved.map((p) => p.pageNum)).toEqual([2, 3]);
		expect((await repos.progress.get(target.chapterKey))?.dirty).toBe(false);
	});
});

describe('Outbox-Vormerkung', () => {
	it('merkt offline sofort vor: dirty und genau ein progress-Eintrag je Kapitel', async () => {
		const { source } = fakeServer();
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source, { online: () => false }), target, {
			scheduler: clock.scheduler
		});
		await tracker.update(3);
		await tracker.update(4);
		await tracker.update(5);
		expect(source.saveProgress).not.toHaveBeenCalled();
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({ pageNum: 5, dirty: true });
		const entries = await repos.outbox.byChapter(target.chapterKey);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ kind: 'progress', chapterId: target.chapterKey });
		const payload = entries[0]?.payload as ProgressOutboxPayload;
		expect(payload).toMatchObject({
			chapterKey: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			pageNum: 5,
			bookScrollId: null
		});
		expect(payload.updatedAtLocal).toBe(
			(await repos.progress.get(target.chapterKey))?.updatedAtLocal
		);
	});

	it('merkt bei einem Sendefehler vor, mit Fehlerart, ohne Details oder Schlüssel', async () => {
		const { source, state } = fakeServer();
		state.failSave = new ServerError('Antwort mit apiKey=GEHEIM');
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(8);
		clock.advance(5000);
		await settle();
		expect(await repos.progress.get(target.chapterKey)).toMatchObject({ pageNum: 8, dirty: true });
		const [entry] = await repos.outbox.byChapter(target.chapterKey);
		expect(entry).toMatchObject({ kind: 'progress', attempts: 1, lastError: 'ServerError' });
		expect(JSON.stringify(entry)).not.toContain('GEHEIM');
	});

	it('erneuert bei weiterem Blättern denselben Eintrag, statt einen zweiten anzulegen', async () => {
		const { source, state } = fakeServer();
		state.failSave = new OfflineError('/api/Reader/progress');
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(2);
		await tracker.flush();
		await tracker.update(9);
		await tracker.flush();
		const entries = await repos.outbox.byChapter(target.chapterKey);
		expect(entries).toHaveLength(1);
		expect((entries[0]?.payload as ProgressOutboxPayload).pageNum).toBe(9);
	});

	it('räumt den Outbox-Eintrag ab, sobald das Senden gelingt', async () => {
		const { source, state } = fakeServer();
		state.failSave = new OfflineError('/x');
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(source), target, { scheduler: clock.scheduler });
		await tracker.update(2);
		await tracker.flush();
		expect(await repos.outbox.count()).toBe(1);
		state.failSave = undefined;
		await tracker.update(3);
		await tracker.flush();
		expect(await repos.outbox.count()).toBe(0);
		expect((await repos.progress.get(target.chapterKey))?.dirty).toBe(false);
	});

	it('speichert ohne Quelle nur lokal und merkt vor', async () => {
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(undefined), target, {
			scheduler: clock.scheduler
		});
		await tracker.update(2);
		expect(await repos.outbox.count()).toBe(1);
		expect((await repos.progress.get(target.chapterKey))?.dirty).toBe(true);
	});

	it('zählt updatedAtLocal streng aufwärts, auch bei gleicher Uhrzeit', async () => {
		const clock = manualScheduler();
		const tracker = createProgressTracker(depsWith(undefined, { now: () => 5000 }), target, {
			scheduler: clock.scheduler
		});
		await tracker.update(1);
		const first = (await repos.progress.get(target.chapterKey))!.updatedAtLocal;
		await tracker.update(2);
		const second = (await repos.progress.get(target.chapterKey))!.updatedAtLocal;
		expect(second).toBeGreaterThan(first);
	});
});

describe('Kapitelwechsel', () => {
	it('öffnet das gefundene Kapitel', () => {
		expect(resolveChapterChange({ status: 'found', chapterKey: 'kavita:2' })).toEqual({
			kind: 'open',
			chapterKey: 'kavita:2'
		});
	});

	it('meldet Rand, nicht heruntergeladene und unbestimmbare Nachbarn', () => {
		expect(resolveChapterChange({ status: 'none' })).toEqual({ kind: 'edge' });
		expect(resolveChapterChange({ status: 'unavailable', chapterKey: 'kavita:3' })).toEqual({
			kind: 'notice',
			reason: 'not-downloaded',
			chapterKey: 'kavita:3'
		});
		expect(resolveChapterChange({ status: 'unknown' })).toEqual({
			kind: 'notice',
			reason: 'unknown'
		});
	});
});

describe('Weiterlesen-Einstieg für Serien (A-21)', () => {
	const volume = (id: number, number: number): VolumeRecord => ({
		id: `kavita:${id}`,
		seriesId: 'kavita:1',
		number,
		name: `Band ${number}`,
		fetchedAt: 1
	});
	const chapter = (
		id: number,
		volumeId: number,
		sortOrder: number,
		pagesRead = 0
	): ChapterRecord => ({
		id: `kavita:${id}`,
		volumeId: `kavita:${volumeId}`,
		seriesId: 'kavita:1',
		libraryId: 'kavita:1',
		number: String(id),
		title: '',
		pages: 10,
		format: 'image',
		fetchedAt: 1,
		sortOrder,
		pagesRead
	});
	const complete = (id: number): DownloadRecord => ({
		chapterId: `kavita:${id}`,
		seriesId: 'kavita:1',
		volumeId: 'kavita:11',
		libraryId: 'kavita:1',
		kind: 'image',
		state: 'complete',
		unitsTotal: 10,
		unitsDone: 10,
		bytes: 1,
		createdAt: 1,
		completedAt: 1,
		lastReadAt: null,
		pinned: false,
		origin: 'manual',
		error: null
	});
	const full = (source: ContentSource | undefined, online = true) => ({
		...depsWith(source, { online: () => online }),
		repos
	});

	beforeEach(async () => {
		await repos.volumes.replaceForSeries(
			'kavita:1',
			[volume(11, 1), volume(12, 2)],
			[chapter(1, 11, 0, 10), chapter(2, 11, 1, 4), chapter(3, 12, 0)]
		);
	});

	it('fragt online die Quelle', async () => {
		const source = {
			...createFakeSource({ id: 'kavita', capabilities: { progressSync: true } }),
			continuePoint: vi.fn(async () => 'kavita:3')
		};
		expect(await continueChapter(full(source), 'kavita:1')).toBe('kavita:3');
		expect(source.continuePoint).toHaveBeenCalledWith('kavita:1', expect.anything());
	});

	it('gegen den Mock-Kavita: liefert das Kapitel der Serie', async () => {
		const source = createKavitaSource({ baseUrl: base, getAuthKey: () => DEFAULT_KEY });
		expect(await continueChapter(full(source), 'kavita:1')).toBe('kavita:101');
	});

	it('ordnet ohne Netz lokal: erstes nicht fertig gelesenes, aber heruntergeladenes Kapitel', async () => {
		expect(await continueChapter(full(undefined, false), 'kavita:1')).toBeNull();
		await repos.downloads.put(complete(3));
		expect(await continueChapter(full(undefined, false), 'kavita:1')).toBe('kavita:3');
		await repos.downloads.put(complete(2));
		expect(await continueChapter(full(undefined, false), 'kavita:1')).toBe('kavita:2');
		// Kapitel 1 ist gelesen und wird nie vorgeschlagen, auch wenn heruntergeladen
		await repos.downloads.put(complete(1));
		expect(await continueChapter(full(undefined, false), 'kavita:1')).toBe('kavita:2');
	});

	it('bevorzugt lokalen, noch nicht gemeldeten Lesestand vor dem Stand der Quelle', async () => {
		await repos.downloads.put(complete(2));
		await repos.progress.put({
			chapterId: 'kavita:2',
			seriesId: 'kavita:1',
			volumeId: 'kavita:11',
			libraryId: 'kavita:1',
			pageNum: 10,
			bookScrollId: null,
			updatedAtLocal: 1,
			serverLastModifiedUtc: null,
			dirty: true
		});
		await repos.downloads.put(complete(3));
		expect(await continueChapter(full(undefined, false), 'kavita:1')).toBe('kavita:3');
	});

	it('fällt bei einem Fehler der Quelle auf lokal zurück', async () => {
		const source = {
			...createFakeSource({ id: 'kavita', capabilities: { progressSync: true } }),
			continuePoint: async () => {
				throw new OfflineError('/x');
			}
		};
		await repos.downloads.put(complete(2));
		expect(await continueChapter(full(source), 'kavita:1')).toBe('kavita:2');
	});
});
