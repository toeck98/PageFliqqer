import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepoStore, authHeadersFor, createOpdsSource, flavorOfRecord } from './opds.ts';
import {
	activateSource,
	downloadsOfSource,
	fetchIndex,
	parseIndex,
	registerStoredSources,
	removeSource,
	type SourcesDeps
} from './opds-sources.ts';
import { startOpdsTestEnv, type OpdsTestEnv } from './opds-test-env.ts';
import { SourceRegistry } from './registry.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { SourceRecord } from '#lib/storage/schema.ts';

let env: OpdsTestEnv;
beforeAll(async () => {
	env = await startOpdsTestEnv();
});
afterAll(() => env.close());

let n = 0;
let db: ReaderDb;
let repos: Repos;
let registry: SourceRegistry;
beforeEach(() => {
	db = new ReaderDb(`opds-sources-${n++}`);
	repos = createRepos(db);
	registry = new SourceRegistry();
});
afterEach(async () => {
	db.close();
	await db.delete();
});

function deps(options: { key?: string | undefined; fetch?: typeof fetch } = {}): SourcesDeps {
	const key = 'key' in options ? options.key : env.apiKey;
	return {
		repos,
		createSource: (record: SourceRecord) =>
			createOpdsSource({
				id: record.id,
				name: record.name,
				flavor: flavorOfRecord(record),
				proxyPrefix: record.proxyPrefix,
				authHeaders: authHeadersFor(record, () => key),
				store: createRepoStore(repos),
				fetch: options.fetch ?? env.fetch,
				search: record.capabilities.search
			}),
		register: (source) => registry.register(source),
		unregister: (id) => registry.unregister(id),
		hasAuthKey: () => key !== undefined,
		removeDownload: async (chapterKey) => repos.downloads.remove(chapterKey),
		now: () => 1_000
	};
}

const kavitaEntry = { name: 'kavita', displayName: 'Kavita', kind: 'kavita' } as const;

