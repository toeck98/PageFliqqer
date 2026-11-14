import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SETTINGS, writeSetting } from '#lib/app/settings.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord, DownloadRecord, VolumeRecord } from '#lib/storage/schema.ts';
import {
	beforeDownload,
	createMaintenanceRunner,
	enforceBudget,
	loadRuleItems,
	pendingChapterKeys,
	runRules,
	type MaintenanceDeps
} from './maintenance.ts';

const MB = 1_000_000;
let n = 0;
let db: ReaderDb;
let repos: Repos;
let enqueued: { keys: ContentKey[]; origin: string }[];
let removed: ContentKey[];

beforeEach(async () => {
	db = new ReaderDb(`maint-${n++}`);
	repos = createRepos(db);
	enqueued = [];
	removed = [];
	await repos.volumes.replaceForSeries(
		'kavita:1',
		[
			{ id: 'kavita:11', seriesId: 'kavita:1', number: 1, name: 'B1', fetchedAt: 1 } as VolumeRecord
		],
		[1, 2, 3, 4, 5].map((i): ChapterRecord => ({
			id: `kavita:${i}`,
			volumeId: 'kavita:11',
			seriesId: 'kavita:1',
			libraryId: 'kavita:1',
			number: String(i),
			title: `K${i}`,
			pages: 10,
			pagesRead: 0,
			sortOrder: i,
			format: 'image',
			fetchedAt: 1
		}))
	);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

function deps(over: Partial<MaintenanceDeps> = {}): MaintenanceDeps {
	return {
		repos,
		engine: {
			enqueueMany: async (keys, options) => {
				enqueued.push({ keys: [...keys], origin: options.origin });
				return { queued: [...keys], failed: [] };
			},
			remove: async (key) => {
				removed.push(key);
				await repos.downloads.remove(key);
			}
		},
		isOnline: () => true,
		freeBytes: async () => null,
		...over
	};
}

const download = (n: number, over: Partial<DownloadRecord> = {}): DownloadRecord => ({
	chapterId: `kavita:${n}`,
	seriesId: 'kavita:1',
	volumeId: 'kavita:11',
	libraryId: 'kavita:1',
	kind: 'image',
	state: 'complete',
	unitsTotal: 10,
	unitsDone: 10,
	bytes: 100 * MB,
	createdAt: n,
	completedAt: n,
	lastReadAt: null,
	pinned: false,
	origin: 'rule',
	error: null,
	...over
});

async function markRead(n: number, dirty = false) {
	await repos.chapters.putMany([
		{ ...(await repos.chapters.get(`kavita:${n}`))!, pagesRead: dirty ? 0 : 10 }
	]);
	if (dirty) {
		await repos.progress.put({
			chapterId: `kavita:${n}`,
			seriesId: 'kavita:1',
			volumeId: 'kavita:11',
			libraryId: 'kavita:1',
			pageNum: 10,
			bookScrollId: null,
			updatedAtLocal: 1,
			serverLastModifiedUtc: null,
			dirty: true
		});
	}
}

describe('Regeln auswerten (FR-602)', () => {
	it('liest die Elemente einer Serie in Lesereihenfolge', async () => {
		const items = await loadRuleItems(repos, { seriesId: 'kavita:1' });
		expect(items.map((i) => i.chapterKey)).toEqual([1, 2, 3, 4, 5].map((i) => `kavita:${i}`));
	});

	it('reiht die nächsten ungelesenen Kapitel mit Herkunft "rule" ein', async () => {
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 2,
			deleteAfterRead: false,
			enabled: true
		});
		const result = await runRules(deps());
		expect(enqueued).toEqual([{ keys: ['kavita:1', 'kavita:2'], origin: 'rule' }]);
		expect(result.enqueued).toEqual(['kavita:1', 'kavita:2']);
	});

	it('nach dem Auslesen eines Kapitels folgt das nächste fehlende', async () => {
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 2,
			deleteAfterRead: false,
			enabled: true
		});
		await repos.downloads.put(download(1));
		await repos.downloads.put(download(2));
		expect((await runRules(deps())).enqueued).toEqual([]);
		await markRead(1);
		expect((await runRules(deps())).enqueued).toEqual(['kavita:3']);
	});

	it('tut offline und ohne Regeln nichts', async () => {
		expect((await runRules(deps({ isOnline: () => false }))).skipped).toBe('offline');
		expect((await runRules(deps())).skipped).toBe('no-rules');
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 2,
			deleteAfterRead: false,
			enabled: false
		});
		expect((await runRules(deps())).skipped).toBe('no-rules');
		expect(enqueued).toEqual([]);
	});

	it('wertet auch Leselisten aus', async () => {
		await repos.readingLists.replaceItems('kavita:7', [
			{
				readingListId: 'kavita:7',
				order: 0,
				itemId: '1',
				chapterId: 'kavita:4',
				volumeId: 'kavita:11',
				seriesId: 'kavita:1',
				libraryId: 'kavita:1',
				seriesName: 'S',
				title: 'K4',
				pagesTotal: 10
			},
			{
				readingListId: 'kavita:7',
				order: 1,
				itemId: '2',
				chapterId: 'kavita:2',
				volumeId: 'kavita:11',
				seriesId: 'kavita:1',
				libraryId: 'kavita:1',
				seriesName: 'S',
				title: 'K2',
				pagesTotal: 10
			}
		]);
		await repos.downloadRules.add({
			readingListId: 'kavita:7',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		const result = await runRules(deps());
		expect(result.enqueued).toEqual(['kavita:4']);
	});

	it('hält die Regeln beim Einreihen nicht an, wenn das Budget reicht', async () => {
		await writeSetting(repos, SETTINGS.storageBudgetGb, 10);
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		expect((await runRules(deps())).enqueued).toEqual(['kavita:1']);
	});

	it('reiht nichts ein, wenn das Budget nicht reicht, und meldet es', async () => {
		await writeSetting(repos, SETTINGS.storageBudgetGb, 0.1);
		await repos.downloads.put(download(5, { pinned: true, bytes: 100 * MB }));
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		const result = await runRules(deps());
		expect(result.blocked).toBe('budget');
		expect(enqueued).toEqual([]);
	});

	it('reiht nichts ein, wenn der freie Speicher nicht reicht', async () => {
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		const result = await runRules(deps({ freeBytes: async () => 10 * MB }));
		expect(result.blocked).toBe('space');
		expect(enqueued).toEqual([]);
	});
});

