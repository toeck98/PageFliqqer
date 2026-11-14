// Lokaler Speicher für Cover (T-107). Vorgesehen ist OPFS (/v1/covers/{art}-{id}.bin, plan.yaml:
// data_model.opfs_layout). Schreiben aus dem Hauptthread braucht FileSystemFileHandle.createWritable; fehlt
// es (ältere iPadOS-Versionen, ADR 0009 ist noch vorläufig), weicht die App auf die Cache Storage API aus.

import { opfsSegment } from '#lib/sources/keys.ts';
import type { CoverRef } from '#lib/sources/types.ts';
import { OPFS_ROOT } from '#lib/storage/reset.ts';

export interface CoverStore {
	get(name: string): Promise<Blob | undefined>;
	put(name: string, blob: Blob): Promise<void>;
}

/** Dateiname eines Covers, z. B. "series-kavita_12.bin" (Doppelpunkt ersetzt, nie ein Pfadtrenner). */
export function coverFileName(ref: CoverRef): string {
	return `${ref.art}-${opfsSegment(ref.key)}.bin`;
}

export class MemoryCoverStore implements CoverStore {
	readonly files = new Map<string, Blob>();
	async get(name: string): Promise<Blob | undefined> {
		return this.files.get(name);
	}
	async put(name: string, blob: Blob): Promise<void> {
		this.files.set(name, blob);
	}
}

export class OpfsCoverStore implements CoverStore {
	#dir: Promise<FileSystemDirectoryHandle> | undefined;

	static supported(): boolean {
		return (
			typeof navigator !== 'undefined' &&
			typeof navigator.storage?.getDirectory === 'function' &&
			typeof FileSystemFileHandle !== 'undefined' &&
			'createWritable' in FileSystemFileHandle.prototype
		);
	}

	#directory(): Promise<FileSystemDirectoryHandle> {
		this.#dir ??= (async () => {
			const root = await navigator.storage.getDirectory();
			const v1 = await root.getDirectoryHandle(OPFS_ROOT, { create: true });
			return v1.getDirectoryHandle('covers', { create: true });
		})();
		return this.#dir;
	}

	async get(name: string): Promise<Blob | undefined> {
		try {
			const handle = await (await this.#directory()).getFileHandle(name);
			return await handle.getFile();
		} catch (error) {
			if (error instanceof DOMException && error.name === 'NotFoundError') return undefined;
			throw error;
		}
	}

	async put(name: string, blob: Blob): Promise<void> {
		const handle = await (await this.#directory()).getFileHandle(name, { create: true });
		const writable = await handle.createWritable();
		try {
			await writable.write(blob);
		} finally {
			await writable.close();
		}
	}
}

/** Ausweichlösung: Cache Storage; behält den Inhaltstyp des Bildes. */
export class CacheCoverStore implements CoverStore {
	static readonly CACHE = 'pf-covers';

	#url = (name: string) => `https://covers.invalid/${encodeURIComponent(name)}`;

	async get(name: string): Promise<Blob | undefined> {
		const cache = await caches.open(CacheCoverStore.CACHE);
		return (await cache.match(this.#url(name)))?.blob();
	}

	async put(name: string, blob: Blob): Promise<void> {
		const cache = await caches.open(CacheCoverStore.CACHE);
		await cache.put(
			this.#url(name),
			new Response(blob, { headers: { 'content-type': blob.type } })
		);
	}
}

export function createCoverStore(): CoverStore {
	if (OpfsCoverStore.supported()) return new OpfsCoverStore();
	if (typeof caches !== 'undefined') return new CacheCoverStore();
	return new MemoryCoverStore();
}
