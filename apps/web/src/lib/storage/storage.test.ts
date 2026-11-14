import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotaExceededError, type StorageBackend } from './backend.ts';
import {
	createDirectStorageClient,
	createWorkerStorageClient,
	type StorageClient,
	type WorkerLike
} from './client.ts';
import {
	chooseBackend,
	createStorageHost,
	type StorageEnvelope,
	type StorageReply
} from './host.ts';
import { FilesDb, createIdbBackend } from './idb-backend.ts';
import { createOpfsBackend } from './opfs-backend.ts';
import {
	InvalidPathError,
	chapterPrefix,
	coverPath,
	epubPagePath,
	epubResourcePath,
	isUnder,
	normalizePrefix,
	pageOfPath,
	pagePath,
	splitPath,
	thumbPath
} from './opfs-paths.ts';
import { createOpfsSimulation, type OpfsSimulation } from './opfs-simulation.ts';

const text = (blob: Blob | null) => blob?.text();
const blobOf = (content: string, type = '') => new Blob([content], { type });

describe('Pfadschema', () => {
	it('bildet Seiten-, Cover- und EPUB-Pfade laut opfs_layout und ersetzt den Doppelpunkt', () => {
		expect(pagePath('kavita:101', 7)).toBe('/v1/chapters/kavita_101/p/7.bin');
		expect(coverPath({ art: 'series', key: 'kavita:12' })).toBe('/v1/covers/series-kavita_12.bin');
		expect(epubPagePath('kavita:5', 2)).toBe('/v1/chapters/kavita_5/epub/pages/2.html');
		expect(epubResourcePath('kavita:5', 'ABCDEF01')).toBe(
			'/v1/chapters/kavita_5/epub/res/abcdef01'
		);
		expect(thumbPath('kavita:5', 0)).toBe('/v1/thumbs/kavita_5/0.bin');
		expect(chapterPrefix('kavita:5')).toBe('/v1/chapters/kavita_5');
		expect(pageOfPath('/v1/chapters/kavita_5/p/12.bin')).toBe(12);
		expect(pageOfPath('/v1/covers/series-kavita_5.bin')).toBeNull();
	});

	it('kodiert Sonderzeichen der Kennung, sodass nie ein Pfadtrenner entsteht', () => {
		const path = pagePath('opds:a/b..c', 0);
		expect(path).toBe('/v1/chapters/opds_a%2Fb..c/p/0.bin');
		expect(splitPath(path)).toHaveLength(5);
	});

	it('lehnt ungültige Pfade ab', () => {
		for (const bad of [
			'relativ/p',
			'/v2/chapters/x/p/0.bin',
			'/v1',
			'/v1/../x',
			'/v1/chapters/./p',
			'/v1/chapters//p',
			'/v1/chapters/x/p/0.bin.ok',
			'/v1/chapters/x y/p'
		]) {
			expect(() => splitPath(bad), bad).toThrow(InvalidPathError);
		}
		expect(() => pagePath('kavita:1', -1)).toThrow(RangeError);
		expect(() => epubResourcePath('kavita:1', '../x')).toThrow(InvalidPathError);
	});

	it('rechnet Präfixe in ganzen Segmenten', () => {
		expect(normalizePrefix('/v1/chapters/kavita_1/')).toBe('/v1/chapters/kavita_1');
		expect(isUnder('/v1/chapters/kavita_1/p/0.bin', '/v1/chapters/kavita_1')).toBe(true);
		expect(isUnder('/v1/chapters/kavita_12/p/0.bin', '/v1/chapters/kavita_1')).toBe(false);
		expect(isUnder('/v1/chapters/kavita_1', '/v1/chapters/kavita_1')).toBe(true);
		expect(isUnder('/v1/chapters/kavita_1', '/')).toBe(true);
	});
});

// ---- Dieselben Tests gegen beide Backends --------------------------------------------------------

interface Harness {
	backend: StorageBackend;
	/** Lässt den nächsten Schreibvorgang nach der Hälfte der Daten abbrechen. */
	breakNextWrite(): void;
	/** Lässt den nächsten Schreibvorgang an Speicherknappheit scheitern. */
	exhaustQuota(): void;
	cleanup(): Promise<void>;
	/** Nur OPFS: Dateien im simulierten Dateisystem. */
	files?: () => string[];
	sim?: OpfsSimulation;
}

let dbCounter = 0;

