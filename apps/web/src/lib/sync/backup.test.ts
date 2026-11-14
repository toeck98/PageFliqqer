import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeSource } from '#lib/sources/fake-source.ts';
import type { ContentSource, SourceProgress } from '#lib/sources/types.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ProgressRecord } from '#lib/storage/schema.ts';
import {
	BACKUP_FORMAT,
	BACKUP_VERSION,
	DEFAULT_REMINDER_SETTINGS,
	MAX_READING_GAP_MS,
	REMINDER_MOMENTS,
	accrueOfflineReading,
	backupFileName,
	buildBackup,
	checkReminder,
	countOfflineChapter,
	createOfflineReadingClock,
	evaluateReminder,
	initialCounters,
	loadCounters,
	loadReminderSettings,
	mergeBackup,
	parseBackup,
	parseReminderSettings,
	resetCounters,
	saveReminderSettings,
	serializeBackup,
	snoozeReminders,
	updateCounters,
	type OfflineCounters,
	type ReminderSettings
} from './backup.ts';
import { ServerClock } from './clock.ts';
import { SyncEngine } from './engine.ts';
import { payloadFromRecord, summarizeOutbox } from './outbox.ts';

const TEST_KEY = 'TESTKEY-0123456789-abcdef';

let n = 0;
const dbs: ReaderDb[] = [];
function freshRepos(): Repos {
	const db = new ReaderDb(`backup-${n++}`);
	dbs.push(db);
	return createRepos(db);
}
let repos: Repos;
beforeEach(() => {
	repos = freshRepos();
});
afterEach(async () => {
	for (const db of dbs.splice(0)) {
		db.close();
		await db.delete();
	}
});

const progress = (
	chapter: string,
	page: number,
	at: number,
	extra: Partial<ProgressRecord> = {}
): ProgressRecord => ({
	chapterId: chapter,
	seriesId: 'kavita:1',
	volumeId: 'kavita:11',
	libraryId: 'kavita:1',
	pageNum: page,
	bookScrollId: null,
	updatedAtLocal: at,
	serverLastModifiedUtc: null,
	dirty: true,
	...extra
});

async function readOffline(r: Repos, record: ProgressRecord): Promise<void> {
	await r.progress.put(record);
	if (record.dirty)
		await r.outbox.putProgress(record.chapterId, payloadFromRecord(record), record.updatedAtLocal);
}

