// Simulation von OPFS im Arbeitsspeicher für Unit-Tests (T-301): Ordner, Dateien, Sync-Access-Handles,
// DOMException-Fehler wie im Browser und einstellbare Störungen. Nur von Tests importiert.

import type { DirectoryHandleLike, FileHandleLike, SyncAccessHandleLike } from './opfs-backend.ts';

export interface SimulationFaults {
	/** Nach so vielen Byte je Schreibvorgang (Handle) fällt das Schreiben mit einem Fehler aus. */
	failAfterBytes?: number;
	/** Wirft beim Schreiben QuotaExceededError, sobald mehr als so viele Byte belegt wären. */
	quotaBytes?: number;
}

interface SimFile {
	data: Uint8Array;
	locked: boolean;
}

const notFound = (name: string) => new DOMException(`"${name}" nicht gefunden`, 'NotFoundError');
const mismatch = (name: string) =>
	new DOMException(`"${name}" hat anderen Typ`, 'TypeMismatchError');

export interface OpfsSimulation {
	root: DirectoryHandleLike;
	faults: SimulationFaults;
	/** Gesamtzahl der Byte in allen Dateien. */
	totalBytes(): number;
	/** Alle Dateinamen mit Pfad (auch Marken), zum Prüfen von Resten. */
	allFiles(): string[];
	/** Entfernt alles, wie wenn das System den Speicher räumt. */
	wipe(): void;
}

export function createOpfsSimulation(): OpfsSimulation {
	const faults: SimulationFaults = {};

	class Dir {
		readonly kind = 'directory' as const;
		readonly children = new Map<string, Dir | File_>();
		constructor(readonly name: string) {}

		async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
			const existing = this.children.get(name);
			if (existing instanceof Dir) return existing;
			if (existing) throw mismatch(name);
			if (!options.create) throw notFound(name);
			const dir = new Dir(name);
			this.children.set(name, dir);
			return dir;
		}

		async getFileHandle(name: string, options: { create?: boolean } = {}) {
			const existing = this.children.get(name);
			if (existing instanceof File_) return existing;
			if (existing) throw mismatch(name);
			if (!options.create) throw notFound(name);
			const file = new File_(name);
			this.children.set(name, file);
			return file;
		}

		async removeEntry(name: string, options: { recursive?: boolean } = {}) {
			const existing = this.children.get(name);
			if (!existing) throw notFound(name);
			if (existing instanceof Dir && existing.children.size > 0 && !options.recursive) {
				throw new DOMException('Ordner nicht leer', 'InvalidModificationError');
			}
			this.children.delete(name);
		}

		async *entries(): AsyncGenerator<[string, FileHandleLike | DirectoryHandleLike]> {
			for (const [name, child] of [...this.children]) yield [name, child];
		}
	}

	class File_ implements FileHandleLike {
		readonly kind = 'file' as const;
		readonly content: SimFile = { data: new Uint8Array(0), locked: false };
		constructor(readonly name: string) {}

		async getFile(): Promise<Blob> {
			return new Blob([this.content.data.slice()]);
		}

		async createSyncAccessHandle(): Promise<SyncAccessHandleLike> {
			if (this.content.locked) {
				throw new DOMException('Datei ist gesperrt', 'NoModificationAllowedError');
			}
			this.content.locked = true;
			const file = this.content;
			/** Byte, die über diesen Handle geschrieben wurden (für failAfterBytes). */
			let written = 0;
			return {
				getSize: () => file.data.byteLength,
				truncate(size) {
					const next = new Uint8Array(size);
					next.set(file.data.subarray(0, size));
					file.data = next;
				},
				write(buffer, options) {
					const at = options?.at ?? 0;
					const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
					if (faults.quotaBytes !== undefined && total() + bytes.byteLength > faults.quotaBytes) {
						throw new DOMException('Speicher voll', 'QuotaExceededError');
					}
					// Ein Teil wird geschrieben, dann bricht es ab: so entsteht eine halbe Datei.
					let count = bytes.byteLength;
					let fail = false;
					if (faults.failAfterBytes !== undefined) {
						const room = Math.max(0, faults.failAfterBytes - written);
						if (room < count) {
							count = room;
							fail = true;
						}
					}
					const next = new Uint8Array(Math.max(file.data.byteLength, at + count));
					next.set(file.data);
					next.set(bytes.subarray(0, count), at);
					file.data = next;
					written += count;
					if (fail) throw new DOMException('Schreiben abgebrochen', 'InvalidStateError');
					return count;
				},
				flush() {},
				close() {
					file.locked = false;
				}
			};
		}
	}

	const root = new Dir('');

	function total(dir: Dir = root): number {
		let sum = 0;
		for (const child of dir.children.values()) {
			sum += child instanceof Dir ? total(child) : child.content.data.byteLength;
		}
		return sum;
	}

	function names(dir: Dir, prefix: string, out: string[]): string[] {
		for (const [name, child] of dir.children) {
			if (child instanceof Dir) names(child, `${prefix}/${name}`, out);
			else out.push(`${prefix}/${name}`);
		}
		return out;
	}

	return {
		root: root as unknown as DirectoryHandleLike,
		faults,
		totalBytes: () => total(),
		allFiles: () => names(root, '', []).sort(),
		wipe: () => root.children.clear()
	};
}
