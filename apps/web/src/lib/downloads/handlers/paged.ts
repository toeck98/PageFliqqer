// Gemeinsame Logik der seitenweisen Handler (Bilder und PDF, T-302, T-401, D-07).
//
// Beide Inhaltsarten laufen über A-16 (Beschreibung) und A-17 (Seitenbild) und speichern jede Seite
// unverändert. Sie unterscheiden sich nur in den Aufrufoptionen: PDFs brauchen extractPdf=true.

import { isWideSize } from '#lib/sources/opds-pages.ts';
import type { ContentFormat, PageDimension, PdfOptions } from '#lib/sources/types.ts';
import { chapterPrefix, pageOfPath, pagePath } from '#lib/storage/opfs-paths.ts';
import type { ChapterRecord } from '#lib/storage/schema.ts';
import type { UnitHandler } from '../handlers.ts';

export interface PagedHandlerConfig {
	kind: Extract<ContentFormat, 'image' | 'pdf'>;
	/** Wird an describeUnit und fetchPage durchgereicht (bei PDF: extractPdf=true). */
	callOptions: PdfOptions;
	/**
	 * Misst ein geladenes Seitenbild, wenn die Quelle keine Maße liefert (OPDS, T-906). Gemessen wird beim
	 * Herunterladen; breite Seiten erkennt der Handler am Seitenverhältnis. Ohne Messung bleiben die Maße leer.
	 */
	measure?: (blob: Blob) => Promise<{ width: number; height: number } | null>;
}

export function createPagedHandler({
	kind,
	callOptions,
	measure
}: PagedHandlerConfig): UnitHandler {
	return {
		kind,

		async prepare(ctx, chapterKey, { signal }) {
			const unit = await ctx.source.describeUnit(chapterKey, {
				includeDimensions: true,
				...callOptions,
				signal
			});
			const known = await ctx.repos.chapters.get(chapterKey);
			const record: ChapterRecord = {
				number: '',
				...known,
				id: chapterKey,
				volumeId: unit.volumeKey,
				seriesId: unit.seriesKey,
				libraryId: unit.libraryKey,
				title: known?.title || unit.title,
				pages: unit.pages,
				format: unit.format,
				fetchedAt: ctx.now()
			};
			await ctx.repos.chapters.putMany([record]);

			const dimensions = new Map<number, PageDimension>();
			for (const d of unit.dimensions ?? []) dimensions.set(d.page, d);

			// Eine Seite zählt nur, wenn Datenbankeintrag und Datei zusammen vorliegen.
			const [rows, files] = await Promise.all([
				ctx.repos.pages.byChapter(chapterKey),
				ctx.storage.list(chapterPrefix(chapterKey))
			]);
			const onDisk = new Set<number>();
			for (const file of files) {
				const page = pageOfPath(file.path);
				if (page !== null) onDisk.add(page);
			}
			const have = new Map<number, number>();
			for (const row of rows) {
				if (row.page < unit.pages && onDisk.has(row.page)) have.set(row.page, row.bytes);
			}
			const missing: number[] = [];
			for (let page = 0; page < unit.pages; page++) if (!have.has(page)) missing.push(page);
			let doneBytes = 0;
			for (const bytes of have.values()) doneBytes += bytes;

			return {
				total: unit.pages,
				done: have.size,
				doneBytes,
				missing,
				async run(page, { signal: stepSignal }) {
					const blob = await ctx.source.fetchPage(chapterKey, page, {
						...callOptions,
						signal: stepSignal
					});
					const path = pagePath(chapterKey, page);
					const bytes = await ctx.storage.write(path, blob);
					let size = dimensions.get(page);
					if (!size && measure) {
						const measured = await measure(blob).catch(() => null);
						if (measured && measured.width > 0 && measured.height > 0) {
							size = { page, ...measured, isWide: isWideSize(measured) };
						}
					}
					await ctx.repos.pages.put({
						chapterId: chapterKey,
						page,
						path,
						bytes,
						mime: blob.type || 'application/octet-stream',
						width: size ? size.width : null,
						height: size ? size.height : null,
						isWide: size?.isWide ?? false
					});
					return bytes;
				}
			};
		}
	};
}