describe('Sicherungsdatei', () => {
	it('enthält offene Stände und die Outbox, aber keine bereits gemeldeten Stände', async () => {
		await readOffline(repos, progress('kavita:101', 10, 1000));
		await readOffline(repos, progress('kavita:102', 3, 2000, { dirty: false }));
		await repos.outbox.add({ kind: 'bookmark', chapterId: 'kavita:101', payload: { page: 4 } }, 5);
		const file = await buildBackup(repos, 123_456);
		expect(file).toMatchObject({
			format: BACKUP_FORMAT,
			version: BACKUP_VERSION,
			createdAt: 123_456
		});
		expect(file.progress.map((p) => p.chapterKey)).toEqual(['kavita:101']);
		expect(file.outbox.map((e) => e.kind).sort()).toEqual(['bookmark', 'progress']);
	});

	it('enthält den Auth Key nicht (Test-Key aus der Tabelle auth)', async () => {
		await repos.auth.save({
			authKey: TEST_KEY,
			username: 'leser',
			kavitaVersion: '0.9.1',
			keyExpiresAt: null,
			validatedAt: 1
		});
		await repos.sources.put({
			id: 'kavita',
			kind: 'kavita',
			name: 'Kavita',
			proxyPrefix: '/api',
			catalogPath: '/api/',
			authKind: 'authkey',
			credential: TEST_KEY,
			capabilities: {
				progressSync: true,
				pageDimensions: true,
				search: true,
				pageStreaming: true,
				fileDownload: false,
				readingLists: true,
				epub: false,
				thumbnails: false,
				bookmarks: false,
				markRead: false,
				collections: false
			},
			addedAt: 1
		});
		await readOffline(repos, progress('kavita:101', 10, 1000));
		const text = serializeBackup(await buildBackup(repos, 1));
		expect(text).not.toContain(TEST_KEY);
		expect(text.toLowerCase()).not.toContain('authkey');
		expect(text).not.toContain('leser');
		// Eine Zeitreise durch die Prüfung: Die Datei lässt sich wieder lesen.
		expect(parseBackup(text).ok).toBe(true);
	});

	it('benennt die Datei nach dem Datum', () => {
		expect(backupFileName(Date.parse('2026-11-14T10:00:00Z'))).toBe(
			'pagefliqqer-lesestaende-2026-11-14.json'
		);
	});

	it('prüft Format und Version', async () => {
		const good = serializeBackup(await buildBackup(repos, 1));
		expect(parseBackup(good).ok).toBe(true);
		expect(parseBackup('{kaputt')).toEqual({ ok: false, reason: 'not-json' });
		expect(parseBackup('[]')).toEqual({ ok: false, reason: 'not-a-backup' });
		expect(parseBackup('{"format":"anderes"}')).toEqual({ ok: false, reason: 'not-a-backup' });
		const future = JSON.stringify({ ...JSON.parse(good), version: BACKUP_VERSION + 1 });
		expect(parseBackup(future)).toEqual({ ok: false, reason: 'unsupported-version' });
		const broken = JSON.stringify({ ...JSON.parse(good), progress: [{ chapterKey: 5 }] });
		expect(parseBackup(broken)).toEqual({ ok: false, reason: 'invalid' });
		const unknownKind = JSON.stringify({
			...JSON.parse(good),
			outbox: [{ kind: 'unsinn', chapterKey: 'kavita:1', payload: null, createdAt: 1 }]
		});
		expect(parseBackup(unknownKind)).toEqual({ ok: false, reason: 'invalid' });
	});

	it('verwirft unbekannte Felder beim Lesen', async () => {
		await readOffline(repos, progress('kavita:101', 10, 1000));
		const raw = JSON.parse(serializeBackup(await buildBackup(repos, 1)));
		raw.progress[0].authKey = TEST_KEY;
		raw.extra = TEST_KEY;
		const parsed = parseBackup(JSON.stringify(raw));
		expect(parsed.ok && JSON.stringify(parsed.file)).not.toContain(TEST_KEY);
	});
});

