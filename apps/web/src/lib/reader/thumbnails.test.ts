import { describe, expect, it } from 'vitest';
import { createThumbnailLoader, targetSize, type ThumbnailDeps } from './thumbnails.ts';

function setup(overrides: Partial<ThumbnailDeps> = {}) {
	const calls = {
		remote: [] as number[],
		local: [] as number[],
		shrink: 0,
		revoked: [] as string[]
	};
	let n = 0;
	const deps: ThumbnailDeps = {
		isOnline: () => true,
		fetchRemote: async (_c, page) => {
			calls.remote.push(page);
			return new Blob([`remote-${page}`]);
		},
		readLocal: async (_c, page) => {
			calls.local.push(page);
			return new Blob([`local-${page}`]);
		},
		shrink: async (blob) => {
			calls.shrink++;
			return blob;
		},
		createObjectURL: () => `blob:${n++}`,
		revokeObjectURL: (url) => calls.revoked.push(url),
		...overrides
	};
	return { deps, calls };
}

describe('Vorschaubilder (FR-604)', () => {
	it('holt das Bild online von der Quelle (A-18)', async () => {
		const { deps, calls } = setup();
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1' });
		const thumb = await loader.get(3);
		expect(thumb?.source).toBe('remote');
		expect(calls.remote).toEqual([3]);
		expect(calls.local).toEqual([]);
	});

	it('offline stammt es aus der gespeicherten Seite, verkleinert', async () => {
		const { deps, calls } = setup({ isOnline: () => false });
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1' });
		const thumb = await loader.get(2);
		expect(thumb?.source).toBe('local');
		expect(calls.remote).toEqual([]);
		expect(calls.local).toEqual([2]);
		expect(calls.shrink).toBe(1);
	});

	it('fällt online auf die lokale Seite zurück, wenn die Quelle scheitert', async () => {
		const { deps, calls } = setup({
			fetchRemote: async () => {
				throw new Error('500');
			}
		});
		const thumb = await createThumbnailLoader(deps, { chapterKey: 'kavita:1' }).get(1);
		expect(thumb?.source).toBe('local');
		expect(calls.local).toEqual([1]);
	});

	it('ohne Quelle für Vorschaubilder wird lokal erzeugt', async () => {
		const { deps } = setup({ fetchRemote: undefined });
		expect((await createThumbnailLoader(deps, { chapterKey: 'kavita:1' }).get(0))?.source).toBe(
			'local'
		);
	});

	it('liefert null, wenn es weder online noch lokal ein Bild gibt', async () => {
		const { deps } = setup({
			isOnline: () => false,
			readLocal: async () => null
		});
		expect(await createThumbnailLoader(deps, { chapterKey: 'kavita:1' }).get(0)).toBeNull();
	});

	it('liefert null, wenn das Verkleinern scheitert', async () => {
		const { deps } = setup({
			isOnline: () => false,
			shrink: async () => {
				throw new Error('kaputt');
			}
		});
		expect(await createThumbnailLoader(deps, { chapterKey: 'kavita:1' }).get(0)).toBeNull();
	});

	it('merkt sich Ergebnisse und fragt dieselbe Seite nur einmal an', async () => {
		const { deps, calls } = setup();
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1' });
		const [a, b] = await Promise.all([loader.get(5), loader.get(5)]);
		const c = await loader.get(5);
		expect(a?.url).toBe(b?.url);
		expect(c?.url).toBe(a?.url);
		expect(calls.remote).toEqual([5]);
	});

	it('widerruft die URLs verdrängter Bilder und beim Aufräumen', async () => {
		const { deps, calls } = setup();
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1', cacheSize: 2 });
		const first = await loader.get(0);
		await loader.get(1);
		await loader.get(2);
		expect(calls.revoked).toEqual([first?.url]);
		loader.dispose();
		expect(calls.revoked).toHaveLength(3);
		expect(await loader.get(9)).toBeNull();
	});

	it('ein Zugriff schiebt das Bild nach hinten und schützt es vor dem Verdrängen', async () => {
		const { deps, calls } = setup();
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1', cacheSize: 2 });
		const a = await loader.get(0);
		await loader.get(1);
		await loader.get(0);
		await loader.get(2);
		expect(calls.revoked).not.toContain(a?.url);
	});

	it('gibt null zurück, wenn der Aufrufer abbricht', async () => {
		const controller = new AbortController();
		const { deps } = setup({
			fetchRemote: () => new Promise<Blob>(() => undefined)
		});
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1' });
		const result = loader.get(1, controller.signal);
		controller.abort();
		expect(await result).toBeNull();
		expect(await loader.get(1, controller.signal)).toBeNull();
	});

	it('verwirft ein Ergebnis, das nach dem Aufräumen eintrifft', async () => {
		let release: (blob: Blob) => void = () => undefined;
		const { deps, calls } = setup({
			fetchRemote: () => new Promise<Blob>((resolve) => (release = resolve))
		});
		const loader = createThumbnailLoader(deps, { chapterKey: 'kavita:1' });
		const result = loader.get(1);
		loader.dispose();
		release(new Blob(['x']));
		expect(await result).toBeNull();
		expect(calls.revoked).toHaveLength(1);
	});
});

describe('targetSize', () => {
	it('hält das Seitenverhältnis und begrenzt die längere Kante', () => {
		expect(targetSize(1000, 1500, 150)).toEqual({ width: 100, height: 150 });
		expect(targetSize(2000, 1000, 160)).toEqual({ width: 160, height: 80 });
	});
	it('vergrößert nie und fängt ungültige Maße ab', () => {
		expect(targetSize(50, 80, 160)).toEqual({ width: 50, height: 80 });
		expect(targetSize(0, 0, 160)).toEqual({ width: 160, height: 160 });
	});
});