describe('Gelesenes automatisch löschen (FR-603)', () => {
	const rule = { seriesId: 'kavita:1', keepNextUnread: 0, deleteAfterRead: true, enabled: true };

	it('löscht gelesene, abgeglichene Kapitel', async () => {
		await repos.downloadRules.add(rule);
		await repos.downloads.put(download(1));
		await repos.downloads.put(download(2));
		await markRead(1);
		const result = await runRules(deps());
		expect(result.removed).toEqual(['kavita:1']);
		expect(removed).toEqual(['kavita:1']);
		expect(await repos.downloads.get('kavita:2')).toBeDefined();
	});

	it('ein Kapitel mit offenem Outbox-Eintrag wird nie automatisch gelöscht', async () => {
		await repos.downloadRules.add(rule);
		await repos.downloads.put(download(1));
		await markRead(1);
		await repos.outbox.add({ kind: 'mark-read', chapterId: 'kavita:1', payload: {} });
		expect((await runRules(deps())).removed).toEqual([]);
	});

	it('ein Kapitel mit offenem Lesestand wird nie automatisch gelöscht', async () => {
		await repos.downloadRules.add(rule);
		await repos.downloads.put(download(1));
		await markRead(1, true);
		expect((await runRules(deps())).removed).toEqual([]);
	});

	it('Angepinntes bleibt, das geöffnete Kapitel auch', async () => {
		await repos.downloadRules.add(rule);
		await repos.downloads.put(download(1, { pinned: true }));
		await repos.downloads.put(download(2));
		await markRead(1);
		await markRead(2);
		const result = await runRules(deps({ protectedKeys: () => new Set(['kavita:2']) }));
		expect(result.removed).toEqual([]);
	});

	it('pendingChapterKeys sammelt Outbox-Einträge aller Arten und offene Stände', async () => {
		await repos.outbox.add({ kind: 'bookmark', chapterId: 'kavita:3', payload: {} });
		await repos.outbox.add({
			kind: 'mark-read',
			chapterId: 'kavita:4',
			payload: {
				scope: 'volume',
				key: 'kavita:11',
				seriesKey: 'kavita:1',
				read: true,
				chapterKeys: ['kavita:4', 'kavita:5']
			}
		});
		await markRead(1, true);
		expect([...(await pendingChapterKeys(repos))].sort()).toEqual([
			'kavita:1',
			'kavita:3',
			'kavita:4',
			'kavita:5'
		]);
	});
});