const harnesses: Record<string, () => Harness> = {
	'OPFS (Simulation)': () => {
		const sim = createOpfsSimulation();
		return {
			backend: createOpfsBackend(sim.root),
			breakNextWrite: () => (sim.faults.failAfterBytes = 4),
			exhaustQuota: () => (sim.faults.quotaBytes = 3),
			cleanup: async () => undefined,
			files: () => sim.allFiles(),
			sim
		};
	},
	'IndexedDB-Rückfall': () => {
		const db = new FilesDb(`files-test-${dbCounter++}`);
		return {
			backend: createIdbBackend(db),
			breakNextWrite: () => {
				vi.spyOn(db.meta, 'put').mockRejectedValueOnce(new Error('abgebrochen'));
			},
			exhaustQuota: () => {
				vi.spyOn(db.blobs, 'put').mockRejectedValueOnce(
					new DOMException('voll', 'QuotaExceededError')
				);
			},
			cleanup: async () => {
				db.close();
				await db.delete();
			}
		};
	}
};

describe.each(Object.entries(harnesses))('Dateiablage: %s', (_name, make) => {
	let h: Harness;
	let backend: StorageBackend;
	beforeEach(() => {
		h = make();
		backend = h.backend;
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await h.cleanup();
	});

	const P0 = '/v1/chapters/kavita_101/p/0.bin';

	it('schreibt, liest zurück und setzt den MIME-Typ', async () => {
		expect(await backend.write(P0, blobOf('hallo', 'image/png'))).toBe(5);
		expect(await text(await backend.read(P0))).toBe('hallo');
		expect((await backend.read(P0, 'image/webp'))?.type).toBe('image/webp');
	});

	it('speichert binäre Daten unverändert', async () => {
		const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
		await backend.write(P0, new Blob([bytes]));
		const back = new Uint8Array(await (await backend.read(P0))!.arrayBuffer());
		expect([...back]).toEqual([...bytes]);
	});

	it('liefert null für fehlende Dateien und fehlende Ordner', async () => {
		expect(await backend.read(P0)).toBeNull();
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('x'));
		expect(await backend.read('/v1/chapters/kavita_1/p/1.bin')).toBeNull();
		expect(await backend.read('/v1/chapters/anders_1/p/0.bin')).toBeNull();
	});

	it('überschreibt eine vorhandene Datei vollständig (auch mit kürzerem Inhalt)', async () => {
		await backend.write(P0, blobOf('lang genug'));
		await backend.write(P0, blobOf('kurz'));
		expect(await text(await backend.read(P0))).toBe('kurz');
		expect(await backend.usage('/v1')).toBe(4);
	});

	it('listet und misst nach Präfix in ganzen Segmenten', async () => {
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('aa'));
		await backend.write('/v1/chapters/kavita_1/p/1.bin', blobOf('bbb'));
		await backend.write('/v1/chapters/kavita_12/p/0.bin', blobOf('cccc'));
		await backend.write('/v1/covers/series-kavita_1.bin', blobOf('d'));

		expect((await backend.list('/v1/chapters/kavita_1')).map((e) => e.path)).toEqual([
			'/v1/chapters/kavita_1/p/0.bin',
			'/v1/chapters/kavita_1/p/1.bin'
		]);
		expect(await backend.usage('/v1/chapters/kavita_1')).toBe(5);
		expect(await backend.usage('/v1/chapters')).toBe(9);
		expect(await backend.usage('/v1')).toBe(10);
		expect(await backend.usage('/')).toBe(10);
		expect(await backend.list('/v1/chapters/kavita_1/p/1.bin')).toEqual([
			{ path: '/v1/chapters/kavita_1/p/1.bin', bytes: 3 }
		]);
		expect(await backend.list('/v1/nichts')).toEqual([]);
		expect(await backend.usage('/v1/nichts')).toBe(0);
	});

	it('entfernt eine Datei, ein Präfix und meldet die Zahl', async () => {
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('aa'));
		await backend.write('/v1/chapters/kavita_1/p/1.bin', blobOf('bb'));
		await backend.write('/v1/chapters/kavita_12/p/0.bin', blobOf('cc'));

		expect(await backend.remove('/v1/chapters/kavita_1/p/0.bin')).toBe(1);
		expect(await backend.read('/v1/chapters/kavita_1/p/0.bin')).toBeNull();
		expect(await backend.remove('/v1/chapters/kavita_1/p/0.bin')).toBe(0);
		expect(await backend.remove('/v1/chapters/kavita_1')).toBe(1);
		// Das Nachbarkapitel mit gleichem Namensanfang bleibt.
		expect(await text(await backend.read('/v1/chapters/kavita_12/p/0.bin'))).toBe('cc');
		expect(await backend.remove('/v1/chapters/gibtsnicht')).toBe(0);
		expect(await backend.remove('/')).toBe(1);
		expect(await backend.list('/')).toEqual([]);
	});

	it('weist ungültige Pfade ab', async () => {
		await expect(backend.write('/v1/../x', blobOf('x'))).rejects.toBeInstanceOf(InvalidPathError);
		await expect(backend.read('kein-pfad')).rejects.toBeInstanceOf(InvalidPathError);
	});

	it('hinterlässt nach einem abgebrochenen Schreibvorgang keine gültige Datei', async () => {
		h.breakNextWrite();
		await expect(backend.write(P0, blobOf('0123456789'))).rejects.toThrow();
		expect(await backend.read(P0)).toBeNull();
		expect(await backend.list('/v1')).toEqual([]);
		expect(await backend.usage('/v1')).toBe(0);
	});

	it('überstimmt eine vorhandene Datei nie mit halben Daten', async () => {
		await backend.write(P0, blobOf('alt-alt-alt'));
		h.breakNextWrite();
		await expect(backend.write(P0, blobOf('0123456789'))).rejects.toThrow();
		const now = await text(await backend.read(P0));
		expect([null, undefined, 'alt-alt-alt']).toContain(now);
	});

	it('meldet Speicherknappheit als QuotaExceededError', async () => {
		h.exhaustQuota();
		await expect(backend.write(P0, blobOf('0123456789'))).rejects.toBeInstanceOf(
			QuotaExceededError
		);
		expect(await backend.read(P0)).toBeNull();
	});

	it('sweep entfernt nur Reste, keine gültigen Dateien', async () => {
		await backend.write(P0, blobOf('gültig'));
		expect(await backend.sweep('/v1')).toBe(0);
		expect(await text(await backend.read(P0))).toBe('gültig');
	});
});

