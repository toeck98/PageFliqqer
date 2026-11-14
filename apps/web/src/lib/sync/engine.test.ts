import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OfflineError, ServerError, UnauthorizedError } from '#lib/sources/errors.ts';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, SourceProgress } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ProgressRecord } from '#lib/storage/schema.ts';
import { ServerClock, sampleFromDateHeader, withClockObservation } from './clock.ts';
import {
	SYNC_LOG_AREA,
	SyncEngine,
	type Interval,
	type SyncEngineDeps,
	type SyncStatus
} from './engine.ts';
import { consolidateOutbox, payloadFromRecord, summarizeOutbox, syncBackoff } from './outbox.ts';
import { toReportedPage } from './progress.ts';

const CH = 'kavita:101';
const T = (iso: string) => Date.parse(`${iso}Z`);

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(() => {
	db = new ReaderDb(`sync-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

/** Server, der Lesestände wie Kavita hält: je Kapitel eine Seite und der Zeitstempel der letzten Änderung. */
function fakeServer(initial: { page: number; at: string | null } = { page: 0, at: null }) {
	const chapters = new Map<string, { pageNum: number; lastModifiedUtc: string }>();
	const entry = (key: string) => {
		let e = chapters.get(key);
		if (!e) {
			e = { pageNum: initial.page, lastModifiedUtc: initial.at ?? '0001-01-01T00:00:00' };
			chapters.set(key, e);
		}
		return e;
	};
	const state = {
		/** Stand des Kapitels CH (Kurzschreibweise für die meisten Tests). */
		get pageNum() {
			return entry(CH).pageNum;
		},
		set pageNum(value: number) {
			entry(CH).pageNum = value;
		},
		get lastModifiedUtc() {
			return entry(CH).lastModifiedUtc;
		},
		set lastModifiedUtc(value: string) {
			entry(CH).lastModifiedUtc = value;
		},
		chapters,
		entry,
		/** Zeitstempel, den der Server beim nächsten Speichern vergibt. */
		stampOnSave: '2026-06-01T12:00:00',
		failGet: undefined as unknown,
		failSave: undefined as unknown,
		saved: [] as SourceProgress[]
	};
	const source: ContentSource = {
		...createFakeSource({ id: 'kavita', capabilities: { progressSync: true } }),
		getProgress: vi.fn(async (chapterKey: string): Promise<SourceProgress> => {
			if (state.failGet) throw state.failGet;
			const e = entry(chapterKey);
			return {
				chapterKey,
				seriesKey: 'kavita:1',
				volumeKey: 'kavita:11',
				libraryKey: 'kavita:1',
				pageNum: e.pageNum,
				bookScrollId: null,
				lastModifiedUtc: e.lastModifiedUtc
			};
		}),
		saveProgress: vi.fn(async (p: SourceProgress) => {
			if (state.failSave) throw state.failSave;
			state.saved.push(p);
			const e = entry(p.chapterKey);
			e.pageNum = p.pageNum;
			e.lastModifiedUtc = state.stampOnSave;
		})
	};
	return { state, source };
}

/** Lokaler Stand wie nach dem Lesen im Reader: Lesestand dirty plus Outbox-Eintrag. */
async function readOffline(page: number, atIso: string, chapter = CH): Promise<ProgressRecord> {
	// Wie der Tracker: Der zuletzt bekannte Zeitstempel des Servers bleibt am Lesestand.
	const previous = await repos.progress.get(chapter);
	const record: ProgressRecord = {
		chapterId: chapter,
		seriesId: 'kavita:1',
		volumeId: 'kavita:11',
		libraryId: 'kavita:1',
		pageNum: page,
		bookScrollId: null,
		updatedAtLocal: T(atIso),
		serverLastModifiedUtc: previous?.serverLastModifiedUtc ?? null,
		dirty: true
	};
	await repos.progress.put(record);
	await repos.outbox.putProgress(chapter, payloadFromRecord(record), T(atIso));
	return record;
}

function makeEngine(
	source: ContentSource | undefined,
	extra: Partial<SyncEngineDeps> & {
		clockNow?: { value: number };
		online?: { value: boolean };
	} = {}
) {
	const online = extra.online ?? { value: true };
	const now = extra.clockNow ?? { value: T('2026-06-01T13:00:00') };
	const engine = new SyncEngine({
		repos,
		sourceFor: () => source,
		clock: new ServerClock(() => now.value),
		isOnline: () => online.value,
		now: () => now.value,
		...extra
	});
	return { engine, online, now };
}

const logs = () => repos.log.recentByArea(SYNC_LOG_AREA, 50);

describe('Konfliktregel (D-11, FR-311)', () => {
	it('Fall 1: offline bis Seite 10, danach auf anderem Gerät bis Seite 50 – der Server gewinnt, überall steht 50', async () => {
		// Offline gelesen um 10:00; ein anderes Gerät liest um 11:00 bis Seite 50.
		await readOffline(10, '2026-06-01T10:00:00');
		const { state, source } = fakeServer({ page: 50, at: '2026-06-01T11:00:00' });
		const { engine } = makeEngine(source);

		const result = await engine.syncNow();

		expect(result).toMatchObject({ sent: 0, serverWon: 1, failed: 0, stopped: null });
		expect(source.saveProgress).not.toHaveBeenCalled();
		expect(state.pageNum).toBe(50);
		const local = await repos.progress.get(CH);
		expect(local).toMatchObject({
			pageNum: 50,
			dirty: false,
			serverLastModifiedUtc: '2026-06-01T11:00:00'
		});
		expect(await repos.outbox.count()).toBe(0);
		const entry = (await logs())[0];
		expect(entry).toMatchObject({
			message: 'server-wins',
			context: { localPage: 10, serverPage: 50 }
		});
		expect(engine.status()).toMatchObject({ state: 'idle', pending: 0 });
	});

	it('Fall 2: Server Seite 50 (alt), danach offline zurück auf Seite 5 – der lokale Stand gewinnt, überall steht 5', async () => {
		// Server hat Seite 50 vom Vortag; offline zurückgeblättert auf Seite 5 um 10:00.
		const { state, source } = fakeServer({ page: 50, at: '2026-05-31T20:00:00' });
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine } = makeEngine(source);

		const result = await engine.syncNow();

		expect(result).toMatchObject({ sent: 1, serverWon: 0, failed: 0 });
		expect(state.saved).toHaveLength(1);
		expect(state.saved[0]).toMatchObject({ chapterKey: CH, pageNum: 5 });
		expect(state.pageNum).toBe(5);
		const local = await repos.progress.get(CH);
		expect(local).toMatchObject({
			pageNum: 5,
			dirty: false,
			serverLastModifiedUtc: '2026-06-01T12:00:00'
		});
		expect(await repos.outbox.count()).toBe(0);
		expect((await logs())[0]).toMatchObject({
			message: 'sent',
			context: { page: 5, serverPage: 50 }
		});
	});

	it('schreibt nach "sent" nichts zurück, was der Server nicht kennt, und bleibt bei dirty = false', async () => {
		const { source } = fakeServer({ page: 0, at: null });
		await readOffline(7, '2026-06-01T10:00:00');
		const { engine } = makeEngine(source);
		await engine.syncNow();
		expect((await repos.progress.get(CH))?.dirty).toBe(false);
		// Ein zweiter Lauf hat nichts zu tun.
		const again = await engine.syncNow();
		expect(again).toMatchObject({ sent: 0, serverWon: 0 });
		expect(source.saveProgress).toHaveBeenCalledTimes(1);
	});

	it('behandelt einen Serverstand "0001-01-01" (nie gelesen) nicht als neuer', async () => {
		const { state, source } = fakeServer({ page: 0, at: null });
		await readOffline(3, '2026-06-01T10:00:00');
		await makeEngine(source).engine.syncNow();
		expect(state.pageNum).toBe(3);
	});

	it('berücksichtigt den Uhrenversatz: Geht die Geräteuhr nach, gewinnt trotzdem der spätere Stand', async () => {
		// Geräteuhr geht 1 Stunde nach: lokal "10:00" ist in Serverzeit 11:00.
		const clock = new ServerClock(() => 0);
		clock.observe({ offsetMs: 3_600_000, roundTripMs: 10 });
		// Der Server hat 10:30 (Serverzeit): später als die lokale Angabe 10:00, aber früher als
		// 11:00 in Serverzeit – lokal ist tatsächlich neuer.
		const { state, source } = fakeServer({ page: 50, at: '2026-06-01T10:30:00' });
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine } = makeEngine(source, { clock });
		const result = await engine.syncNow();
		expect(result.sent).toBe(1);
		expect(state.pageNum).toBe(5);

		// Gegenprobe ohne Korrektur: Der Server (10:30) wäre neuer als lokal (10:00) und gewänne.
		await db.delete();
		await db.open();
		const second = fakeServer({ page: 50, at: '2026-06-01T10:30:00' });
		await readOffline(5, '2026-06-01T10:00:00');
		const plain = await makeEngine(second.source).engine.syncNow();
		expect(plain.serverWon).toBe(1);
	});

	it('rechnet den Server-Zeitstempel bei "Server gewinnt" in Geräteuhr zurück', async () => {
		const clock = new ServerClock(() => 0);
		clock.observe({ offsetMs: 60_000, roundTripMs: 10 });
		await readOffline(10, '2026-06-01T10:00:00');
		const { source } = fakeServer({ page: 50, at: '2026-06-01T11:00:00' });
		await makeEngine(source, { clock }).engine.syncNow();
		expect((await repos.progress.get(CH))?.updatedAtLocal).toBe(T('2026-06-01T11:00:00') - 60_000);
	});

	it('lässt lokal gewinnen, wenn der Server seit dem letzten Abgleich unverändert ist', async () => {
		const { state, source } = fakeServer({ page: 10, at: '2026-06-01T10:00:05' });
		// Lokaler Stand ist 5 s älter als der Stempel unseres eigenen früheren Sendens.
		const record = await readOffline(11, '2026-06-01T10:00:00');
		await repos.progress.put({ ...record, serverLastModifiedUtc: '2026-06-01T10:00:05' });
		await makeEngine(source).engine.syncNow();
		expect(state.pageNum).toBe(11);
	});
});

describe('Outbox, Verdichtung und Sicherheitsnetz (FR-309)', () => {
	it('hält je Kapitel höchstens einen Eintrag mit dem jüngsten Stand', async () => {
		await readOffline(1, '2026-06-01T10:00:00');
		await readOffline(2, '2026-06-01T10:01:00');
		await readOffline(3, '2026-06-01T10:02:00');
		const entries = await repos.outbox.byKind('progress');
		expect(entries).toHaveLength(1);
		expect(entries[0]?.payload).toMatchObject({ pageNum: 3 });
	});

	it('räumt Doppelte auf und legt fehlende Einträge für dirty-Stände an', async () => {
		const record = await readOffline(4, '2026-06-01T10:00:00');
		// Doppelter Eintrag (z. B. aus einem älteren Stand der App) und ein Stand ohne Eintrag.
		await repos.outbox.add({ kind: 'progress', chapterId: CH, payload: payloadFromRecord(record) });
		await repos.progress.put({
			...record,
			chapterId: 'kavita:102',
			updatedAtLocal: T('2026-06-01T10:05:00')
		});
		expect(await repos.outbox.count()).toBe(2);
		expect(await consolidateOutbox(repos, 1)).toBeGreaterThan(0);
		const entries = await repos.outbox.byKind('progress');
		expect(entries.map((e) => e.chapterId).sort()).toEqual([CH, 'kavita:102']);
	});

	it('berücksichtigt progress.dirty() für Stände, die beim Schließen noch im Entprellfenster lagen', async () => {
		const { state, source } = fakeServer({ page: 0, at: null });
		const record = await readOffline(9, '2026-06-01T10:00:00');
		// Ohne Outbox-Eintrag, nur dirty.
		for (const e of await repos.outbox.byKind('progress'))
			await repos.outbox.remove(e.id as number);
		expect(await repos.outbox.count()).toBe(0);
		expect((await summarizeOutbox(repos)).total).toBe(1);

		const result = await makeEngine(source).engine.syncNow();
		expect(result.sent).toBe(1);
		expect(state.pageNum).toBe(record.pageNum);
		expect((await repos.progress.get(CH))?.dirty).toBe(false);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('aktualisiert einen veralteten Eintrag auf den jüngeren lokalen Stand', async () => {
		const record = await readOffline(4, '2026-06-01T10:00:00');
		await repos.progress.put({
			...record,
			pageNum: 8,
			updatedAtLocal: T('2026-06-01T10:30:00')
		});
		const { state, source } = fakeServer();
		await makeEngine(source).engine.syncNow();
		expect(state.pageNum).toBe(8);
	});

	it('behält einen Eintrag, den der Reader während des Abgleichs auf einen neueren Stand gesetzt hat', async () => {
		const { state, source } = fakeServer();
		await readOffline(5, '2026-06-01T10:00:00');
		source.saveProgress = vi.fn(async (p: SourceProgress) => {
			state.saved.push(p);
			state.pageNum = p.pageNum;
			state.lastModifiedUtc = state.stampOnSave;
			// Mitten im Senden blättert der Nutzer weiter.
			await readOffline(6, '2026-06-01T10:00:30');
		});
		await makeEngine(source).engine.syncNow();
		expect(state.pageNum).toBe(5);
		expect(await repos.progress.get(CH)).toMatchObject({ pageNum: 6, dirty: true });
		const entries = await repos.outbox.byKind('progress');
		expect(entries).toHaveLength(1);
		expect(entries[0]?.payload).toMatchObject({ pageNum: 6 });
	});

	it('überspringt Quellen ohne Abgleich und entfernt den Eintrag', async () => {
		const noSync = createFakeSource({ id: 'kavita' });
		await readOffline(2, '2026-06-01T10:00:00');
		const result = await makeEngine(noSync).engine.syncNow();
		expect(result.skipped).toBe(1);
		expect(await repos.outbox.count()).toBe(0);
	});

	it('meldet Zähler und Fehler der Outbox', async () => {
		await readOffline(1, '2026-06-01T10:00:00');
		await readOffline(1, '2026-06-01T10:00:00', 'kavita:102');
		const id = (await repos.outbox.byChapter('kavita:102'))[0]?.id as number;
		await repos.outbox.recordFailure(id, 'ServerError', 1);
		expect(await summarizeOutbox(repos)).toEqual({ total: 2, failing: 1, chapters: 2 });
	});
});

describe('Fehler, Abstand und Abbruch (F-03)', () => {
	it('erhöht attempts und setzt nextAttemptAt exponentiell; Fehler bleibt ohne Adresse', async () => {
		const { state, source } = fakeServer();
		state.failGet = new ServerError('Proxy');
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine, now } = makeEngine(source);

		const first = await engine.syncNow();
		expect(first.failed).toBe(1);
		let entry = (await repos.outbox.byKind('progress'))[0]!;
		expect(entry).toMatchObject({ attempts: 1, lastError: 'ServerError' });
		expect(entry.nextAttemptAt).toBe(now.value + syncBackoff(1));
		expect(engine.status()).toMatchObject({
			state: 'error',
			pending: 1,
			failing: 1,
			lastError: 'ServerError'
		});

		// Noch nicht fällig: automatische Läufe lassen den Eintrag liegen, "Jetzt abgleichen" nicht.
		const auto = await engine.sync('interval');
		expect(auto).toMatchObject({ failed: 0, sent: 0 });
		expect(state.saved).toHaveLength(0);
		const manual = await engine.syncNow();
		expect(manual.failed).toBe(1);
		entry = (await repos.outbox.byKind('progress'))[0]!;
		expect(entry.attempts).toBe(2);
		expect(entry.nextAttemptAt).toBe(now.value + syncBackoff(2));

		// Fällig und Server wieder da.
		state.failGet = undefined;
		now.value += syncBackoff(2) + 1;
		const later = await engine.sync('interval');
		expect(later.sent).toBe(1);
		expect(engine.status()).toMatchObject({ state: 'idle', pending: 0, lastError: null });
		expect(JSON.stringify(await logs())).not.toMatch(/http|x-api-key/i);
	});

	it('wächst der Abstand verdoppelnd bis zur Obergrenze', () => {
		expect([1, 2, 3, 4].map(syncBackoff)).toEqual([5000, 10000, 20000, 40000]);
		expect(syncBackoff(30)).toBe(15 * 60_000);
	});

	it('stoppt bei 401, meldet es und versucht nicht weiter', async () => {
		const { state, source } = fakeServer();
		state.failGet = new UnauthorizedError('Key');
		await readOffline(5, '2026-06-01T10:00:00');
		await readOffline(6, '2026-06-01T10:00:00', 'kavita:102');
		const onUnauthorized = vi.fn();
		const { engine } = makeEngine(source, { onUnauthorized });
		const result = await engine.syncNow();
		expect(result.stopped).toBe('unauthorized');
		expect(source.getProgress).toHaveBeenCalledTimes(1);
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
		expect(engine.status().state).toBe('unauthorized');
		// Kein Fehlversuch gezählt: Mit neuem Key geht es sofort weiter.
		expect((await repos.outbox.byKind('progress')).every((e) => e.attempts === 0)).toBe(true);
		state.failGet = undefined;
		const after = await engine.syncNow();
		expect(after.sent).toBe(2);
		expect(engine.status().state).toBe('idle');
	});

	it('beendet den Lauf ohne Fehlversuch, wenn das Netz mitten im Abgleich verschwindet', async () => {
		const { state, source } = fakeServer();
		state.failGet = new OfflineError('kein Netz');
		await readOffline(5, '2026-06-01T10:00:00');
		const result = await makeEngine(source).engine.syncNow();
		expect(result.stopped).toBe('offline');
		expect((await repos.outbox.byKind('progress'))[0]).toMatchObject({ attempts: 0 });
	});

	it('tut offline nichts und zeigt "offline"', async () => {
		const { source } = fakeServer();
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine, online } = makeEngine(source, { online: { value: false } });
		const result = await engine.syncNow();
		expect(result.stopped).toBe('offline');
		expect(source.getProgress).not.toHaveBeenCalled();
		await engine.refresh();
		expect(engine.status()).toMatchObject({ state: 'offline', pending: 1 });
		online.value = true;
		await engine.refresh();
		expect(engine.status().state).toBe('pending');
	});

	it('fasst gleichzeitige Auslöser zusammen: ein laufender Abgleich plus genau ein weiterer', async () => {
		const { source } = fakeServer();
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const original = source.getProgress;
		let calls = 0;
		source.getProgress = vi.fn(async (...args: Parameters<typeof original>) => {
			calls++;
			if (calls === 1) await gate;
			return original(...args);
		});
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine } = makeEngine(source);
		const first = engine.sync('start');
		const second = engine.sync('visible');
		const third = engine.sync('online');
		expect(second).toBe(first);
		expect(third).toBe(first);
		release();
		await first;
		// Erster Lauf: 2 Aufrufe von getProgress (Serverstand, Zeitstempel danach); Zweitlauf nichts mehr.
		expect(source.saveProgress).toHaveBeenCalledTimes(1);
	});
});

describe('Auslöser und Status', () => {
	function fakeInterval() {
		const timers = new Map<number, { cb: () => void; ms: number }>();
		let id = 0;
		const scheduler: Interval = {
			setInterval(cb, ms) {
				timers.set(++id, { cb, ms });
				return id;
			},
			clearInterval(h) {
				timers.delete(h as number);
			}
		};
		return { scheduler, timers, tick: () => [...timers.values()].forEach((t) => t.cb()) };
	}

	it('gleicht beim Start ab und danach alle 60 Sekunden, solange online und sichtbar', async () => {
		const { source } = fakeServer();
		const ticker = fakeInterval();
		const visible = { value: true };
		const { engine, online } = makeEngine(source, {
			scheduler: ticker.scheduler,
			isVisible: () => visible.value
		});
		await readOffline(5, '2026-06-01T10:00:00');
		await engine.start();
		expect(source.saveProgress).toHaveBeenCalledTimes(1);
		expect([...ticker.timers.values()].map((t) => t.ms)).toEqual([60_000]);

		await readOffline(6, '2026-06-01T10:10:00');
		visible.value = false;
		ticker.tick();
		await vi.waitFor(() => undefined);
		expect(source.saveProgress).toHaveBeenCalledTimes(1);

		visible.value = true;
		online.value = false;
		ticker.tick();
		expect(source.saveProgress).toHaveBeenCalledTimes(1);

		online.value = true;
		ticker.tick();
		await engine.sync('interval').catch(() => undefined);
		await vi.waitFor(() => expect(source.saveProgress).toHaveBeenCalledTimes(2));

		engine.stop();
		expect(ticker.timers.size).toBe(0);
	});

	it('leert die Outbox nach Rückkehr des Netzes ohne weiteres Zutun (FR-310)', async () => {
		const { state, source } = fakeServer();
		await readOffline(12, '2026-06-01T10:00:00');
		const { engine, online } = makeEngine(source, { online: { value: false } });
		await engine.sync('start');
		expect(await repos.outbox.count()).toBe(1);
		online.value = true;
		await engine.handleOnline();
		expect(await repos.outbox.count()).toBe(0);
		expect(state.pageNum).toBe(12);
		await readOffline(13, '2026-06-01T10:20:00');
		await engine.handleVisible();
		expect(state.pageNum).toBe(13);
	});

	it('ruft onSynced nur, wenn alles gemeldet ist, und merkt lastSyncAt', async () => {
		const { state, source } = fakeServer();
		const onSynced = vi.fn();
		await readOffline(5, '2026-06-01T10:00:00');
		state.failGet = new ServerError('x');
		const { engine, now } = makeEngine(source, { onSynced });
		await engine.syncNow();
		expect(onSynced).not.toHaveBeenCalled();
		state.failGet = undefined;
		await engine.syncNow();
		expect(onSynced).toHaveBeenCalledTimes(1);
		expect(engine.status().lastSyncAt).toBe(now.value);
	});

	it('benachrichtigt Abonnenten über Statuswechsel', async () => {
		const { source } = fakeServer();
		await readOffline(5, '2026-06-01T10:00:00');
		const { engine } = makeEngine(source);
		const seen: SyncStatus['state'][] = [];
		engine.subscribe((s) => seen.push(s.state));
		await engine.syncNow();
		expect(seen).toContain('running');
		expect(seen.at(-1)).toBe('idle');
	});
});

describe('Uhrenabgleich', () => {
	it('schätzt den Versatz aus dem Date-Kopf und bevorzugt kurze Laufzeiten', () => {
		const header = 'Mon, 01 Jun 2026 12:00:00 GMT';
		const server = Date.parse(header);
		// Gerät geht 10 s vor: Anfrage um server+10 s, Laufzeit 200 ms.
		const sample = sampleFromDateHeader(header, server + 10_000, server + 10_200);
		expect(sample).toEqual({ offsetMs: 500 - 10_100, roundTripMs: 200 });
		expect(sampleFromDateHeader(null, 0, 1)).toBeNull();
		expect(sampleFromDateHeader('Unsinn', 0, 1)).toBeNull();

		const clock = new ServerClock(() => 0);
		clock.observe({ offsetMs: 1000, roundTripMs: 500 });
		clock.observe({ offsetMs: 2000, roundTripMs: 900 });
		expect(clock.offsetMs).toBe(1000);
		clock.observe({ offsetMs: 1500, roundTripMs: 100 });
		expect(clock.offsetMs).toBe(1500);
		expect(clock.toServerTime(10)).toBe(1510);
		expect(clock.toDeviceTime(1510)).toBe(10);
		expect(clock.skewed).toBe(false);
		clock.observe({ offsetMs: 10 * 60_000, roundTripMs: 1 });
		expect(clock.skewed).toBe(true);
	});

	it('liest den Date-Kopf über einen umhüllten fetch, ohne Anfrage oder Antwort zu verändern', async () => {
		const header = 'Mon, 01 Jun 2026 12:00:00 GMT';
		const server = Date.parse(header);
		let t = server;
		const inner = vi.fn(async () => new Response('ok', { headers: { Date: header } }));
		const clock = new ServerClock(() => t);
		const wrapped = withClockObservation(inner as unknown as typeof fetch, clock, () => (t += 100));
		const response = await wrapped('https://example.invalid/x', {
			headers: { 'x-api-key': 'geheim' }
		});
		expect(await response.text()).toBe('ok');
		expect(inner).toHaveBeenCalledWith('https://example.invalid/x', {
			headers: { 'x-api-key': 'geheim' }
		});
		expect(clock.measured).toBe(true);
	});
});

describe('Seitenzählung bleibt kompatibel', () => {
	it('sendet die gemeldete Seite (letzte Seite = Seitenzahl)', async () => {
		const { state, source } = fakeServer();
		await readOffline(toReportedPage(29, 30), '2026-06-01T10:00:00');
		await makeEngine(source).engine.syncNow();
		expect(state.pageNum).toBe(30);
	});
});
