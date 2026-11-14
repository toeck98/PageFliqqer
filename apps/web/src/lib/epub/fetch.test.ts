import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '#lib/sources/errors.ts';
import { createDirectStorageClient, type StorageClient } from '#lib/storage/client.ts';
import { ReaderDb } from '#lib/storage/db.ts';
import { createOpfsBackend } from '#lib/storage/opfs-backend.ts';
import { epubPagePath, epubResourcePath } from '#lib/storage/opfs-paths.ts';
import { createOpfsSimulation } from '#lib/storage/opfs-simulation.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import {
	createEpubLocalStore,
	loadEpubPage,
	type EpubFetchDeps,
	type EpubLocalStore
} from './fetch.ts';
import { localRef, localizeBookHtml, resourceHash } from './resources.ts';
import { scrubHtml } from './sanitize.ts';
import {
	BOOK_PAGE_FILES,
	BOOK_PAGE_HTML,
	CHAPTER,
	EMBEDDED_KEY,
	HOST,
	resourceUrl
} from './test-fixtures.ts';

const KEY = `kavita:${CHAPTER}`;

/** Blob-URL-Attrappe, die mitzählt, was lebt. */
function urlApi() {
	const live = new Set<string>();
	let n = 0;
	return {
		live,
		createObjectURL: (blob: Blob) => {
			const url = `blob:test/${n++}-${blob.type.replace('/', '_')}`;
			live.add(url);
			return url;
		},
		revokeObjectURL: (url: string) => void live.delete(url)
	};
}

function setup(
	options: { local?: Partial<EpubLocalStore>; missing?: string[]; page?: string } = {}
) {
	const events: string[] = [];
	const urls = urlApi();
	const networkPages: number[] = [];
	const networkResources: string[] = [];
	const deps: EpubFetchDeps = {
		source: {
			fetchBookPage: async (_key, page) => {
				networkPages.push(page);
				return options.page ?? BOOK_PAGE_HTML;
			},
			fetchBookResource: async (_key, file, o) => {
				events.push(`resource:${file}`);
				networkResources.push(file);
				o?.signal?.throwIfAborted();
				if (options.missing?.includes(file)) throw new NotFoundError(`fehlt: ${file}`);
				return new Blob([file], { type: file.endsWith('.svg') ? 'image/svg+xml' : '' });
			}
		},
		local: {
			readPage: async () => null,
			readResource: async () => null,
			...options.local
		},
		sanitize: (html) => (events.push('sanitize'), scrubHtml(html)),
		urls
	};
	return { deps, urls, events, networkPages, networkResources };
}

