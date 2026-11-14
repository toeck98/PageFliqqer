// EPUB-Seiten und -Ressourcen laden: lokal zuerst, sonst über die Quelle (T-502, T-507, FR-501, FR-506).
//
// Ablauf für eine Buchseite (Reihenfolge ist sicherheitsrelevant, D-19):
//   1. HTML lokal lesen (OPFS, epubPagePath) oder über die Quelle holen (A-30).
//   2. Host und Image-only-Schlüssel entfernen, Ressourcen auf `epub-res:` umschreiben (idempotent,
//      auch für Gespeichertes).
//   3. BEREINIGEN (sanitize.ts). Erst danach wird irgendeine URL eingesetzt.
//   4. Die verbliebenen Ressourcen lokal lesen (epubResources + OPFS) oder über A-31 laden und als
//      Blob-URLs einsetzen, auch in <style> und style-Attributen.
//   5. Beim Seitenwechsel widerruft release() alle Blob-URLs (D-10).
//
// Alle Abhängigkeiten werden eingespeist (NFR-07); der Auth Key kommt hier nicht vor.

import { isAbortError } from '#lib/sources/errors.ts';
import { localIdOf, type ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import type { StorageClient } from '#lib/storage/client.ts';
import { epubPagePath } from '#lib/storage/opfs-paths.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import {
	collectLocalRefs,
	createBlobUrlScope,
	guessMime,
	localizeBookHtml,
	replaceLocalRefs,
	type BlobUrlScope,
	type ObjectUrlApi
} from './resources.ts';

/** Lokaler Speicher für EPUB-Inhalte; null heißt: nicht vorhanden. */
export interface EpubLocalStore {
	readPage(chapterKey: ContentKey, page: number): Promise<string | null>;
	readResource(chapterKey: ContentKey, file: string): Promise<Blob | null>;
}

/** Lokaler Speicher auf Basis von OPFS/IndexedDB-Ablage und epubResources (opfs_layout). */
export function createEpubLocalStore(
	storage: Pick<StorageClient, 'read'>,
	repos: Pick<Repos, 'epubResources'>
): EpubLocalStore {
	return {
		async readPage(chapterKey, page) {
			const blob = await storage.read(epubPagePath(chapterKey, page), 'text/html');
			return blob ? await blob.text() : null;
		},
		async readResource(chapterKey, file) {
			const record = await repos.epubResources.get(chapterKey, file);
			if (!record) return null;
			return storage.read(record.path, record.mime || guessMime(file));
		}
	};
}

export interface EpubFetchDeps {
	source: Pick<ContentSource, 'fetchBookPage' | 'fetchBookResource'>;
	local: EpubLocalStore;
	/** Bereinigung (createBrowserEpubSanitizer). Muss bei fehlendem DOM werfen, nie durchreichen. */
	sanitize(html: string): string;
	urls: ObjectUrlApi;
	/** Wie viele Ressourcen gleichzeitig geladen werden. Standard 4. */
	concurrency?: number;
}

export interface LoadedEpubPage {
	/** Bereinigtes HTML mit Blob-URLs; bereit für das Shadow DOM des Viewers. */
	html: string;
	/** Namen der Ressourcen, die nicht geladen werden konnten (Bild bleibt leer). */
	missing: string[];
	/** Widerruft alle Blob-URLs dieser Seite. Mehrfaches Aufrufen ist harmlos. */
	release(): void;
}

export interface LoadOptions {
	signal?: AbortSignal;
}

/** Führt `task` über `items` mit begrenzter Parallelität aus; bricht bei Abbruch ab. */
async function pool<T>(
	items: readonly T[],
	limit: number,
	signal: AbortSignal | undefined,
	task: (item: T) => Promise<void>
): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			signal?.throwIfAborted();
			await task(items[next++] as T);
		}
	};
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Lädt eine Buchseite zur Anzeige. Eine Ressource, die weder lokal noch über die Quelle kommt, wird
 * übersprungen (Eintrag in `missing`); der Abruf der Seite selbst und Abbruch lassen den Aufruf scheitern.
 */
export async function loadEpubPage(
	deps: EpubFetchDeps,
	chapterKey: ContentKey,
	page: number,
	options: LoadOptions = {}
): Promise<LoadedEpubPage> {
	const { signal } = options;
	signal?.throwIfAborted();
	const chapterId = localIdOf(chapterKey);

	const stored = await deps.local.readPage(chapterKey, page);
	signal?.throwIfAborted();
	const raw = stored ?? (await deps.source.fetchBookPage(chapterKey, page, { signal }));
	signal?.throwIfAborted();

	// Gespeichertes ist schon umgeschrieben; die Wiederholung ist billig und schützt vor Altbeständen.
	const { html: localized } = localizeBookHtml(raw, chapterId);
	const clean = deps.sanitize(localized);
	const files = collectLocalRefs(clean);

	const scope: BlobUrlScope = createBlobUrlScope(deps.urls);
	const resolved = new Map<string, string>();
	const missing: string[] = [];
	try {
		await pool(files, deps.concurrency ?? 4, signal, async (file) => {
			try {
				let blob = await deps.local.readResource(chapterKey, file);
				if (!blob) blob = await deps.source.fetchBookResource(chapterKey, file, { signal });
				const typed = blob.type ? blob : new Blob([blob], { type: guessMime(file) });
				const url = scope.add(typed);
				if (url) resolved.set(file, url);
			} catch (error) {
				if (signal?.aborted || isAbortError(error)) throw error;
				missing.push(file);
			}
		});
		signal?.throwIfAborted();
	} catch (error) {
		scope.revokeAll();
		throw error;
	}

	return {
		html: replaceLocalRefs(clean, (file) => resolved.get(file) ?? null),
		missing,
		release: () => scope.revokeAll()
	};
}
