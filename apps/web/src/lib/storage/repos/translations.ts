// Übersetzungen und Glossare (Phase P7); die Tabellen entstehen schon in Schema 1.

import type { ReaderDb } from '../db.ts';
import type { GlossaryRecord, TranslationRecord } from '../schema.ts';

export function translationsRepo(db: ReaderDb) {
	return {
		get: (chapterId: string, page: number, targetLang: string) =>
			db.translations.get([chapterId, page, targetLang]),
		put: (record: TranslationRecord) => db.translations.put(record),
		byChapter: (chapterId: string) =>
			db.translations.where('chapterId').equals(chapterId).toArray(),
		removeChapter: (chapterId: string) =>
			db.translations.where('chapterId').equals(chapterId).delete()
	};
}

export function glossariesRepo(db: ReaderDb) {
	return {
		get: (seriesId: string, targetLang: string) => db.glossaries.get([seriesId, targetLang]),
		put: (record: GlossaryRecord) => db.glossaries.put(record),
		list: () => db.glossaries.toArray(),
		remove: (seriesId: string, targetLang: string) => db.glossaries.delete([seriesId, targetLang])
	};
}
