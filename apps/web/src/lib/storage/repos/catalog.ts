// Metadaten-Spiegel für die Offline-Navigation: Bibliotheken, Serien, Bände, Kapitel, Leselisten (FR-106).
// Schreibfunktionen ersetzen ganze Mengen in einer Transaktion, damit der Spiegel nie halb aktualisiert ist.

import type { ReaderDb } from '../db.ts';
import type {
	CatalogCacheRecord,
	ChapterRecord,
	LibraryRecord,
	ReadingListItemRecord,
	ReadingListRecord,
	SeriesRecord,
	VolumeRecord
} from '../schema.ts';

export function librariesRepo(db: ReaderDb) {
	return {
		// Nach Name sortiert; plan.yaml sieht keinen Index auf libraries.name vor (wenige Einträge).
		list: async () => (await db.libraries.toArray()).sort((a, b) => a.name.localeCompare(b.name)),
		get: (id: string) => db.libraries.get(id),
		/** Ersetzt alle Bibliotheken einer Quelle ("<Quelle>:" als Präfix) durch den neuen Stand. */
		async replaceForSource(sourceId: string, records: LibraryRecord[]): Promise<void> {
			await db.transaction('rw', db.libraries, async () => {
				await db.libraries.where('id').startsWith(`${sourceId}:`).delete();
				await db.libraries.bulkPut(records);
			});
		}
	};
}

export function seriesRepo(db: ReaderDb) {
	return {
		get: (id: string) => db.series.get(id),
		getMany: (ids: string[]) => db.series.bulkGet(ids),
		byLibrary: (libraryId: string) => db.series.where('libraryId').equals(libraryId).sortBy('name'),
		putMany: (records: SeriesRecord[]) => db.series.bulkPut(records),
		update: (id: string, changes: Partial<SeriesRecord>) => db.series.update(id, changes),
		/** Suche über den lokalen Spiegel (FR-105 offline): Teilzeichenfolge, Groß-/Kleinschreibung egal. */
		async searchByName(text: string, limit = 50): Promise<SeriesRecord[]> {
			const needle = text.trim().toLocaleLowerCase();
			if (!needle) return [];
			return db.series
				.filter((s) => s.name.toLocaleLowerCase().includes(needle))
				.limit(limit)
				.toArray();
		},
		count: () => db.series.count(),
		remove: (id: string) => db.series.delete(id)
	};
}

export function volumesRepo(db: ReaderDb) {
	return {
		get: (id: string) => db.volumes.get(id),
		bySeries: (seriesId: string) => db.volumes.where('seriesId').equals(seriesId).toArray(),
		/** Ersetzt Bände und Kapitel einer Serie atomar (Kapitel, die die Quelle nicht mehr kennt, verschwinden). */
		async replaceForSeries(
			seriesId: string,
			volumes: VolumeRecord[],
			chapters: ChapterRecord[]
		): Promise<void> {
			await db.transaction('rw', db.volumes, db.chapters, async () => {
				await db.volumes.where('seriesId').equals(seriesId).delete();
				await db.chapters.where('seriesId').equals(seriesId).delete();
				await db.volumes.bulkPut(volumes);
				await db.chapters.bulkPut(chapters);
			});
		}
	};
}

export function chaptersRepo(db: ReaderDb) {
	return {
		get: (id: string) => db.chapters.get(id),
		getMany: (ids: string[]) => db.chapters.bulkGet(ids),
		bySeries: (seriesId: string) => db.chapters.where('seriesId').equals(seriesId).toArray(),
		byVolume: (volumeId: string) => db.chapters.where('volumeId').equals(volumeId).toArray(),
		putMany: (records: ChapterRecord[]) => db.chapters.bulkPut(records)
	};
}

export function readingListsRepo(db: ReaderDb) {
	return {
		list: () => db.readingLists.toArray(),
		get: (id: string) => db.readingLists.get(id),
		items: (readingListId: string) =>
			db.readingListItems.where('readingListId').equals(readingListId).sortBy('order'),
		itemsForChapter: (chapterId: string) =>
			db.readingListItems.where('chapterId').equals(chapterId).toArray(),
		putLists: (records: ReadingListRecord[]) => db.readingLists.bulkPut(records),
		/** Setzt die gelesenen Seiten eines Kapitels in allen Listen, in denen es steht (Gelesen-Status, T-606). */
		async setPagesRead(chapterId: string, pagesRead: number): Promise<void> {
			await db.readingListItems.where('chapterId').equals(chapterId).modify({ pagesRead });
		},
		/** Ersetzt die Einträge einer Liste atomar. */
		async replaceItems(readingListId: string, items: ReadingListItemRecord[]): Promise<void> {
			await db.transaction('rw', db.readingListItems, async () => {
				await db.readingListItems.where('readingListId').equals(readingListId).delete();
				await db.readingListItems.bulkPut(items);
			});
		},
		/** Entfernt Listen einer Quelle, die nicht mehr in `keepIds` stehen, samt Einträgen. */
		async prune(sourceId: string, keepIds: ReadonlySet<string>): Promise<void> {
			await db.transaction('rw', db.readingLists, db.readingListItems, async () => {
				const all = await db.readingLists.where('id').startsWith(`${sourceId}:`).primaryKeys();
				const stale = all.filter((id) => !keepIds.has(id));
				await db.readingLists.bulkDelete(stale);
				await db.readingListItems.where('readingListId').anyOf(stale).delete();
			});
		}
	};
}

export function catalogCacheRepo(db: ReaderDb) {
	return {
		get: (sourceId: string, url: string) => db.catalogCache.get([sourceId, url]),
		put: (record: CatalogCacheRecord) => db.catalogCache.put(record),
		clear: (sourceId: string) => db.catalogCache.where('sourceId').equals(sourceId).delete()
	};
}