describe('loadEpubPage: aus dem Netz', () => {
	it('bereinigt, lädt die Ressourcen und setzt Blob-URLs ein, auch in <style> und style', async () => {
		const { deps, urls, networkPages, networkResources } = setup();
		const page = await loadEpubPage(deps, KEY, 3);
		expect(networkPages).toEqual([3]);
		// Jede Ressource einmal, auch das mehrfach benutzte Bild.
		expect([...networkResources].sort()).toEqual([...BOOK_PAGE_FILES].sort());
		expect(page.missing).toEqual([]);
		expect(urls.live.size).toBe(3);

		expect(page.html).toMatch(/src: url\(blob:test\/\d+-[^)]*\) format\("woff2"\)/);
		expect(page.html).toMatch(/<img src="blob:test\/\d+-image_svg\+xml"/);
		expect(page.html).toMatch(/background-image: url\(blob:test\/\d+-[^)]*\)/);
		expect(page.html).not.toContain('epub-res:');
		// Host und Schlüssel sind nirgends mehr, auch nicht im Blob-Aufruf.
		expect(page.html).not.toContain(HOST);
		expect(page.html).not.toContain(EMBEDDED_KEY);
		// Der Hinweis auf eine Schrift ohne Typ bekommt einen Typ nach Endung.
		const types = [...urls.live].map((u) => u.split('-').slice(1).join('-'));
		expect(types).toContain('font_woff2');
		expect(types).toContain('image_png');
	});

	it('bereinigt, bevor irgendeine Ressource geladen oder eine URL eingesetzt wird', async () => {
		const { deps, events } = setup();
		await loadEpubPage(deps, KEY, 0);
		expect(events[0]).toBe('sanitize');
		expect(events.filter((e) => e === 'sanitize')).toHaveLength(1);
	});

	it('lädt keine Ressource, die die Bereinigung entfernt hat', async () => {
		const page = [
			`<img src="${resourceUrl('bleibt.png')}">`,
			`<video src="${resourceUrl('weg.mp4')}"></video>`,
			`<script>x("${resourceUrl('skript.png')}")</script>`,
			`<iframe src="${resourceUrl('rahmen.png')}"></iframe>`
		].join('');
		const { deps, networkResources } = setup({ page });
		const loaded = await loadEpubPage(deps, KEY, 0);
		expect(networkResources).toEqual(['bleibt.png']);
		expect(loaded.html).not.toContain('weg.mp4');
	});

	it('widerruft beim Seitenwechsel alle Blob-URLs, mehrfaches release ist harmlos', async () => {
		const { deps, urls } = setup();
		const page = await loadEpubPage(deps, KEY, 0);
		expect(urls.live.size).toBeGreaterThan(0);
		page.release();
		expect(urls.live.size).toBe(0);
		page.release();
		expect(urls.live.size).toBe(0);
	});

	it('überspringt eine Ressource, die weder lokal noch beim Server liegt, und meldet sie', async () => {
		const { deps, urls } = setup({ missing: ['Images/cover.svg'] });
		const page = await loadEpubPage(deps, KEY, 0);
		expect(page.missing).toEqual(['Images/cover.svg']);
		expect(page.html).toContain('src="about:blank"');
		expect(urls.live.size).toBe(2);
	});

	it('bricht ab und widerruft alles, wenn das Signal während des Ladens auslöst', async () => {
		const { deps, urls } = setup();
		const controller = new AbortController();
		const slow: EpubFetchDeps = {
			...deps,
			source: {
				...deps.source,
				fetchBookResource: async (key, file, o) => {
					if (file === 'Images/muster.png') controller.abort();
					return deps.source.fetchBookResource(key, file, o);
				}
			},
			concurrency: 1
		};
		await expect(loadEpubPage(slow, KEY, 0, { signal: controller.signal })).rejects.toThrow();
		expect(urls.live.size).toBe(0);
	});

	it('bricht vor dem Abruf ab, wenn das Signal schon ausgelöst ist', async () => {
		const { deps, networkPages } = setup();
		const controller = new AbortController();
		controller.abort();
		await expect(loadEpubPage(deps, KEY, 0, { signal: controller.signal })).rejects.toThrow();
		expect(networkPages).toEqual([]);
	});

	it('reicht Fehler der Seite selbst weiter', async () => {
		const { deps } = setup();
		deps.source.fetchBookPage = async () => {
			throw new NotFoundError('Seite fehlt');
		};
		await expect(loadEpubPage(deps, KEY, 99)).rejects.toBeInstanceOf(NotFoundError);
	});
});

