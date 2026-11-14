// Einstellungen: allgemeine Schlüssel/Werte, Leseeinstellungen je Geltungsbereich, Download-Regeln.

import type { ReaderDb } from '../db.ts';
import type { DownloadRuleRecord, ReaderPrefsRecord, ReaderPrefsScope } from '../schema.ts';

export function settingsRepo(db: ReaderDb) {
	return {
		async get<T = unknown>(key: string): Promise<T | undefined> {
			return (await db.settings.get(key))?.value as T | undefined;
		},
		async set(key: string, value: unknown): Promise<void> {
			await db.settings.put({ key, value });
		},
		async remove(key: string): Promise<void> {
			await db.settings.delete(key);
		},
		all: () => db.settings.toArray()
	};
}

export function readerPrefsRepo(db: ReaderDb) {
	return {
		get: (scope: ReaderPrefsScope) => db.readerPrefs.get(scope),
		put: (record: ReaderPrefsRecord) => db.readerPrefs.put(record),
		remove: (scope: ReaderPrefsScope) => db.readerPrefs.delete(scope),
		list: () => db.readerPrefs.toArray()
	};
}

export function downloadRulesRepo(db: ReaderDb) {
	return {
		list: () => db.downloadRules.toArray(),
		get: (id: number) => db.downloadRules.get(id),
		add: (rule: Omit<DownloadRuleRecord, 'id'>) => db.downloadRules.add(rule),
		update: (id: number, changes: Partial<DownloadRuleRecord>) =>
			db.downloadRules.update(id, changes),
		remove: (id: number) => db.downloadRules.delete(id),
		forSeries: (seriesId: string) =>
			db.downloadRules.filter((r) => r.seriesId === seriesId).toArray(),
		forReadingList: (readingListId: string) =>
			db.downloadRules.filter((r) => r.readingListId === readingListId).toArray()
	};
}
