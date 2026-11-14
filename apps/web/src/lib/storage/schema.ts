// Datensatztypen der IndexedDB 'reader' (plan.yaml: architecture.data_model.tables, T-105).
// Maßgeblich ist plan.yaml; Tabellen- und Feldnamen weichen nicht davon ab.
//
// Schlüsselkonvention (T-113): Alle Kennungen, die Inhalte bezeichnen, sind Schlüssel der Form
// "<Quelle>:<Kennung>" (sources/keys.ts), z. B. "kavita:1234". Zeitstempel sind Millisekunden seit 1970,
// sofern nicht "Utc" im Namen steht (dann ISO-8601-Text des Servers).
//
// Felder, die plan.yaml nicht nennt, sind als "Zusatzfeld" markiert: Sie sind nicht indiziert und
// brauchen deshalb keine Schema-Änderung.

import type { ContentKey } from '../sources/keys.ts';
import type { ContentFormat, LibraryKind, SourceCapabilities } from '../sources/types.ts';

export type { ContentKey } from '../sources/keys.ts';

export interface AuthRecord {
	id: 'default';
	/** Der Auth Key. Nur hier und im Header x-api-key, sonst nirgends (AGENTS.md). */
	authKey: string;
	username: string | null;
	kavitaVersion: string | null;
	/** ISO 8601 oder null, wenn der Key nicht abläuft. */
	keyExpiresAt: string | null;
	validatedAt: number;
}

export interface SourceRecord {
	id: string;
	kind: 'kavita' | 'opds';
	name: string;
	proxyPrefix: string;
	catalogPath: string;
	authKind: 'authkey' | 'basic' | 'none';
	credential: string | null;
	capabilities: SourceCapabilities;
	addedAt: number;
}

export interface CatalogCacheRecord {
	sourceId: string;
	url: string;
	feed: string;
	fetchedAt: number;
}

export interface SettingRecord {
	key: string;
	value: unknown;
}

export interface LibraryRecord {
	id: ContentKey;
	name: string;
	type: LibraryKind;
	fetchedAt: number;
}

export interface SeriesRecord {
	id: ContentKey;
	libraryId: ContentKey;
	name: string;
	format: ContentFormat;
	pages: number;
	pagesRead: number;
	/** Cache-Schlüssel des Covers (sources/types.ts: coverKey), null ohne Cover. */
	coverKey: string | null;
	fetchedAt: number;
	/** Zusatzfeld: Sortiername der Quelle. */
	sortName?: string;
}

export interface VolumeRecord {
	id: ContentKey;
	seriesId: ContentKey;
	number: number | null;
	name: string;
	fetchedAt: number;
}

export interface ChapterRecord {
	id: ContentKey;
	volumeId: ContentKey;
	seriesId: ContentKey;
	libraryId: ContentKey;
	number: string;
	title: string;
	pages: number;
	format: ContentFormat;
	fetchedAt: number;
	/** Zusatzfeld: Seiten, die laut Quelle gelesen sind (für Anzeige ohne lokalen Lesestand). */
	pagesRead?: number;
	/** Zusatzfeld: Reihenfolge innerhalb des Bandes. */
	sortOrder?: number;
	/** Zusatzfeld: Sonderkapitel. */
	isSpecial?: boolean;
}

export interface ReadingListRecord {
	id: ContentKey;
	title: string;
	summary: string;
	itemCount: number;
	promoted: boolean;
	coverKey: string | null;
	fetchedAt: number;
}

export interface ReadingListItemRecord {
	readingListId: ContentKey;
	/** Position in der Liste, ab 0. */
	order: number;
	itemId: string;
	chapterId: ContentKey;
	volumeId: ContentKey;
	seriesId: ContentKey;
	libraryId: ContentKey;
	seriesName: string;
	title: string;
	pagesTotal: number;
	/** Zusatzfeld: gelesene Seiten laut Quelle. */
	pagesRead?: number;
}

export type DownloadKind = ContentFormat;
export type DownloadState = 'queued' | 'running' | 'paused' | 'complete' | 'error';
export type DownloadOrigin = 'manual' | 'rule' | 'list' | 'ahead' | 'trip';

export interface DownloadRecord {
	chapterId: ContentKey;
	seriesId: ContentKey;
	volumeId: ContentKey;
	libraryId: ContentKey;
	kind: DownloadKind;
	state: DownloadState;
	unitsTotal: number;
	unitsDone: number;
	bytes: number;
	createdAt: number;
	completedAt: number | null;
	lastReadAt: number | null;
	pinned: boolean;
	origin: DownloadOrigin;
	error: string | null;
}

export interface PageRecord {
	chapterId: ContentKey;
	/** Nullbasiert. */
	page: number;
	/** OPFS-Pfad der Datei. */
	path: string;
	bytes: number;
	mime: string;
	width: number | null;
	height: number | null;
	isWide: boolean;
}

export interface EpubResourceRecord {
	chapterId: ContentKey;
	file: string;
	path: string;
	bytes: number;
	mime: string;
}

export interface ProgressRecord {
	chapterId: ContentKey;
	seriesId: ContentKey;
	volumeId: ContentKey;
	libraryId: ContentKey;
	pageNum: number;
	bookScrollId: string | null;
	updatedAtLocal: number;
	/** lastModifiedUtc des Servers beim letzten Abgleich (ISO 8601) oder null. */
	serverLastModifiedUtc: string | null;
	/** Lokale Änderung noch nicht an die Quelle gemeldet. */
	dirty: boolean;
}

export type OutboxKind =
	'progress' | 'mark-read' | 'bookmark' | 'unbookmark' | 'rating' | 'annotation';

export interface OutboxRecord {
	/** Vergibt Dexie (++id); beim Einfügen weglassen. */
	id?: number;
	kind: OutboxKind;
	chapterId: ContentKey;
	payload: unknown;
	createdAt: number;
	attempts: number;
	nextAttemptAt: number;
	lastError: string | null;
}

export type ReaderPrefsScope =
	'global' | `library:${string}` | `series:${string}` | `list:${string}`;

export interface ReaderPrefsRecord {
	scope: ReaderPrefsScope;
	prefs: Record<string, unknown>;
}

export interface DownloadRuleRecord {
	id?: number;
	/** Genau eines von beiden ist gesetzt. */
	seriesId?: ContentKey;
	readingListId?: ContentKey;
	keepNextUnread: number;
	deleteAfterRead: boolean;
	enabled: boolean;
}

export interface TranslationRecord {
	chapterId: ContentKey;
	page: number;
	targetLang: string;
	/** Wächst mit jeder übersetzten Blase. */
	blocks: unknown[];
	fullPage: boolean;
	provider: string;
	model: string;
	createdAt: number;
}

export interface GlossaryRecord {
	seriesId: ContentKey;
	targetLang: string;
	entries: { source: string; target: string }[];
	updatedAt: number;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogRecord {
	id?: number;
	ts: number;
	level: LogLevel;
	area: string;
	message: string;
	/** Strukturierte Angaben; enthält nie Auth Key, URLs mit Schlüssel oder Seiteninhalte. */
	context?: Record<string, unknown>;
}