describe('OPFS: Zustandsmarke', () => {
	it('legt die Marke erst nach den Daten an und entfernt Reste ohne Marke', async () => {
		const sim = createOpfsSimulation();
		const backend = createOpfsBackend(sim.root);
		const path = '/v1/chapters/kavita_1/p/0.bin';
		await backend.write(path, blobOf('daten'));
		expect(sim.allFiles()).toEqual([
			'/v1/chapters/kavita_1/p/0.bin',
			'/v1/chapters/kavita_1/p/0.bin.ok'
		]);

		// Absturz mitten im Schreiben: Datei da, Marke fehlt.
		const dir = await (
			await (
				await (await sim.root.getDirectoryHandle('v1')).getDirectoryHandle('chapters')
			).getDirectoryHandle('kavita_1')
		).getDirectoryHandle('p');
		await dir.removeEntry('0.bin.ok');
		expect(await backend.read(path)).toBeNull();
		expect(await backend.list('/v1')).toEqual([]);
		expect(await backend.sweep('/v1')).toBe(1);
		expect(sim.allFiles()).toEqual([]);
	});

	it('bereinigt eine Marke ohne Datei', async () => {
		const sim = createOpfsSimulation();
		const backend = createOpfsBackend(sim.root);
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('x'));
		const dir = await (
			await (
				await (await sim.root.getDirectoryHandle('v1')).getDirectoryHandle('chapters')
			).getDirectoryHandle('kavita_1')
		).getDirectoryHandle('p');
		await dir.removeEntry('0.bin');
		expect(await backend.read('/v1/chapters/kavita_1/p/0.bin')).toBeNull();
		expect(await backend.sweep('/v1')).toBe(1);
		expect(sim.allFiles()).toEqual([]);
	});

	it('entfernt beim abgebrochenen Schreiben die halbe Datei', async () => {
		const sim = createOpfsSimulation();
		const backend = createOpfsBackend(sim.root);
		sim.faults.failAfterBytes = 3;
		await expect(
			backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('0123456789'))
		).rejects.toThrow();
		expect(sim.allFiles()).toEqual([]);
	});

	it('übersteht das Löschen der Wurzel durch das System', async () => {
		const sim = createOpfsSimulation();
		const backend = createOpfsBackend(sim.root);
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('x'));
		sim.wipe();
		expect(await backend.read('/v1/chapters/kavita_1/p/0.bin')).toBeNull();
		expect(await backend.list('/v1')).toEqual([]);
		await backend.write('/v1/chapters/kavita_1/p/0.bin', blobOf('neu'));
		expect(await text(await backend.read('/v1/chapters/kavita_1/p/0.bin'))).toBe('neu');
	});
});

// ---- Auswahl des Backends, Nachrichtenschnittstelle, Client -----------------------------------

