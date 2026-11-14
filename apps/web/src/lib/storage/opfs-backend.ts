// OPFS-Ablage (T-301). Läuft im Dedicated Worker: Geschrieben wird über createSyncAccessHandle, das
// es nur dort gibt. Gelesen wird über getFile().
//
// Atomares Schreiben über eine Zustandsmarke: Eine Datei gilt nur, wenn neben ihr die leere Datei
// "<name>.ok" liegt. write() entfernt die Marke zuerst, schreibt und gleicht die Daten ab (flush) und legt
// die Marke zuletzt an. Bricht der Vorgang ab (Fehler, Absturz, beendete Seite), fehlt die Marke; die
// Datei gilt nie als gültig und wird von sweep() entfernt. Auf Umbenennen (move) verlässt sich der Code
// bewusst nicht, weil für Safari nichts gemessen ist (docs/spikes/T-007-opfs.md).

import {
	toStorageError,
	type BackendKind,
	type StorageBackend,
	type StorageEntry
} from './backend.ts';
import { MARKER_SUFFIX, normalizePrefix, splitPath } from './opfs-paths.ts';

// Schmale Beschreibung der benutzten OPFS-Funktionen: Die DOM-Typen unterscheiden sich je nach lib
// (dom/webworker), und so lässt sich das Dateisystem in Tests simulieren (opfs-simulation.ts).
export interface SyncAccessHandleLike {
	getSize(): number;
	truncate(size: number): void;
	write(buffer: ArrayBufferView, options?: { at?: number }): number;
	flush(): void;
	close(): void;
}

export interface FileHandleLike {
	readonly kind: 'file';
	readonly name: string;
	getFile(): Promise<Blob>;
	createSyncAccessHandle(): Promise<SyncAccessHandleLike>;
}

export interface DirectoryHandleLike {
	readonly kind: 'directory';
	readonly name: string;
	getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
	getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
	removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
	entries(): AsyncIterable<[string, FileHandleLike | DirectoryHandleLike]>;
}

const isMissing = (error: unknown): boolean =>
	error instanceof Error && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');

type Location =
	| { kind: 'dir'; dir: DirectoryHandleLike; parent: DirectoryHandleLike | null; name: string }
	| { kind: 'file'; parent: DirectoryHandleLike; name: string };

/** Segmente eines Präfixes; "/" ist die Wurzel (leere Liste). */
function prefixSegments(prefix: string): string[] {
	const normalized = normalizePrefix(prefix);
	if (normalized === '/') return [];
	return normalized === '/v1' ? ['v1'] : splitPath(normalized);
}

