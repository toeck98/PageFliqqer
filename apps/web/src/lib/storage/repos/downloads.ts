// Downloads und die lokal gespeicherten Seiten und EPUB-Ressourcen. Die Dateien selbst liegen in OPFS;
// hier stehen nur Verzeichnis und Zustand (plan.yaml: data_model, opfs_layout).

import type { ReaderDb } from '../db.ts';
import type { DownloadRecord, DownloadState, EpubResourceRecord, PageRecord } from '../schema.ts';

export function downloadsRepo(db: ReaderDb) {
	return {
		get: (chapterId: string) => db.downloads.get(chapterId),
		getMany: (chapterIds: string[]) => db.downloads.bulkGet(chapterIds),
		put: (record: DownloadRecord) => db.downloads.put(record),
		update: (chapterId: string, changes: Partial<DownloadRecord>) =>
			db.downloads.update(chapterId, changes),
		list: () => db.downloads.toArray(),
		byState: (state: DownloadState) => db.downloads.where('state').equals(state).toArray(),
		bySeries: (seriesId: string) => db.downloads.where('seriesId').equals(seriesId).toArray(),
		/** Vollständig heruntergeladene Kapitel (Filter "nur heruntergeladen", Startseite). */
		complete: () => db.downloads.where('state').equals('complete').toArray(),
		async isComplete(chapterId: string): Promise<boolean> {
			return (await db.downloads.get(chapterId))?.state === 'complete';
		},
		/** Entfernt Eintrag und Seitenverzeichnis eines Kapitels; die OPFS-Dateien löscht der Aufrufer. */
		async remove(chapterId: string): Promise<void> {
			await db.transaction('rw', db.downloads, db.pages, db.epubResources, async () => {
				await db.downloads.delete(chapterId);
				await db.pages.where('chapterId').equals(chapterId).delete();
				await db.epubResources.where('chapterId').equals(chapterId).delete();
			});
		},
		/** Belegter Speicher aller Downloads in Byte. */
		async totalBytes(): Promise<number> {
			let sum = 0;
			await db.downloads.each((d) => {
				sum += d.bytes;
			});
			return sum;
		}
	};
}

export function pagesRepo(db: ReaderDb) {
	return {
		get: (chapterId: string, page: number) => db.pages.get([chapterId, page]),
		put: (record: PageRecord) => db.pages.put(record),
		putMany: (records: PageRecord[]) => db.pages.bulkPut(records),
		byChapter: (chapterId: string) => db.pages.where('chapterId').equals(chapterId).sortBy('page'),
		countByChapter: (chapterId: string) => db.pages.where('chapterId').equals(chapterId).count(),
		/** Alle Seiteneinträge (Integritätsprüfung). */
		all: () => db.pages.toArray(),
		removeMany: (keys: [string, number][]) => db.pages.bulkDelete(keys),
		/** Entfernt alle Seiteneinträge eines Kapitels. */
		removeChapter: (chapterId: string) => db.pages.where('chapterId').equals(chapterId).delete()
	};
}

export function epubResourcesRepo(db: ReaderDb) {
	return {
		get: (chapterId: string, file: string) => db.epubResources.get([chapterId, file]),
		put: (record: EpubResourceRecord) => db.epubResources.put(record),
		byChapter: (chapterId: string) =>
			db.epubResources.where('chapterId').equals(chapterId).toArray(),
		/** Alle EPUB-Ressourceneinträge (Integritätsprüfung). */
		all: () => db.epubResources.toArray(),
		removeMany: (keys: [string, string][]) => db.epubResources.bulkDelete(keys)
	};
}