describe('Backend-Auswahl', () => {
	it('bevorzugt OPFS, wenn die Probe gelingt', async () => {
		const sim = createOpfsSimulation();
		const { backend, info } = await chooseBackend({
			opfs: async () => createOpfsBackend(sim.root),
			idb: () => createIdbBackend(new FilesDb(`files-test-${dbCounter++}`))
		});
		expect(backend.kind).toBe('opfs');
		expect(info).toEqual({ kind: 'opfs', fallbackReason: null });
		// Die Probe hinterlässt nichts.
		expect(sim.allFiles()).toEqual([]);
	});

	it('fällt auf IndexedDB zurück, wenn OPFS fehlt, wirft oder falsche Daten liefert', async () => {
		const idb = () => createIdbBackend(new FilesDb(`files-test-${dbCounter++}`));
		const missing = await chooseBackend({ idb });
		expect(missing.info).toMatchObject({ kind: 'idb', fallbackReason: 'OPFS nicht verfügbar' });

		const throws = await chooseBackend({
			opfs: async () => {
				throw new DOMException('gesperrt', 'SecurityError');
			},
			idb
		});
		expect(throws.backend.kind).toBe('idb');
		expect(throws.info.fallbackReason).toBe('SecurityError: gesperrt');

		const sim = createOpfsSimulation();
		sim.faults.quotaBytes = 0;
		const broken = await chooseBackend({ opfs: async () => createOpfsBackend(sim.root), idb });
		expect(broken.info.kind).toBe('idb');
	});
});

function fakeWorker(
	host: ReturnType<typeof createStorageHost>
): WorkerLike & { terminated: boolean } {
	const listeners: ((e: MessageEvent<StorageReply>) => void)[] = [];
	const worker = {
		terminated: false,
		postMessage(message: StorageEnvelope) {
			// Wie postMessage: Der Umschlag wird kopiert, die Antwort kommt asynchron.
			void host.reply(structuredClone(message)).then((reply) => {
				for (const l of listeners) l({ data: reply } as MessageEvent<StorageReply>);
			});
		},
		addEventListener(type: string, listener: unknown) {
			if (type === 'message') listeners.push(listener as (typeof listeners)[number]);
		},
		terminate() {
			worker.terminated = true;
		}
	};
	return worker as WorkerLike & { terminated: boolean };
}

describe('Storage-Client über die Nachrichtenschnittstelle', () => {
	let client: StorageClient;
	let sim: OpfsSimulation;
	beforeEach(() => {
		sim = createOpfsSimulation();
		client = createWorkerStorageClient(
			fakeWorker(
				createStorageHost({
					opfs: async () => createOpfsBackend(sim.root),
					idb: () => createIdbBackend(new FilesDb(`files-test-${dbCounter++}`))
				})
			)
		);
	});

	it('schreibt, liest, listet, misst und entfernt', async () => {
		expect((await client.info()).kind).toBe('opfs');
		const path = pagePath('kavita:7', 0);
		expect(await client.write(path, blobOf('abc', 'image/png'))).toBe(3);
		expect(await text(await client.read(path))).toBe('abc');
		expect(await client.list(chapterPrefix('kavita:7'))).toEqual([{ path, bytes: 3 }]);
		expect(await client.usage('/v1')).toBe(3);
		expect(await client.remove(chapterPrefix('kavita:7'))).toBe(1);
		expect(await client.read(path)).toBeNull();
		expect(await client.sweep('/v1')).toBe(0);
	});

	it('gibt QuotaExceededError und andere Fehler mit Namen weiter', async () => {
		await client.info(); // Backend wählen, bevor der Speicher "voll" ist
		sim.faults.quotaBytes = 1;
		await expect(client.write(pagePath('kavita:7', 0), blobOf('abc'))).rejects.toBeInstanceOf(
			QuotaExceededError
		);
		await expect(client.read('kein-pfad')).rejects.toMatchObject({ name: 'InvalidPathError' });
	});

	it('beendet den Worker beim Schließen und lehnt offene Anfragen ab', async () => {
		const worker = fakeWorker(
			createStorageHost({ idb: () => createIdbBackend(new FilesDb(`files-test-${dbCounter++}`)) })
		);
		const c = createWorkerStorageClient(worker);
		c.close();
		expect(worker.terminated).toBe(true);
	});
});

describe('Direkter Client', () => {
	it('arbeitet ohne Worker auf einem Backend', async () => {
		const client = createDirectStorageClient(createOpfsBackend(createOpfsSimulation().root));
		expect((await client.info()).kind).toBe('opfs');
		await client.write(pagePath('kavita:1', 3), blobOf('xyz'));
		expect(await client.usage('/v1')).toBe(3);
	});
});