export function createOpfsBackend(root: DirectoryHandleLike): StorageBackend {
	const kind: BackendKind = 'opfs';

	async function dirFor(segments: string[], create: boolean): Promise<DirectoryHandleLike | null> {
		let dir = root;
		for (const segment of segments) {
			try {
				dir = await dir.getDirectoryHandle(segment, { create });
			} catch (error) {
				if (!create && isMissing(error)) return null;
				throw error;
			}
		}
		return dir;
	}

	async function removeQuiet(
		dir: DirectoryHandleLike,
		name: string,
		recursive = false
	): Promise<boolean> {
		try {
			await dir.removeEntry(name, { recursive });
			return true;
		} catch (error) {
			if (isMissing(error)) return false;
			throw error;
		}
	}

	async function exists(dir: DirectoryHandleLike, name: string): Promise<boolean> {
		try {
			await dir.getFileHandle(name);
			return true;
		} catch (error) {
			if (isMissing(error)) return false;
			throw error;
		}
	}

	/** Findet Ordner oder Datei zu einem Präfix; null, wenn es nichts gibt. */
	async function locate(prefix: string): Promise<Location | null> {
		const segments = prefixSegments(prefix);
		if (segments.length === 0) return { kind: 'dir', dir: root, parent: null, name: '' };
		const name = segments[segments.length - 1] as string;
		const parent = await dirFor(segments.slice(0, -1), false);
		if (!parent) return null;
		try {
			return { kind: 'dir', dir: await parent.getDirectoryHandle(name), parent, name };
		} catch (error) {
			if (!isMissing(error)) throw error;
		}
		return (await exists(parent, name)) ? { kind: 'file', parent, name } : null;
	}

	interface Found {
		path: string;
		name: string;
		dir: DirectoryHandleLike;
		valid: boolean;
	}

	/** Durchläuft einen Ordner rekursiv. Marken selbst erscheinen nicht, nur Dateien mit/ohne Marke. */
	async function walk(
		dir: DirectoryHandleLike,
		path: string,
		found: Found[],
		orphanMarkers: { dir: DirectoryHandleLike; name: string }[]
	): Promise<void> {
		const files = new Set<string>();
		const subdirs: [string, DirectoryHandleLike][] = [];
		for await (const [name, handle] of dir.entries()) {
			if (handle.kind === 'directory') subdirs.push([name, handle]);
			else files.add(name);
		}
		for (const name of files) {
			if (name.endsWith(MARKER_SUFFIX)) {
				const data = name.slice(0, -MARKER_SUFFIX.length);
				if (!files.has(data)) orphanMarkers.push({ dir, name });
				continue;
			}
			found.push({
				path: `${path}/${name}`,
				name,
				dir,
				valid: files.has(name + MARKER_SUFFIX)
			});
		}
		for (const [name, sub] of subdirs) await walk(sub, `${path}/${name}`, found, orphanMarkers);
	}

	async function scan(prefix: string) {
		const found: Found[] = [];
		const orphanMarkers: { dir: DirectoryHandleLike; name: string }[] = [];
		const where = await locate(prefix);
		if (!where) return { found, orphanMarkers };
		const base = normalizePrefix(prefix);
		if (where.kind === 'file') {
			const valid = await exists(where.parent, where.name + MARKER_SUFFIX);
			found.push({ path: base, name: where.name, dir: where.parent, valid });
		} else {
			await walk(where.dir, base === '/' ? '' : base, found, orphanMarkers);
		}
		return { found, orphanMarkers };
	}

	async function sizeOf(item: Found): Promise<number> {
		return (await (await item.dir.getFileHandle(item.name)).getFile()).size;
	}

	return {
		kind,

		async write(path, data) {
			const segments = splitPath(path);
			const name = segments.pop() as string;
			const dir = await dirFor(segments, true);
			if (!dir) throw new Error('Verzeichnis nicht anlegbar');
			// Marke zuerst weg: Ab jetzt gilt die Datei nicht mehr, bis alles geschrieben ist.
			await removeQuiet(dir, name + MARKER_SUFFIX);
			try {
				const bytes = new Uint8Array(await data.arrayBuffer());
				const handle = await (
					await dir.getFileHandle(name, { create: true })
				).createSyncAccessHandle();
				try {
					handle.truncate(0);
					let at = 0;
					while (at < bytes.byteLength) {
						const written = handle.write(bytes.subarray(at), { at });
						if (written <= 0) throw new Error('OPFS schrieb 0 Byte');
						at += written;
					}
					handle.flush();
				} finally {
					handle.close();
				}
				await dir.getFileHandle(name + MARKER_SUFFIX, { create: true });
				return bytes.byteLength;
			} catch (error) {
				// Bestmöglich aufräumen; ohne Marke gilt die Datei ohnehin nicht.
				await removeQuiet(dir, name).catch(() => undefined);
				throw toStorageError(error);
			}
		},

		async read(path, type) {
			const segments = splitPath(path);
			const name = segments.pop() as string;
			const dir = await dirFor(segments, false);
			if (!dir || !(await exists(dir, name + MARKER_SUFFIX))) return null;
			let file: Blob;
			try {
				file = await (await dir.getFileHandle(name)).getFile();
			} catch (error) {
				if (isMissing(error)) return null;
				throw error;
			}
			return type === undefined ? file : file.slice(0, file.size, type);
		},

		async remove(pathOrPrefix) {
			const where = await locate(pathOrPrefix);
			if (!where) return 0;
			if (where.kind === 'file') {
				const valid = await exists(where.parent, where.name + MARKER_SUFFIX);
				await removeQuiet(where.parent, where.name + MARKER_SUFFIX);
				await removeQuiet(where.parent, where.name);
				return valid ? 1 : 0;
			}
			const { found } = await scan(pathOrPrefix);
			const count = found.filter((f) => f.valid).length;
			if (where.parent) await removeQuiet(where.parent, where.name, true);
			else {
				// Wurzel: alles unterhalb entfernen, sie selbst bleibt.
				for await (const [name] of root.entries()) await removeQuiet(root, name, true);
			}
			return count;
		},

		async list(prefix): Promise<StorageEntry[]> {
			const { found } = await scan(prefix);
			const entries: StorageEntry[] = [];
			for (const item of found) {
				if (item.valid) entries.push({ path: item.path, bytes: await sizeOf(item) });
			}
			return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
		},

		async usage(prefix) {
			const { found } = await scan(prefix);
			let sum = 0;
			for (const item of found) if (item.valid) sum += await sizeOf(item);
			return sum;
		},

		async sweep(prefix) {
			const { found, orphanMarkers } = await scan(prefix);
			let removed = 0;
			for (const item of found) {
				if (!item.valid && (await removeQuiet(item.dir, item.name))) removed++;
			}
			for (const marker of orphanMarkers) {
				if (await removeQuiet(marker.dir, marker.name)) removed++;
			}
			return removed;
		}
	};
}