describe('Einspielen', () => {
	it('übernimmt Stände, markiert sie als offen und stellt die Outbox her', async () => {
		const source = freshRepos();
		await readOffline(source, progress('kavita:101', 10, 1000));
		await readOffline(source, progress('kavita:102', 20, 2000));
		const file = parseBackup(serializeBackup(await buildBackup(source, 1)));
		if (!file.ok) throw new Error('Datei ungültig');

		const summary = await mergeBackup(repos, file.file, 5000);
		expect(summary).toEqual({ applied: 2, skipped: 0, restoredEntries: 0 });
		expect(await repos.progress.get('kavita:101')).toMatchObject({ pageNum: 10, dirty: true });
		expect((await repos.outbox.byKind('progress')).map((e) => e.chapterId).sort()).toEqual([
			'kavita:101',
			'kavita:102'
		]);
	});

	it('führt pro Kapitel nach Zeitstempel zusammen: der jüngere Stand gewinnt', async () => {
		// Lokal: 101 neuer als die Datei, 102 älter, 103 gleich alt, 104 gibt es lokal nicht.
		const other = freshRepos();
		await readOffline(other, progress('kavita:101', 10, 1000));
		await readOffline(other, progress('kavita:102', 20, 3000));
		await readOffline(other, progress('kavita:103', 30, 3000));
		await readOffline(other, progress('kavita:104', 40, 4000));
		const file = await buildBackup(other, 1);

		await readOffline(repos, progress('kavita:101', 99, 2000));
		await readOffline(repos, progress('kavita:102', 1, 1000));
		await readOffline(repos, progress('kavita:103', 77, 3000));

		const summary = await mergeBackup(repos, file, 9000);
		expect(summary).toMatchObject({ applied: 2, skipped: 2 });
		expect((await repos.progress.get('kavita:101'))?.pageNum).toBe(99);
		expect((await repos.progress.get('kavita:102'))?.pageNum).toBe(20);
		expect((await repos.progress.get('kavita:103'))?.pageNum).toBe(77);
		expect((await repos.progress.get('kavita:104'))?.pageNum).toBe(40);
		// Pro Kapitel höchstens ein Eintrag, mit dem Stand des Gewinners.
		const entries = await repos.outbox.byKind('progress');
		expect(entries).toHaveLength(4);
		const byChapter = new Map(entries.map((e) => [e.chapterId, e.payload as { pageNum: number }]));
		expect(byChapter.get('kavita:101')?.pageNum).toBe(99);
		expect(byChapter.get('kavita:102')?.pageNum).toBe(20);
	});

	it('stellt die Outbox ohne Doppelte wieder her, auch beim zweiten Einspielen', async () => {
		const other = freshRepos();
		await readOffline(other, progress('kavita:101', 10, 1000));
		await other.outbox.add({ kind: 'bookmark', chapterId: 'kavita:101', payload: { page: 4 } }, 5);
		await other.outbox.add({ kind: 'mark-read', chapterId: 'kavita:102', payload: {} }, 6);
		const file = await buildBackup(other, 1);

		const first = await mergeBackup(repos, file, 100);
		expect(first).toEqual({ applied: 1, skipped: 0, restoredEntries: 2 });
		const second = await mergeBackup(repos, file, 200);
		expect(second).toEqual({ applied: 0, skipped: 1, restoredEntries: 0 });
		expect(await repos.outbox.count()).toBe(3);
	});

	it('nutzt bei Dateien nur mit Eintrag (ohne Lesestand) dessen Inhalt', async () => {
		const other = freshRepos();
		await readOffline(other, progress('kavita:101', 12, 1000));
		const file = await buildBackup(other, 1);
		file.progress = [];
		await mergeBackup(repos, file, 100);
		expect(await repos.progress.get('kavita:101')).toMatchObject({ pageNum: 12, dirty: true });
	});

	it('Testfall: sichern, alle lokalen Daten löschen, einspielen, Netz an – alle Stände stehen in Kavita', async () => {
		// Zustand im Flugzeug: vier Kapitel offline gelesen.
		const before = freshRepos();
		const chapters = [101, 102, 103, 104].map((id, i) => progress(`kavita:${id}`, 5 + i, 1000 + i));
		for (const c of chapters) await readOffline(before, c);
		const text = serializeBackup(await buildBackup(before, 1));

		// Gerät zurückgesetzt: alle lokalen Daten sind weg, nur die Datei ist da.
		const after = freshRepos();
		expect(await summarizeOutbox(after)).toMatchObject({ total: 0 });
		const parsed = parseBackup(text);
		if (!parsed.ok) throw new Error('ungültig');
		await mergeBackup(after, parsed.file, 5000);

		// Netz an: Der Server kennt die Kapitel nicht oder nur ältere Stände.
		const server = new Map<string, { pageNum: number; at: string }>([
			['kavita:102', { pageNum: 1, at: '1970-01-01T00:00:01' }]
		]);
		const source: ContentSource = {
			...createFakeSource({ id: 'kavita', capabilities: { progressSync: true } }),
			getProgress: async (key): Promise<SourceProgress> => ({
				chapterKey: key,
				seriesKey: 'kavita:1',
				volumeKey: 'kavita:11',
				libraryKey: 'kavita:1',
				pageNum: server.get(key)?.pageNum ?? 0,
				lastModifiedUtc: server.get(key)?.at ?? '0001-01-01T00:00:00'
			}),
			saveProgress: async (p) => {
				server.set(p.chapterKey, { pageNum: p.pageNum, at: '2030-01-01T00:00:00' });
			}
		};
		const engine = new SyncEngine({
			repos: after,
			sourceFor: () => source,
			clock: new ServerClock(),
			isOnline: () => true,
			now: () => Date.now()
		});
		const result = await engine.syncNow();
		expect(result).toMatchObject({ sent: 4, failed: 0 });
		for (const c of chapters) expect(server.get(c.chapterId)?.pageNum).toBe(c.pageNum);
		expect(await after.outbox.count()).toBe(0);
		expect((await after.progress.dirty()).length).toBe(0);
	});
});

