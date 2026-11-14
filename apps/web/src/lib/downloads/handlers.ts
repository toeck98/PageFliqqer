// Handler der Download-Engine je Inhaltsart (T-302, F-02).
//
// Ein Kapitel ist eine Einheit aus einzelnen Arbeitsschritten (bei Bildern: Seiten). Der Handler
// beschreibt die Einheit, bestimmt, was noch fehlt, und holt einen Schritt. Die Engine kümmert sich um
// Warteschlange, Parallelität, Wiederholung, Pause und Anhalten. 'image' gibt es jetzt; 'pdf' (P4, extractPdf
// über A-16/A-17) und 'epub' (P5, Seiten und Ressourcen) kommen als weitere Handler hinzu.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentFormat, ContentSource, PageDimension } from '#lib/sources/types.ts';
import type { StorageClient } from '#lib/storage/client.ts';
import { chapterPrefix, pageOfPath, pagePath } from '#lib/storage/opfs-paths.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { ChapterRecord } from '#lib/storage/schema.ts';

export interface HandlerContext {
	source: ContentSource;
	storage: StorageClient;
	repos: Pick<Repos, 'chapters' | 'pages' | 'downloads'>;
	now(): number;
}

/** Das Ergebnis von prepare: was zu tun ist und wie ein Schritt geht. */
export interface PreparedUnit {
	/** Zahl der Schritte insgesamt (bei Bildern: Seiten). */
	total: number;
	/** Schritte, die schon lokal und unversehrt vorliegen. */
	done: number;
	/** Byte der schon vorhandenen Schritte. */
	doneBytes: number;
	/** Noch fehlende Schritte in der Reihenfolge, in der sie geladen werden. */
	missing: number[];
	/** Holt und speichert einen Schritt; gibt die geschriebenen Byte zurück. */
	run(step: number, options: { signal: AbortSignal }): Promise<number>;
}

export interface UnitHandler {
	readonly kind: ContentFormat;
	/**
	 * Lädt die Beschreibung der Einheit (A-16), legt Kapitel- und Seitenmetadaten lokal an und stellt fest,
	 * was bereits vorhanden ist (seitengenaue Wiederaufnahme).
	 */
	prepare(
		ctx: HandlerContext,
		chapterKey: ContentKey,
		options: { signal: AbortSignal }
	): Promise<PreparedUnit>;
}

/** Bild-Handler: Seiten werden einzeln über A-17 geholt und unverändert gespeichert. */
export const imageHandler: UnitHandler = {
	kind: 'image',

	async prepare(ctx, chapterKey, { signal }) {
		const unit = await ctx.source.describeUnit(chapterKey, { includeDimensions: true, signal });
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
				const blob = await ctx.source.fetchPage(chapterKey, page, { signal: stepSignal });
				const path = pagePath(chapterKey, page);
				const bytes = await ctx.storage.write(path, blob);
				const size = dimensions.get(page);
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

export type HandlerMap = Partial<Record<ContentFormat, UnitHandler>>;

export const DEFAULT_HANDLERS: HandlerMap = { image: imageHandler };
