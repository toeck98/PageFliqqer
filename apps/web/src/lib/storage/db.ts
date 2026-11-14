// Dexie-Datenbank 'reader' mit Migrationsrahmen (plan.yaml: architecture.data_model, T-105).
//
// Schema-Version 1 ist der Stand laut plan.yaml. Jede spätere Änderung ist ein neuer Eintrag in
// MIGRATIONS mit höherer Versionsnummer (Indizes ändern, Daten umformen); bestehende Einträge
// werden nie verändert. Schlüsselsyntax: "&" weglassen = Primärschlüssel steht vorn,
// "++id" = automatisch hochgezählt, "[a+b]" = zusammengesetzt.

import Dexie, { type DexieOptions, type Table, type Transaction } from 'dexie';
import type {
	AuthRecord,
	CatalogCacheRecord,
	ChapterRecord,
	DownloadRecord,
	DownloadRuleRecord,
	EpubResourceRecord,
	GlossaryRecord,
	LibraryRecord,
	LogRecord,
	OutboxRecord,
	PageRecord,
	ProgressRecord,
	ReaderPrefsRecord,
	ReadingListItemRecord,
	ReadingListRecord,
	SeriesRecord,
	SettingRecord,
	SourceRecord,
	TranslationRecord,
	VolumeRecord
} from './schema.ts';

export const DB_NAME = 'reader';

/** Tabellen und ihre Schlüssel/Indizes, Version 1. Reihenfolge wie in plan.yaml. */
export const SCHEMA_V1 = {
	auth: 'id',
	sources: 'id',
	catalogCache: '[sourceId+url], sourceId',
	settings: 'key',
	libraries: 'id',
	series: 'id, libraryId, name',
	volumes: 'id, seriesId',
	chapters: 'id, volumeId, seriesId',
	readingLists: 'id',
	readingListItems: '[readingListId+order], readingListId, chapterId',
	downloads: 'chapterId, state, seriesId',
	pages: '[chapterId+page], chapterId',
	epubResources: '[chapterId+file], chapterId',
	progress: 'chapterId',
	outbox: '++id, kind, chapterId, nextAttemptAt',
	readerPrefs: 'scope',
	downloadRules: '++id',
	translations: '[chapterId+page+targetLang], chapterId',
	glossaries: '[seriesId+targetLang]',
	log: '++id, ts'
} as const;

export type TableName = keyof typeof SCHEMA_V1;

export interface Migration {
	/** Aufsteigend, ohne Lücke ab 1. */
	version: number;
	/** Nur geänderte oder neue Tabellen; null löscht eine Tabelle. */
	stores: Partial<Record<TableName, string | null>> | Record<string, string | null>;
	/** Formt vorhandene Daten um. Läuft in derselben Transaktion wie die Schema-Änderung. */
	upgrade?: (tx: Transaction) => void | Promise<void>;
}

export const MIGRATIONS: readonly Migration[] = [{ version: 1, stores: SCHEMA_V1 }];

export class ReaderDb extends Dexie {
	declare auth: Table<AuthRecord, AuthRecord['id']>;
	declare sources: Table<SourceRecord, string>;
	declare catalogCache: Table<CatalogCacheRecord, [string, string]>;
	declare settings: Table<SettingRecord, string>;
	declare libraries: Table<LibraryRecord, string>;
	declare series: Table<SeriesRecord, string>;
	declare volumes: Table<VolumeRecord, string>;
	declare chapters: Table<ChapterRecord, string>;
	declare readingLists: Table<ReadingListRecord, string>;
	declare readingListItems: Table<ReadingListItemRecord, [string, number]>;
	declare downloads: Table<DownloadRecord, string>;
	declare pages: Table<PageRecord, [string, number]>;
	declare epubResources: Table<EpubResourceRecord, [string, string]>;
	declare progress: Table<ProgressRecord, string>;
	declare outbox: Table<OutboxRecord, number>;
	declare readerPrefs: Table<ReaderPrefsRecord, string>;
	declare downloadRules: Table<DownloadRuleRecord, number>;
	declare translations: Table<TranslationRecord, [string, number, string]>;
	declare glossaries: Table<GlossaryRecord, [string, string]>;
	declare log: Table<LogRecord, number>;

	constructor(
		name: string = DB_NAME,
		migrations: readonly Migration[] = MIGRATIONS,
		options?: DexieOptions
	) {
		super(name, options);
		assertMigrations(migrations);
		for (const migration of migrations) {
			const version = this.version(migration.version).stores(migration.stores);
			if (migration.upgrade) version.upgrade(migration.upgrade);
		}
	}
}

/** Prüft die Reihenfolge der Migrationen früh und mit klarer Meldung (reine Funktion). */
export function assertMigrations(migrations: readonly Migration[]): void {
	if (migrations.length === 0) throw new Error('Mindestens die Migration auf Version 1 fehlt');
	migrations.forEach((m, index) => {
		if (m.version !== index + 1) {
			throw new Error(
				`Migration ${index + 1} hat die Version ${m.version}; erwartet wird eine lückenlose Folge ab 1`
			);
		}
	});
}

let shared: ReaderDb | undefined;

/** Die Datenbank der App (eine Instanz je Seite). In Tests stattdessen new ReaderDb(eigenerName, …) nutzen. */
export function getDb(): ReaderDb {
	shared ??= new ReaderDb();
	return shared;
}

/** Nur für Tests und "Alle Daten löschen": schließt und vergisst die gemeinsame Instanz. */
export function resetSharedDb(): void {
	shared?.close();
	shared = undefined;
}