describe('Zähler', () => {
	it('addiert Lesezeit ohne Netz und begrenzt lange Pausen', () => {
		let c = initialCounters(0);
		c = accrueOfflineReading(c, 60_000);
		c = accrueOfflineReading(c, 10 * 60_000);
		c = accrueOfflineReading(c, -5);
		c = accrueOfflineReading(c, Number.NaN);
		expect(c.offlineMs).toBe(60_000 + MAX_READING_GAP_MS);
	});

	it('zählt offline gelesene Kapitel je Kapitel einmal und setzt beide Zähler zurück', () => {
		let c = initialCounters(0);
		c = countOfflineChapter(c, 'kavita:1');
		c = countOfflineChapter(c, 'kavita:1');
		c = countOfflineChapter(c, 'kavita:2');
		expect(c.chapters).toEqual(['kavita:1', 'kavita:2']);
		c = accrueOfflineReading(c, 1000);
		expect(c.offlineMs).toBe(1000);
		expect(resetCounters(50)).toEqual({ since: 50, offlineMs: 0, chapters: [], snoozedUntil: 0 });
	});

	it('misst Lesezeit nur ohne Netz zwischen zwei Tätigkeiten', () => {
		let now = 0;
		let online = false;
		const clock = createOfflineReadingClock({ now: () => now, isOnline: () => online });
		expect(clock.touch()).toBe(0);
		now = 20_000;
		expect(clock.touch()).toBe(20_000);
		now += 30 * 60_000;
		expect(clock.touch()).toBe(MAX_READING_GAP_MS);
		online = true;
		now += 10_000;
		expect(clock.touch()).toBe(0);
		online = false;
		clock.reset();
		now += 5000;
		expect(clock.touch()).toBe(0);
	});

	it('speichert Zähler und Einstellungen in der Tabelle settings', async () => {
		expect(await loadCounters(repos, 7)).toEqual(initialCounters(7));
		await updateCounters(repos, 7, (c) =>
			countOfflineChapter(accrueOfflineReading(c, 5000), 'kavita:1')
		);
		expect(await loadCounters(repos, 99)).toMatchObject({
			since: 7,
			offlineMs: 5000,
			chapters: ['kavita:1']
		});
		expect(await loadReminderSettings(repos)).toEqual(DEFAULT_REMINDER_SETTINGS);
		const custom: ReminderSettings = {
			minutes: { enabled: false, threshold: 15 },
			chapters: { enabled: true, threshold: 2 }
		};
		await saveReminderSettings(repos, custom);
		expect(await loadReminderSettings(repos)).toEqual(custom);
		// Beschädigte Werte fallen auf Standardwerte zurück.
		await repos.settings.set('backup.counters', { since: 'x' });
		expect(await loadCounters(repos, 3)).toEqual(initialCounters(3));
		expect(parseReminderSettings({ minutes: { threshold: -4 }, chapters: 5 })).toEqual(
			DEFAULT_REMINDER_SETTINGS
		);
	});
});

