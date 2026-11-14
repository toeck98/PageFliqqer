// IndexedDB-Rückfall der Dateiablage (T-301): Blobs in einer eigenen Datenbank "reader-files".
//
// Eigene Datenbank statt einer weiteren Tabelle in 'reader': Das Schema des Plans (data_model.tables)
// bleibt unverändert, und die Dateien lassen sich unabhängig löschen. Metadaten (Größe) und Blobs liegen
// in getrennten Tabellen, damit list() und usage() keine Blobs laden.
//
// Atomar: write() ersetzt Metadaten und Blob in einer Transaktion; ein Fehler macht sie rückgängig.
// Eine unvollständige Datei kann es daher nicht geben, sweep() hat nichts zu tun.

import Dexie, { type Table } from 'dexie';
import {
	toStorageError,
	type BackendKind,
	type StorageBackend,
	type StorageEntry
} from './backend.ts';
import { normalizePrefix, splitPath } from './opfs-paths.ts';

export const FILES_DB_NAME = 'reader-files';

interface FileMeta {
	path: string;
	bytes: number;
	type: string;
}

interface FileBlob {
	path: string;
	/**
	 * Neu geschriebene Dateien liegen als ArrayBuffer vor: WebKit lehnt Blobs in IndexedDB-Transaktionen
	 * teils ab ("Error preparing Blob/File data to be stored in object store"), vor allem Blobs aus dem
	 * Netz oder aus einem anderen Thread. Ältere Zeilen können noch Blobs enthalten; read() liest beides.
	 */
	data: ArrayBuffer | Blob;
}

export class FilesDb extends Dexie {
	declare meta: Table<FileMeta, string>;
	declare blobs: Table<FileBlob, string>;

	constructor(name: string = FILES_DB_NAME) {
		super(name);
		this.version(1).stores({ meta: 'path', blobs: 'path' });
	}
}

export function createIdbBackend(db: FilesDb = new FilesDb()): StorageBackend {
	const kind: BackendKind = 'idb';

	/** Pfade unterhalb eines Präfixes: das Präfix selbst und alles, was mit "<Präfix>/" beginnt. */
	async function pathsUnder(prefix: string): Promise<FileMeta[]> {
		const base = normalizePrefix(prefix);
		if (base === '/') return db.meta.toArray();
		const below = await db.meta
			// "0" ist das Zeichen nach "/": Das Intervall [base/, base0) enthält genau die Pfade darunter.
			.where('path')
			.between(`${base}/`, `${base}0`, true, false)
			.toArray();
		const self = await db.meta.get(base);
		return self ? [self, ...below] : below;
	}

	return {
		kind,

		async write(path, data) {
			splitPath(path);
			try {
				// Bytes lesen, bevor die Transaktion beginnt: Innerhalb einer IndexedDB-Transaktion darf
				// nichts anderes als IndexedDB-Anfragen abgewartet werden, sonst endet sie vorzeitig.
				const buffer = await data.arrayBuffer();
				const bytes = buffer.byteLength;
				const type = data.type;
				await db.transaction('rw', db.meta, db.blobs, async () => {
					await db.blobs.put({ path, data: buffer });
					await db.meta.put({ path, bytes, type });
				});
				return bytes;
			} catch (error) {
				throw toStorageError(error);
			}
		},

		async read(path, type) {
			splitPath(path);
			const [meta, blob] = await Promise.all([db.meta.get(path), db.blobs.get(path)]);
			if (!meta || !blob) return null;
			const mime = type ?? meta.type;
			const stored = blob.data;
			if (!(stored instanceof Blob)) return new Blob([stored], { type: mime });
			return mime === stored.type ? stored : stored.slice(0, stored.size, mime);
		},

		async remove(pathOrPrefix) {
			const items = await pathsUnder(pathOrPrefix);
			if (items.length === 0) return 0;
			const keys = items.map((m) => m.path);
			await db.transaction('rw', db.meta, db.blobs, async () => {
				await db.meta.bulkDelete(keys);
				await db.blobs.bulkDelete(keys);
			});
			return keys.length;
		},

		async list(prefix): Promise<StorageEntry[]> {
			return (await pathsUnder(prefix))
				.map((m) => ({ path: m.path, bytes: m.bytes }))
				.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
		},

		async usage(prefix) {
			return (await pathsUnder(prefix)).reduce((sum, m) => sum + m.bytes, 0);
		},

		async sweep(prefix) {
			// Metadaten ohne Blob (oder umgekehrt) gelten nicht als Datei; hier aufräumen.
			const items = await pathsUnder(prefix);
			const have = new Set(
				await db.blobs.bulkGet(items.map((m) => m.path)).then((r) => r.map((b) => b?.path))
			);
			const orphans = items.filter((m) => !have.has(m.path)).map((m) => m.path);
			if (orphans.length > 0) await db.meta.bulkDelete(orphans);
			return orphans.length;
		}
	};
}

/** Löscht die Rückfall-Datenbank (Alle Daten löschen, FR-703). */
export async function deleteFilesDb(name: string = FILES_DB_NAME): Promise<void> {
	await Dexie.delete(name);
}
