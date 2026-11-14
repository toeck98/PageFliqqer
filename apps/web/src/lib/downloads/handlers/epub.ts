// EPUB-Handler der Download-Engine (T-507, FR-506, D-08, opfs_layout).
//
// Eine "Einheit" ist eine Buchseite. Ein Schritt lädt die Seite (A-30), schreibt sie mit lokalen
// Ressourcenverweisen (kein Host, kein Image-only-Schlüssel) nach epub/pages/{page}.html, ermittelt alle
// Ressourcen (src/href und url(...) in <style>) und lädt jede einmal über A-31 nach epub/res/{hash}
// (hash = SHA-1 des Ressourcennamens), samt Eintrag in epubResources.
//
// Reihenfolge je Schritt: Ressourcen zuerst, Seite zuletzt. So gilt eine Seite mit Eintrag und Datei als
// vollständig samt ihrer Ressourcen, und die seitengenaue Wiederaufnahme der Engine bleibt richtig.
//
// Eine Ressource, die mehrere Seiten nutzen, wird nur einmal geladen und gespeichert, auch wenn die
// Engine mehrere Seiten gleichzeitig bearbeitet (gemeinsame laufende Abrufe je Name). Die Bytes zählt
// der Schritt, der sie tatsächlich schreibt. Eine Ressource, die der Server nicht kennt (404), wird
// übersprungen und nicht erneut versucht; jeder andere Fehler wiederholt den Schritt (Engine).

import { guessMime, localizeBookHtml, resourceHash } from '#lib/epub/resources.ts';
import { NotFoundError } from '#lib/sources/errors.ts';
import { localIdOf } from '#lib/sources/keys.ts';
import { chapterPrefix, epubPagePath, epubResourcePath } from '#lib/storage/opfs-paths.ts';
import type { ChapterRecord } from '#lib/storage/schema.ts';
import type { UnitHandler } from '../handlers.ts';

export const epubHandler: UnitHandler = {
	kind: 'epub',

	async prepare(ctx, chapterKey, { signal }) {
		const info = await ctx.source.bookInfo(chapterKey, { signal });
		const known = await ctx.repos.chapters.get(chapterKey);
		const record: ChapterRecord = {
			number: '',
			...known,
			id: chapterKey,
			volumeId: info.volumeKey,
			seriesId: info.seriesKey,
			libraryId: info.libraryKey,
			title: known?.title || info.title,
			pages: info.pages,
			format: 'epub',
			fetchedAt: ctx.now()
		};
		await ctx.repos.chapters.putMany([record]);

		const [pageRows, resourceRows, files] = await Promise.all([
			ctx.repos.pages.byChapter(chapterKey),
			ctx.repos.epubResources.byChapter(chapterKey),
			ctx.storage.list(chapterPrefix(chapterKey))
		]);
		const onDisk = new Map(files.map((f) => [f.path, f.bytes]));

		// Eine Seite zählt nur mit Eintrag und Datei; Ressourcen ebenso (Datei in passender Größe).
		const havePages = new Map<number, number>();
		for (const row of pageRows) {
			if (row.page < info.pages && onDisk.get(row.path) === row.bytes) {
				havePages.set(row.page, row.bytes);
			}
		}
		const haveResources = new Set<string>();
		let resourceBytes = 0;
		for (const row of resourceRows) {
			if (onDisk.get(row.path) === row.bytes) {
				haveResources.add(row.file);
				resourceBytes += row.bytes;
			}
		}
		const missing: number[] = [];
		for (let page = 0; page < info.pages; page++) if (!havePages.has(page)) missing.push(page);
		let doneBytes = resourceBytes;
		for (const bytes of havePages.values()) doneBytes += bytes;

		const chapterId = localIdOf(chapterKey);
		/** Laufende Abrufe je Ressourcenname; Folgeseiten warten darauf, statt erneut zu laden. */
		const inFlight = new Map<string, Promise<number>>();
		/** Dem Server unbekannte Ressourcen: nicht erneut versuchen. */
		const absent = new Set<string>();

		/** Stellt sicher, dass die Ressource lokal liegt; gibt die selbst geschriebenen Byte zurück. */
		async function ensureResource(file: string, stepSignal: AbortSignal): Promise<number> {
			if (haveResources.has(file) || absent.has(file)) return 0;
			const running = inFlight.get(file);
			if (running) {
				await running;
				return 0;
			}
			const job = (async () => {
				let blob: Blob;
				try {
					blob = await ctx.source.fetchBookResource(chapterKey, file, { signal: stepSignal });
				} catch (error) {
					if (error instanceof NotFoundError) {
						absent.add(file);
						return 0;
					}
					throw error;
				}
				const mime = blob.type || guessMime(file);
				const typed = blob.type ? blob : new Blob([blob], { type: mime });
				const path = epubResourcePath(chapterKey, await resourceHash(file));
				const bytes = await ctx.storage.write(path, typed);
				await ctx.repos.epubResources.put({ chapterId: chapterKey, file, path, bytes, mime });
				haveResources.add(file);
				return bytes;
			})();
			inFlight.set(file, job);
			try {
				return await job;
			} finally {
				inFlight.delete(file);
			}
		}

		return {
			total: info.pages,
			done: havePages.size,
			doneBytes,
			missing,
			async run(page, { signal: stepSignal }) {
				const raw = await ctx.source.fetchBookPage(chapterKey, page, { signal: stepSignal });
				const { html, files: referenced } = localizeBookHtml(raw, chapterId);

				let bytes = 0;
				for (const file of referenced) bytes += await ensureResource(file, stepSignal);

				const path = epubPagePath(chapterKey, page);
				const blob = new Blob([html], { type: 'text/html' });
				const written = await ctx.storage.write(path, blob);
				await ctx.repos.pages.put({
					chapterId: chapterKey,
					page,
					path,
					bytes: written,
					mime: 'text/html',
					width: null,
					height: null,
					isWide: false
				});
				return bytes + written;
			}
		};
	}
};