describe('loadEpubPage: lokal zuerst (FR-506)', () => {
	const stored = localizeBookHtml(BOOK_PAGE_HTML, CHAPTER).html;

	it('nutzt gespeicherte Seite und Ressourcen ohne jeden Netzzugriff', async () => {
		const local: Partial<EpubLocalStore> = {
			readPage: async () => stored,
			readResource: async (_key, file) => new Blob([file], { type: 'image/png' })
		};
		const { deps, networkPages, networkResources, urls } = setup({ local });
		const page = await loadEpubPage(deps, KEY, 0);
		expect(networkPages).toEqual([]);
		expect(networkResources).toEqual([]);
		expect(urls.live.size).toBe(3);
		expect(page.html).not.toContain('epub-res:');
	});

	it('holt nur fehlende Ressourcen aus dem Netz', async () => {
		const local: Partial<EpubLocalStore> = {
			readPage: async () => stored,
			readResource: async (_key, file) => (file === 'fonts/buch.woff2' ? new Blob(['f']) : null)
		};
		const { deps, networkResources } = setup({ local });
		await loadEpubPage(deps, KEY, 0);
		expect([...networkResources].sort()).toEqual(['Images/cover.svg', 'Images/muster.png']);
	});

	it('holt die Seite aus dem Netz, wenn sie nicht lokal liegt, die Ressourcen aber schon', async () => {
		const local: Partial<EpubLocalStore> = {
			readResource: async (_key, file) => new Blob([file], { type: 'image/png' })
		};
		const { deps, networkPages, networkResources } = setup({ local });
		await loadEpubPage(deps, KEY, 4);
		expect(networkPages).toEqual([4]);
		expect(networkResources).toEqual([]);
	});

	it('bereinigt auch Gespeichertes und entfernt dabei noch vorhandene Schlüssel (Altbestand)', async () => {
		const old = `${BOOK_PAGE_HTML}<img src="https://evil.example/t.png" onerror="alert(1)">`;
		const { deps, networkPages } = setup({ local: { readPage: async () => old } });
		const page = await loadEpubPage(deps, KEY, 0);
		expect(networkPages).toEqual([]);
		expect(page.html).not.toContain(EMBEDDED_KEY);
		expect(page.html).not.toContain(HOST);
		expect(page.html).not.toContain('evil.example');
		expect(page.html).not.toContain('onerror');
	});
});

describe('createEpubLocalStore (OPFS + epubResources)', () => {
	let counter = 0;
	let db: ReaderDb;
	let repos: Repos;
	let storage: StorageClient;
	beforeEach(() => {
		db = new ReaderDb(`epub-fetch-${counter++}`);
		repos = createRepos(db);
		storage = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
	});
	afterEach(async () => {
		db.close();
		await db.delete();
	});

	it('liest Seiten und Ressourcen, die der Handler laut opfs_layout abgelegt hat', async () => {
		const local = createEpubLocalStore(storage, repos);
		expect(await local.readPage(KEY, 0)).toBeNull();
		expect(await local.readResource(KEY, 'a.png')).toBeNull();

		await storage.write(epubPagePath(KEY, 0), new Blob(['<p>lokal</p>'], { type: 'text/html' }));
		expect(await local.readPage(KEY, 0)).toBe('<p>lokal</p>');

		const path = epubResourcePath(KEY, await resourceHash('a.png'));
		const bytes = await storage.write(path, new Blob(['PNG'], { type: 'image/png' }));
		// Ohne Eintrag in epubResources gilt die Ressource als nicht vorhanden.
		expect(await local.readResource(KEY, 'a.png')).toBeNull();
		await repos.epubResources.put({
			chapterId: KEY,
			file: 'a.png',
			path,
			bytes,
			mime: 'image/png'
		});
		const blob = await local.readResource(KEY, 'a.png');
		expect(blob?.type).toBe('image/png');
		expect(await blob?.text()).toBe('PNG');
		// Eintrag ohne Datei: wie nicht vorhanden (Netz springt ein).
		await storage.remove(path);
		expect(await local.readResource(KEY, 'a.png')).toBeNull();
	});

	it('liefert den lokalen Verweis in gespeicherten Seiten durch loadEpubPage', async () => {
		const local = createEpubLocalStore(storage, repos);
		const html = `<img src="${localRef('b.png')}">`;
		await storage.write(epubPagePath(KEY, 2), new Blob([html], { type: 'text/html' }));
		const path = epubResourcePath(KEY, await resourceHash('b.png'));
		const bytes = await storage.write(path, new Blob(['B'], { type: 'image/png' }));
		await repos.epubResources.put({
			chapterId: KEY,
			file: 'b.png',
			path,
			bytes,
			mime: 'image/png'
		});

		const { deps, networkPages, networkResources } = setup();
		const page = await loadEpubPage({ ...deps, local }, KEY, 2);
		expect(networkPages).toEqual([]);
		expect(networkResources).toEqual([]);
		expect(page.html).toMatch(/<img src="blob:test\/\d+-image_png">/);
	});
});
