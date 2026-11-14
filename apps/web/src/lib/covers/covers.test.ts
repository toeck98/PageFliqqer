import { describe, expect, it, vi } from 'vitest';
import { NotFoundError, OfflineError } from '#lib/sources/errors.ts';
import type { CoverRef } from '#lib/sources/types.ts';
import { CoverLoader } from './loader.ts';
import { MemoryCoverStore, coverFileName } from './store.ts';

const series = (id: number): CoverRef => ({ art: 'series', key: `kavita:${id}` });
const blob = (text: string) => new Blob([text], { type: 'image/png' });

describe('coverFileName', () => {
	it('ersetzt den Doppelpunkt und enthält nie einen Pfadtrenner', () => {
		expect(coverFileName(series(12))).toBe('series-kavita_12.bin');
		expect(coverFileName({ art: 'readinglist', key: 'opds:a/b' })).toBe(
			'readinglist-opds_a%2Fb.bin'
		);
		expect(coverFileName(series(1))).not.toMatch(/[/:]/);
	});
});

describe('CoverLoader (T-107: höchstens einmal laden)', () => {
	it('lädt ein Cover einmal und bedient es danach aus dem Speicher', async () => {
		const store = new MemoryCoverStore();
		const fetchCover = vi.fn(async () => blob('a'));
		const loader = new CoverLoader({ store, fetchCover });
		expect(await (await loader.load(series(1)))?.text()).toBe('a');
		expect(await (await loader.load(series(1)))?.text()).toBe('a');
		expect(fetchCover).toHaveBeenCalledTimes(1);
		expect(store.files.size).toBe(1);
	});

	it('bedient ein Cover nach dem Neustart (neuer Lader, gleicher Speicher) ohne Netz', async () => {
		const store = new MemoryCoverStore();
		await new CoverLoader({ store, fetchCover: async () => blob('a') }).load(series(1));
		const offline = vi.fn(async () => Promise.reject(new OfflineError('offline')));
		const second = new CoverLoader({ store, fetchCover: offline });
		expect(await (await second.load(series(1)))?.text()).toBe('a');
		expect(offline).not.toHaveBeenCalled();
	});

	it('teilt sich gleichzeitige Anfragen nach demselben Cover', async () => {
		const fetchCover = vi.fn(async () => blob('a'));
		const loader = new CoverLoader({ store: new MemoryCoverStore(), fetchCover });
		const results = await Promise.all([
			loader.load(series(1)),
			loader.load(series(1)),
			loader.load(series(1))
		]);
		expect(results.every((r) => r !== undefined)).toBe(true);
		expect(fetchCover).toHaveBeenCalledTimes(1);
	});

	it('liefert ohne Netz undefined, merkt sich das nicht und lädt später nach', async () => {
		let online = false;
		const fetchCover = vi.fn(async () => {
			if (!online) throw new OfflineError('offline');
			return blob('a');
		});
		const loader = new CoverLoader({ store: new MemoryCoverStore(), fetchCover });
		expect(await loader.load(series(1))).toBeUndefined();
		online = true;
		expect((await loader.load(series(1)))?.size).toBeGreaterThan(0);
		expect(fetchCover).toHaveBeenCalledTimes(2);
	});

	it('merkt sich fehlende Cover (404) für die Sitzung', async () => {
		const fetchCover = vi.fn(async () => Promise.reject(new NotFoundError('weg', 404)));
		const loader = new CoverLoader({ store: new MemoryCoverStore(), fetchCover });
		expect(await loader.load(series(1))).toBeUndefined();
		expect(await loader.load(series(1))).toBeUndefined();
		expect(fetchCover).toHaveBeenCalledTimes(1);
	});

	it('zeigt das Cover auch, wenn das Speichern scheitert', async () => {
		const store = {
			get: async () => undefined,
			put: async () => Promise.reject(new Error('Speicher voll'))
		};
		const loader = new CoverLoader({ store, fetchCover: async () => blob('a') });
		expect((await loader.load(series(1)))?.size).toBeGreaterThan(0);
	});

	it('lädt aus dem Netz, wenn der Speicher nicht lesbar ist', async () => {
		const store = {
			get: async () => Promise.reject(new Error('kaputt')),
			put: async () => undefined
		};
		const fetchCover = vi.fn(async () => blob('a'));
		const loader = new CoverLoader({ store, fetchCover });
		expect((await loader.load(series(1)))?.size).toBeGreaterThan(0);
		expect(fetchCover).toHaveBeenCalledTimes(1);
	});

	it('begrenzt die gleichzeitigen Abrufe', async () => {
		let active = 0;
		let peak = 0;
		const fetchCover = async () => {
			active++;
			peak = Math.max(peak, active);
			await new Promise((r) => setTimeout(r, 5));
			active--;
			return blob('a');
		};
		const loader = new CoverLoader({ store: new MemoryCoverStore(), fetchCover, concurrency: 3 });
		await Promise.all(Array.from({ length: 12 }, (_, i) => loader.load(series(i + 1))));
		expect(peak).toBe(3);
		expect(loader.fetches).toBe(12);
	});

	it('hält höchstens memoryLimit Blobs im Speicher, der Plattenspeicher liefert den Rest', async () => {
		const store = new MemoryCoverStore();
		const fetchCover = vi.fn(async () => blob('a'));
		const loader = new CoverLoader({ store, fetchCover, memoryLimit: 2 });
		for (const id of [1, 2, 3]) await loader.load(series(id));
		await loader.load(series(1)); // aus dem Speicher geflogen, aber auf der "Platte"
		expect(fetchCover).toHaveBeenCalledTimes(3);
	});
});
