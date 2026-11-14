import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import { ServerClock } from '#lib/sync/clock.ts';
import { SyncEngine } from '#lib/sync/engine.ts';
import { createProgressTracker, resumeChapter, type ProgressDeps } from '#lib/sync/progress.ts';
import { createFakeSource } from './fake-source.ts';
import { createKavitaSource } from './kavita.ts';
import { createOpdsSource, type OpdsSource } from './opds.ts';
import {
	NATIVE_KAVITA_ID,
	isOpdsKey,
	resolveProgress,
	startPageFor,
	toNativeKey
} from './opds-progress.ts';
import { memoryOpdsStore, startOpdsTestEnv, type OpdsTestEnv } from './opds-test-env.ts';
import type { ContentSource } from './types.ts';

let env: OpdsTestEnv;
beforeAll(async () => {
	env = await startOpdsTestEnv();
});
afterAll(() => env.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
beforeEach(async () => {
	db = new ReaderDb(`opds-progress-${n++}`);
	repos = createRepos(db);
	await fetch(`${env.opdsBase}/__mock/reset`, { method: 'POST' });
	await fetch(`${env.kavitaBase}/__mock/reset`, { method: 'POST' });
});
afterEach(async () => {
	db.close();
	await db.delete();
});

function native(): ContentSource {
	return createKavitaSource({
		id: NATIVE_KAVITA_ID,
		baseUrl: env.kavitaBase,
		getAuthKey: () => env.apiKey
	});
}

function opdsKavita(nativeSource?: ContentSource): OpdsSource {
	return createOpdsSource({
		id: 'opds-kavita',
		name: 'Kavita',
		flavor: 'kavita',
		proxyPrefix: '/opds/kavita',
		authHeaders: () => ({ 'x-api-key': env.apiKey }),
		store: memoryOpdsStore().store,
		fetch: env.fetch,
		nativeSource: () => nativeSource
	});
}

const lookupOf = (...sources: ContentSource[]) => ({
	sourceById: (id: string) => sources.find((s) => s.id === id)
});

describe('Schlüssel', () => {
	it('überträgt OPDS-Schlüssel in die der nativen Quelle', () => {
		expect(toNativeKey('opds-kavita:101')).toBe('kavita:101');
		expect(isOpdsKey('opds-kavita:101')).toBe(true);
		expect(isOpdsKey('kavita:101')).toBe(false);
		expect(isOpdsKey('kein-schluessel')).toBe(false);
	});
});

describe('resolveProgress', () => {
	const unit = {
		key: 'opds-kavita:101',
		seriesKey: 'opds-kavita:1',
		volumeKey: 'opds-kavita:11',
		libraryKey: 'opds-kavita:1',
		pages: 30
	};

	it('Kavitas OPDS-Quelle führt den Stand unter dem nativen Schlüssel über die native Quelle', () => {
		const nat = native();
		const result = resolveProgress(opdsKavita(nat), unit, lookupOf(nat));
		expect(result.mode).toBe('native');
		expect(result.syncs).toBe(true);
		expect(result.source).toBe(nat);
		expect(result.target).toEqual({
			chapterKey: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			pages: 30
		});
	});

	it('ohne native Quelle bleibt der Stand lokal', () => {
		const result = resolveProgress(opdsKavita(), unit, lookupOf());
		expect(result.mode).toBe('local');
		expect(result.syncs).toBe(false);
		expect(result.target.chapterKey).toBe('opds-kavita:101');
	});

	it('andere OPDS-Server ohne Abgleich: lokal; nicht-OPDS-Quellen: unverändert', () => {
		const generic = createFakeSource({ id: 'opds-calibre', capabilities: { progressSync: false } });
		const asOpds = { ...generic, kind: 'opds' as const };
		expect(resolveProgress(asOpds, unit, lookupOf()).mode).toBe('local');
		const nat = native();
		const direct = resolveProgress(
			nat,
			{
				...unit,
				key: 'kavita:101',
				seriesKey: 'kavita:1',
				volumeKey: 'kavita:11',
				libraryKey: 'kavita:1'
			},
			lookupOf(nat)
		);
		expect(direct.mode).toBe('direct');
		expect(direct.target.chapterKey).toBe('kavita:101');
	});
});

describe('startPageFor', () => {
	const unit = { pages: 30, lastReadPage: 14 };

	it('Reihenfolge: Ende, vorhandener Stand, pse:lastRead, erste Seite', () => {
		expect(startPageFor({ resume: { page: 3, origin: 'server' }, unit, atEnd: true })).toBe(29);
		expect(startPageFor({ resume: { page: 3, origin: 'server' }, unit, atEnd: false })).toBe(3);
		expect(startPageFor({ resume: { page: 3, origin: 'local' }, unit, atEnd: false })).toBe(3);
		expect(startPageFor({ resume: { page: 0, origin: 'none' }, unit, atEnd: false })).toBe(14);
		expect(
			startPageFor({ resume: { page: 0, origin: 'none' }, unit: { pages: 30 }, atEnd: false })
		).toBe(0);
		expect(
			startPageFor({
				resume: { page: 0, origin: 'none' },
				unit: { pages: 10, lastReadPage: 99 },
				atEnd: false
			})
		).toBe(9);
	});
});

describe('Lesestand über OPDS (FR-906)', () => {
	async function openChapter101(source: OpdsSource) {
		await source.catalog.load('/opds/kavita/series/1');
		return source.describeUnit('opds-kavita:101');
	}

	it('offline über Kavitas OPDS-Quelle gelesen, danach online: Stand steht in Kavita und in der nativen Ansicht', async () => {
		const nat = native();
		const source = opdsKavita(nat);
		const unit = await openChapter101(source);
		const progress = resolveProgress(source, unit, lookupOf(nat));
		let online = false;
		const deps: ProgressDeps = {
			source: progress.source,
			localOnly: !progress.syncs,
			repos,
			isOnline: () => online,
			now: () => Date.now()
		};

		// Lesen ohne Netz: Seiten wären lokal; der Stand wird vorgemerkt.
		const tracker = createProgressTracker(deps, progress.target);
		tracker.setBaseline(0);
		await tracker.update(7);
		await tracker.update(12);
		await tracker.flush();
		const local = await repos.progress.get('kavita:101');
		expect(local).toMatchObject({ pageNum: 12, dirty: true });
		expect((await repos.outbox.byKind('progress')).map((e) => e.chapterId)).toEqual(['kavita:101']);
		// Noch nichts beim Server.
		expect((await nat.getProgress('kavita:101')).pageNum).toBe(0);

		// Netz wieder da: die vorhandene Sync-Engine meldet den Stand über die native Schnittstelle.
		online = true;
		const engine = new SyncEngine({
			repos,
			sourceFor: () => nat,
			clock: new ServerClock(() => Date.now()),
			isOnline: () => online,
			now: () => Date.now()
		});
		const result = await engine.syncNow();
		expect(result.sent).toBe(1);

		const server = await nat.getProgress('kavita:101');
		expect(server.pageNum).toBe(12);
		// Die native Ansicht der App öffnet dasselbe Kapitel auf derselben Seite (ein Stand je Kapitel).
		const nativeResume = await resumeChapter(
			{ source: nat, repos, isOnline: () => true, now: () => Date.now() },
			{
				chapterKey: 'kavita:101',
				seriesKey: 'kavita:1',
				volumeKey: 'kavita:11',
				libraryKey: 'kavita:1',
				pages: 30
			}
		);
		expect(nativeResume.page).toBe(12);
		// Der Seitenabruf hat den Stand beim OPDS-Server nie geschrieben.
		expect(env.opds.progressWrites).toEqual([]);
		// Es gibt keinen Stand unter dem OPDS-Schlüssel.
		expect(await repos.progress.get('opds-kavita:101')).toBeUndefined();
	});

	it('beim erneuten Öffnen über OPDS wird der Stand wiederhergestellt (Serverstand gewinnt)', async () => {
		const nat = native();
		const source = opdsKavita(nat);
		await nat.saveProgress({
			chapterKey: 'kavita:101',
			seriesKey: 'kavita:1',
			volumeKey: 'kavita:11',
			libraryKey: 'kavita:1',
			pageNum: 20,
			lastModifiedUtc: null
		});
		const unit = await openChapter101(source);
		const progress = resolveProgress(source, unit, lookupOf(nat));
		const resume = await resumeChapter(
			{
				source: progress.source,
				localOnly: false,
				repos,
				isOnline: () => true,
				now: () => Date.now()
			},
			progress.target
		);
		expect(startPageFor({ resume, unit, atEnd: false })).toBe(20);
	});

	it('Quelle ohne Abgleich: nur lokal, keine Outbox-Einträge, nichts als ungesendet markiert', async () => {
		const generic = createOpdsSource({
			id: 'opds-calibre',
			name: 'Calibre',
			flavor: 'generic',
			proxyPrefix: '/opds/calibre',
			authHeaders: () => ({}),
			store: memoryOpdsStore().store,
			fetch: env.fetch
		});
		const unit = {
			key: 'opds-calibre:e-abc',
			seriesKey: 'opds-calibre:f-x',
			volumeKey: 'opds-calibre:f-x',
			libraryKey: 'opds-calibre:root',
			pages: 12
		};
		const progress = resolveProgress(generic, unit, lookupOf());
		expect(progress.mode).toBe('local');
		for (const online of [true, false]) {
			const tracker = createProgressTracker(
				{
					source: progress.source,
					localOnly: !progress.syncs,
					repos,
					isOnline: () => online,
					now: () => Date.now()
				},
				progress.target
			);
			tracker.setBaseline(0);
			await tracker.update(4);
			await tracker.flush();
			await tracker.dispose();
		}
		expect(await repos.outbox.count()).toBe(0);
		expect(await repos.progress.dirty()).toEqual([]);
		// Der Stand wird lokal wiederhergestellt.
		expect(await repos.progress.get('opds-calibre:e-abc')).toMatchObject({
			pageNum: 4,
			dirty: false
		});
		const resume = await resumeChapter(
			{
				source: progress.source,
				localOnly: true,
				repos,
				isOnline: () => true,
				now: () => Date.now()
			},
			progress.target
		);
		expect(resume).toMatchObject({ page: 4, origin: 'local', needsSync: false });
	});
});