describe('Schwellenlogik der Erinnerung (FR-315)', () => {
	const settings: ReminderSettings = {
		minutes: { enabled: true, threshold: 60 },
		chapters: { enabled: true, threshold: 3 }
	};
	const counters = (minutes: number, chapters: number, snoozedUntil = 0): OfflineCounters => ({
		since: 0,
		offlineMs: minutes * 60_000,
		chapters: Array.from({ length: chapters }, (_, i) => `kavita:${i}`),
		snoozedUntil
	});
	const ctx = { now: 1_000_000, pending: 2 };

	it('erinnert, sobald die Lesezeit oder die Kapitelzahl die Schwelle erreicht', () => {
		expect(evaluateReminder(counters(59, 2), settings, 'app-start', ctx).due).toBe(false);
		expect(evaluateReminder(counters(60, 0), settings, 'app-start', ctx)).toMatchObject({
			due: true,
			reason: 'minutes',
			minutes: 60
		});
		expect(evaluateReminder(counters(10, 3), settings, 'app-start', ctx)).toMatchObject({
			due: true,
			reason: 'chapters',
			chapters: 3
		});
	});

	it('lässt jede Schwelle einzeln abschalten', () => {
		const noMinutes = { ...settings, minutes: { ...settings.minutes, enabled: false } };
		expect(evaluateReminder(counters(500, 0), noMinutes, 'app-start', ctx).due).toBe(false);
		expect(evaluateReminder(counters(0, 3), noMinutes, 'app-start', ctx).due).toBe(true);
		const noChapters = { ...settings, chapters: { ...settings.chapters, enabled: false } };
		expect(evaluateReminder(counters(0, 30), noChapters, 'app-start', ctx).due).toBe(false);
		expect(evaluateReminder(counters(61, 0), noChapters, 'app-start', ctx).due).toBe(true);
		const none: ReminderSettings = {
			minutes: { enabled: false, threshold: 1 },
			chapters: { enabled: false, threshold: 1 }
		};
		expect(evaluateReminder(counters(900, 90), none, 'app-start', ctx).due).toBe(false);
	});

	it('erinnert nur an den drei erlaubten Stellen, nie mitten auf einer Seite', () => {
		expect([...REMINDER_MOMENTS]).toEqual(['chapter-end', 'leave-reader', 'app-start']);
		for (const moment of REMINDER_MOMENTS) {
			expect(evaluateReminder(counters(120, 0), settings, moment, ctx).due).toBe(true);
		}
		for (const mid of ['page-turn', 'mid-page', 'scroll', '']) {
			expect(evaluateReminder(counters(120, 9), settings, mid as never, ctx).due, mid).toBe(false);
		}
	});

	it('erinnert nicht, wenn nichts offen ist, und nicht während der Ruhezeit', () => {
		expect(
			evaluateReminder(counters(120, 9), settings, 'app-start', { ...ctx, pending: 0 }).due
		).toBe(false);
		const snoozed = snoozeReminders(counters(120, 9), ctx.now, 30 * 60_000);
		expect(evaluateReminder(snoozed, settings, 'app-start', ctx).due).toBe(false);
		expect(
			evaluateReminder(snoozed, settings, 'app-start', { ...ctx, now: ctx.now + 30 * 60_000 }).due
		).toBe(true);
	});

	it('ignoriert unsinnige Schwellen', () => {
		const bad: ReminderSettings = {
			minutes: { enabled: true, threshold: 0 },
			chapters: { enabled: true, threshold: Number.NaN }
		};
		expect(evaluateReminder(counters(999, 99), bad, 'app-start', ctx).due).toBe(false);
	});

	it('prüft mit gespeicherten Zählern und der Outbox', async () => {
		await updateCounters(repos, 0, (c) => accrueOfflineReading(c, MAX_READING_GAP_MS));
		await saveReminderSettings(repos, {
			minutes: { enabled: true, threshold: 1 },
			chapters: { enabled: false, threshold: 3 }
		});
		expect((await checkReminder(repos, 'app-start', 5)).due).toBe(false); // nichts offen
		await readOffline(repos, progress('kavita:101', 4, 10));
		expect(await checkReminder(repos, 'app-start', 5)).toMatchObject({
			due: true,
			reason: 'minutes'
		});
		await updateCounters(repos, 5, () => resetCounters(5));
		expect((await checkReminder(repos, 'app-start', 6)).due).toBe(false);
	});
});