describe('Speicherbudget einhalten (FR-616)', () => {
	it('ohne Budget geschieht nichts', async () => {
		await repos.downloads.put(download(1, { bytes: 5000 * MB }));
		const result = await enforceBudget(deps());
		expect(result.budget).toBeNull();
		expect(removed).toEqual([]);
	});

	it('räumt gelesene automatisch geladene Kapitel zuerst, die am längsten ungeöffneten voran', async () => {
		await writeSetting(repos, SETTINGS.storageBudgetGb, 0.25);
		await repos.downloads.put(download(1, { origin: 'manual', lastReadAt: 1 }));
		await repos.downloads.put(download(2, { origin: 'ahead', lastReadAt: 50 }));
		await repos.downloads.put(download(3, { origin: 'ahead', lastReadAt: 20 }));
		for (const k of [1, 2, 3]) await markRead(k);
		const result = await enforceBudget(deps());
		// 300 MB belegt, 250 MB erlaubt: ein Kapitel muss gehen, das älteste automatisch geladene.
		expect(result.removed).toEqual(['kavita:3']);
		expect(result.fits).toBe(true);
	});

	it('Angepinntes und ausstehende Lesestände werden nie entfernt; die Warteschlange meldet es', async () => {
		await writeSetting(repos, SETTINGS.storageBudgetGb, 0.1);
		await repos.downloads.put(download(1, { pinned: true }));
		await repos.downloads.put(download(2));
		await repos.downloads.put(download(3));
		for (const k of [1, 2, 3]) await markRead(k);
		await repos.outbox.add({ kind: 'progress', chapterId: 'kavita:2', payload: {} });
		const result = await enforceBudget(deps());
		expect(result.fits).toBe(false);
		expect(removed).toEqual([]);
	});

	it('beforeDownload schafft Platz oder meldet "over-budget"', async () => {
		await writeSetting(repos, SETTINGS.storageBudgetGb, 0.25);
		await repos.downloads.put(download(1, { lastReadAt: 1 }));
		await repos.downloads.put(download(2, { lastReadAt: 2 }));
		await markRead(1);
		await markRead(2);
		// 200 MB belegt, ein neues Kapitel braucht 100 MB: das älteste (1) muss gehen.
		expect(await beforeDownload(deps(), { chapterId: 'kavita:9', unitsTotal: 10 }, 100 * MB)).toBe(
			'ok'
		);
		expect(removed).toEqual(['kavita:1']);
		// 300 MB Bedarf passen auch nach dem Aufräumen nicht ins Budget.
		expect(await beforeDownload(deps(), { chapterId: 'kavita:9', unitsTotal: 10 }, 300 * MB)).toBe(
			'over-budget'
		);
	});
});

describe('Läufer', () => {
	it('führt Regeln und Budget aus und fasst gleichzeitige Aufrufe zusammen', async () => {
		await repos.downloadRules.add({
			seriesId: 'kavita:1',
			keepNextUnread: 1,
			deleteAfterRead: false,
			enabled: true
		});
		let runs = 0;
		const runner = createMaintenanceRunner(deps(), { onResult: () => runs++ });
		await Promise.all([runner.run('sync'), runner.run('reader'), runner.run('manual')]);
		// Der erste Lauf und genau ein Folgelauf.
		expect(runs).toBe(2);
		expect(enqueued.length).toBeGreaterThanOrEqual(1);
	});

	it('Fehler werden protokolliert und stoppen nichts', async () => {
		const logged: string[] = [];
		const runner = createMaintenanceRunner(
			deps({
				repos: {
					...repos,
					downloadRules: {
						...repos.downloadRules,
						list: () => Promise.reject(new Error('kaputt'))
					}
				} as unknown as Repos,
				log: (_level, message) => logged.push(message)
			})
		);
		await expect(runner.run('start')).resolves.toBeUndefined();
		expect(logged).toContain('maintenance-failed');
	});
});