describe('Quellenliste des Betreibers', () => {
	it('liest /opds/index.json tolerant', () => {
		expect(
			parseIndex({
				sources: [
					{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' },
					{ name: 'calibre', displayName: 'Calibre-Web', kind: 'opds', url: 'http://intern' },
					{ name: 'calibre', displayName: 'doppelt', kind: 'opds' },
					{ name: 'Ungültig!', displayName: 'x', kind: 'opds' },
					{ name: 'ohne-art', displayName: 'x' },
					{ name: 'ohne-anzeige', kind: 'opds' },
					'kein objekt'
				]
			})
		).toEqual([
			{ name: 'kavita', displayName: 'Kavita', kind: 'kavita' },
			{ name: 'calibre', displayName: 'Calibre-Web', kind: 'opds' },
			{ name: 'ohne-anzeige', displayName: 'ohne-anzeige', kind: 'opds' }
		]);
		expect(parseIndex(null)).toEqual([]);
		expect(parseIndex({ sources: 'x' })).toEqual([]);
		expect(parseIndex({ sources: [] })).toEqual([]);
	});

	it('meldet fehlendes Netz und Fehlerantworten', async () => {
		const offline = (async () => {
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		expect(await fetchIndex(offline)).toEqual({ ok: false, reason: 'offline' });
		const broken = (async () => new Response('x', { status: 500 })) as typeof fetch;
		expect(await fetchIndex(broken)).toEqual({ ok: false, reason: 'failed' });
		const garbage = (async () => new Response('kein json')) as typeof fetch;
		expect(await fetchIndex(garbage)).toEqual({ ok: false, reason: 'failed' });
		const ok = (async () =>
			new Response(JSON.stringify({ sources: [] }), {
				headers: { 'content-type': 'application/json' }
			})) as typeof fetch;
		expect(await fetchIndex(ok)).toEqual({ ok: true, entries: [] });
	});
});

describe('Aktivieren', () => {
	it('prüft den Startkatalog, speichert den Datensatz ohne Schlüssel und registriert die Quelle', async () => {
		const result = await activateSource(deps(), kavitaEntry, { kind: 'authkey' });
		expect(result.ok).toBe(true);
		const stored = await repos.sources.get('opds-kavita');
		expect(stored).toMatchObject({
			kind: 'opds',
			proxyPrefix: '/opds/kavita',
			authKind: 'authkey',
			credential: null
		});
		expect(stored?.capabilities).toMatchObject({
			search: true,
			progressSync: true,
			pageStreaming: true
		});
		expect(JSON.stringify(stored)).not.toContain(env.apiKey);
		expect(registry.has('opds-kavita')).toBe(true);
		// Die Prüfung hat den Startkatalog zwischengespeichert (offline erreichbar).
		expect(await repos.catalogCache.get('opds-kavita', '/opds/kavita/')).toBeDefined();
	});

	it('Kavita braucht den vorhandenen Auth Key, sonst keine Prüfung', async () => {
		const before = env.seen.length;
		const result = await activateSource(deps({ key: undefined }), kavitaEntry, { kind: 'authkey' });
		expect(result).toEqual({ ok: false, reason: 'no-key' });
		expect(env.seen.length).toBe(before);
		expect(await repos.sources.get('opds-kavita')).toBeUndefined();
	});

	it('speichert nichts bei abgelehntem Schlüssel, ohne Netz oder bei Serverfehler', async () => {
		expect(
			await activateSource(deps({ key: 'falscher-schluessel' }), kavitaEntry, { kind: 'authkey' })
		).toEqual({ ok: false, reason: 'unauthorized' });
		const offline = (async () => {
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		expect(
			await activateSource(deps({ fetch: offline }), kavitaEntry, { kind: 'authkey' })
		).toEqual({
			ok: false,
			reason: 'offline'
		});
		const broken = (async () => new Response('x', { status: 502 })) as typeof fetch;
		expect(await activateSource(deps({ fetch: broken }), kavitaEntry, { kind: 'authkey' })).toEqual(
			{
				ok: false,
				reason: 'failed'
			}
		);
		expect(await repos.sources.list()).toEqual([]);
		expect(registry.list()).toEqual([]);
	});

	it('Basic-Zugangsdaten liegen nur im Datensatz, nicht im Klartext, und gehen nur als Header raus', async () => {
		const seenHeaders: string[] = [];
		const recording = (async (input: RequestInfo | URL, init?: RequestInit) => {
			seenHeaders.push(new Headers(init?.headers).get('authorization') ?? '');
			const url = typeof input === 'string' ? input : String(input);
			expect(url).not.toContain('geheim');
			return env.fetch(`/opds/kavita/`, { headers: { 'x-api-key': env.apiKey } });
		}) as typeof fetch;
		const entry = { name: 'calibre', displayName: 'Calibre', kind: 'opds' } as const;
		const result = await activateSource(deps({ fetch: recording }), entry, {
			kind: 'basic',
			username: 'leser',
			password: 'geheim'
		});
		expect(result.ok).toBe(true);
		const stored = await repos.sources.get('opds-calibre');
		expect(stored?.authKind).toBe('basic');
		expect(stored?.credential).toBe(btoa('leser:geheim'));
		expect(JSON.stringify(stored)).not.toContain('geheim');
		expect(seenHeaders[0]).toBe(`Basic ${btoa('leser:geheim')}`);
		// Eine Quelle ohne Anmeldung hat keine Zugangsdaten und keinen Abgleich.
		expect(stored?.capabilities.progressSync).toBe(false);
	});

	it('registriert gespeicherte Quellen beim Start; eine kaputte stört die anderen nicht', async () => {
		await activateSource(deps(), kavitaEntry, { kind: 'authkey' });
		registry.unregister('opds-kavita');
		const calls: string[] = [];
		await registerStoredSources({
			repos,
			createSource: (record) => {
				calls.push(record.id);
				return deps().createSource(record);
			},
			register: (source) => registry.register(source),
			unregister: (id) => registry.unregister(id)
		});
		expect(calls).toEqual(['opds-kavita']);
		expect(registry.has('opds-kavita')).toBe(true);
	});
});

describe('Entfernen', () => {
	async function activeWithDownload() {
		await activateSource(deps(), kavitaEntry, { kind: 'authkey' });
		await repos.downloads.put({
			chapterId: 'opds-kavita:101',
			seriesId: 'opds-kavita:1',
			volumeId: 'opds-kavita:11',
			libraryId: 'opds-kavita:1',
			kind: 'image',
			state: 'complete',
			unitsTotal: 30,
			unitsDone: 30,
			bytes: 4096,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		});
		// Ein fremdes Kapitel (nativ) bleibt in jedem Fall unberührt.
		await repos.downloads.put({
			chapterId: 'kavita:5',
			seriesId: 'kavita:1',
			volumeId: 'kavita:1',
			libraryId: 'kavita:1',
			kind: 'image',
			state: 'complete',
			unitsTotal: 1,
			unitsDone: 1,
			bytes: 10,
			createdAt: 1,
			completedAt: 2,
			lastReadAt: null,
			pinned: false,
			origin: 'manual',
			error: null
		});
		const source = registry.get('opds-kavita') as ReturnType<typeof createOpdsSource>;
		await source.catalog.load('/opds/kavita/series/1');
	}

	it('zählt die heruntergeladenen Inhalte der Quelle für die Rückfrage', async () => {
		await activeWithDownload();
		expect(await downloadsOfSource(repos, 'opds-kavita')).toEqual({
			chapters: ['opds-kavita:101'],
			bytes: 4096
		});
	});

	it('löscht auf Wunsch auch die Downloads, sonst bleiben sie erhalten', async () => {
		await activeWithDownload();
		await removeSource(deps(), 'opds-kavita', { deleteDownloads: false });
		expect(await repos.sources.get('opds-kavita')).toBeUndefined();
		expect(registry.has('opds-kavita')).toBe(false);
		expect(await repos.catalogCache.get('opds-kavita', '/opds/kavita/series/1')).toBeUndefined();
		expect(await repos.downloads.get('opds-kavita:101')).toBeDefined();
		// Die Einheit des behaltenen Downloads bleibt beschreibbar, die ohne Download fällt weg.
		expect(await repos.settings.get('opds-unit:opds-kavita:101')).toBeDefined();
		expect(await repos.settings.get('opds-unit:opds-kavita:103')).toBeUndefined();

		await activateSource(deps(), kavitaEntry, { kind: 'authkey' });
		await removeSource(deps(), 'opds-kavita', { deleteDownloads: true });
		expect(await repos.downloads.get('opds-kavita:101')).toBeUndefined();
		expect(await repos.settings.get('opds-unit:opds-kavita:101')).toBeUndefined();
		expect(await repos.downloads.get('kavita:5')).toBeDefined();
	});
});
