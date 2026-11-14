// Die Quellen-Schnittstelle ContentSource (D-20, T-113).
//
// Bibliothek, Reader, Download-Engine, Speicherverwaltung und Flug-Check sprechen ausschließlich
// mit dieser Schnittstelle. Alle Kennungen sind Schlüssel der Form "<Quelle>:<Kennung>" (keys.ts).
// Dieses Modul importiert nichts aus kavita-api; nur lib/sources/kavita.ts darf das (ESLint-Regel).

import type { ContentKey } from './keys.ts';

export type { ContentKey } from './keys.ts';

/** Art des lesbaren Inhalts; entspricht downloads.kind. */
export type ContentFormat = 'image' | 'pdf' | 'epub';

export type LibraryKind =
	'manga' | 'comic' | 'book' | 'image' | 'lightNovel' | 'comicVine' | 'other';

/** Was die Quelle kann; steuert, was die Oberfläche anbietet (D-20). */
export interface SourceCapabilities {
	/** Lesestand lesen und zurückschreiben. */
	progressSync: boolean;
	/** chapter-info liefert Seitenmaße und Breitseiten. */
	pageDimensions: boolean;
	/** Server-Suche. */
	search: boolean;
	/** Seiten einzeln als Bild abrufbar. */
	pageStreaming: boolean;
	/** Ganze Datei laden. */
	fileDownload: boolean;
	/** Leselisten (T-114). */
	readingLists: boolean;
	/** EPUB als aufbereitetes HTML samt Ressourcen (Book-API, D-08, T-502). */
	epub: boolean;
	/** Vorschaubilder einzelner Seiten (A-18, T-603). */
	thumbnails: boolean;
	/** Lesezeichen auf Seiten (A-25 bis A-27, T-603). */
	bookmarks: boolean;
	/** Gelesen-Status von Kapiteln, Bänden und Serien ändern (A-24, A-53 bis A-57, T-606). */
	markRead: boolean;
	/** Sammlungen und Merkliste (A-35, A-58, A-59, T-606). */
	collections: boolean;
}

export const NO_CAPABILITIES: SourceCapabilities = {
	progressSync: false,
	pageDimensions: false,
	search: false,
	pageStreaming: false,
	fileDownload: false,
	readingLists: false,
	epub: false,
	thumbnails: false,
	bookmarks: false,
	markRead: false,
	collections: false
};

/** Cover-Arten; zusammen mit dem Schlüssel ergibt sich der Cache-Schlüssel (coverKey). */
export type CoverArt = 'series' | 'volume' | 'chapter' | 'readinglist';

export interface CoverRef {
	art: CoverArt;
	key: ContentKey;
}

/** Cache-Schlüssel eines Covers, z. B. "series-kavita:12". */
export function coverKey(ref: CoverRef): string {
	return `${ref.art}-${ref.key}`;
}

export interface LibraryInfo {
	key: ContentKey;
	name: string;
	kind: LibraryKind;
}

export interface SeriesInfo {
	key: ContentKey;
	libraryKey: ContentKey;
	name: string;
	sortName?: string;
	format: ContentFormat;
	/** Gesamtzahl der Seiten (0, wenn unbekannt). */
	pages: number;
	pagesRead: number;
}

export interface VolumeInfo {
	key: ContentKey;
	seriesKey: ContentKey;
	/** Bandnummer; null bei Sonderbänden ohne Nummer. */
	number: number | null;
	name: string;
	chapters: ChapterInfo[];
}

export interface ChapterInfo {
	key: ContentKey;
	volumeKey: ContentKey;
	seriesKey: ContentKey;
	libraryKey: ContentKey;
	/** Kapitelnummer als Text ("12", "12.5"); leer bei Einzelbänden. */
	number: string;
	title: string;
	pages: number;
	pagesRead: number;
	format: ContentFormat;
	isSpecial: boolean;
	/** Position in der Anzeigereihenfolge innerhalb des Bandes. */
	sortOrder: number;
}

export interface SeriesDetail {
	series: SeriesInfo;
	volumes: VolumeInfo[];
	/** Kapitel ohne Band, Sonderkapitel und Ähnliches, in Anzeigereihenfolge. */
	looseChapters: ChapterInfo[];
}

export interface PageDimension {
	/** Nullbasiert. */
	page: number;
	width: number;
	height: number;
	isWide: boolean;
}

/** Beschreibung einer lesbaren Einheit (Kapitel, Band-Datei): Seitenzahl, Maße falls bekannt, Inhaltsart. */
export interface ReadableUnit {
	key: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	format: ContentFormat;
	pages: number;
	title: string;
	/** Nur gefüllt, wenn capabilities.pageDimensions und angefordert. */
	dimensions?: PageDimension[];
	/**
	 * Startwert aus der Quelle (OPDS: pse:lastRead, schon in eine nullbasierte Seite umgerechnet). Gilt nur,
	 * wenn weder ein lokaler Stand noch ein Serverstand vorliegt; null oder fehlend: kein Wert.
	 */
	lastReadPage?: number | null;
}

export interface SearchHit {
	seriesKey: ContentKey;
	libraryKey: ContentKey;
	name: string;
	libraryName: string;
	format: ContentFormat;
}

export interface ReadingListInfo {
	key: ContentKey;
	title: string;
	summary: string;
	itemCount: number;
	promoted: boolean;
}

export interface ReadingListEntry {
	readingListKey: ContentKey;
	/** Position in der Liste, ab 0. */
	order: number;
	/** Kennung des Eintrags in der Quelle (nicht des Kapitels). */
	itemId: string;
	chapterKey: ContentKey;
	volumeKey: ContentKey;
	seriesKey: ContentKey;
	libraryKey: ContentKey;
	seriesName: string;
	title: string;
	pagesTotal: number;
	pagesRead: number;
}

/** Lesestand einer Einheit, wie ihn die Quelle führt. */
export interface SourceProgress {
	chapterKey: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	/** Nullbasierte Seite. */
	pageNum: number;
	/** Nur EPUB: Anker (XPath) in der Seite. */
	bookScrollId?: string | null;
	/** Zeitstempel des Servers (ISO 8601, UTC); null, wenn die Quelle keinen liefert. */
	lastModifiedUtc: string | null;
}

/** Wofür eine Größenabschätzung gewünscht ist (A-32 bis A-34, A-42). */
export type SizeScope = 'chapter' | 'volume' | 'series' | 'readingList';

export type StepDirection = 'next' | 'prev';

export interface AdjacentChapterRequest {
	direction: StepDirection;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	chapterKey: ContentKey;
}

export interface AdjacentReadingListRequest {
	direction: StepDirection;
	readingListKey: ContentKey;
	chapterKey: ContentKey;
}

export interface PageRequest {
	pageNumber: number;
	pageSize: number;
}

export interface ResultPage<T> {
	items: T[];
	pageNumber: number;
	pageSize: number;
	totalItems: number;
	totalPages: number;
}

export interface CallOptions {
	signal?: AbortSignal;
}

/**
 * Zusatz für Aufrufe, die Seiten einer Einheit betreffen: PDF-Kapitel müssen mit extractPdf=true
 * abgefragt werden (D-07, A-16/A-17); Kavita zerlegt das PDF dann serverseitig in Seitenbilder.
 * Bei anderen Inhaltsarten bleibt der Wert wirkungslos.
 */
export interface PdfOptions {
	extractPdf?: boolean;
}

/** Beschreibung eines EPUBs (A-28). Eine "Seite" ist ein Abschnitt des Buchs, keine Druckseite. */
export interface BookInfo {
	key: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	title: string;
	/** Zahl der Buchseiten (nullbasiert adressiert). */
	pages: number;
}

/** Eintrag des Inhaltsverzeichnisses (A-29). */
export interface BookTocItem {
	title: string;
	/** Anker (Fragment ohne "#") innerhalb der Buchseite; null, wenn der Eintrag auf den Seitenanfang zeigt. */
	part: string | null;
	/** Nullbasierte Buchseite. */
	page: number;
	children: BookTocItem[];
}

/** Ergebnis der Verbindungsprüfung (Einrichtung, T-106). */
export interface SourceStatus {
	/** Version der Quelle, z. B. "0.9.1.4". */
	version: string | null;
	username: string | null;
	/** Ablauf des Auth Keys (ISO 8601) oder null, wenn er nicht abläuft. */
	keyExpiresAt: string | null;
}

/** Was als gelesen oder ungelesen markiert wird (FR-611). */
export type MarkReadScope = 'chapter' | 'volume' | 'series';

export interface MarkReadRequest {
	scope: MarkReadScope;
	/** Schlüssel des Kapitels, Bandes oder der Serie, je nach `scope`. */
	key: ContentKey;
	/** Serie, zu der das Ziel gehört (Kavita verlangt sie bei allen Aufrufen). */
	seriesKey: ContentKey;
	read: boolean;
}

/** Eine Seite eines Kapitels, die als Lesezeichen gespeichert ist (FR-605). */
export interface BookmarkRef {
	chapterKey: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	/** Nullbasierte Seite. */
	page: number;
}

export interface CollectionInfo {
	key: ContentKey;
	title: string;
	summary: string;
	itemCount: number;
	promoted: boolean;
}

export interface ContentSource {
	/** Quellenkennung, Teil jedes Schlüssels (z. B. "kavita"). */
	readonly id: string;
	readonly kind: 'kavita' | 'opds';
	readonly name: string;
	readonly capabilities: SourceCapabilities;

	/** Prüft Erreichbarkeit und Zugangsdaten und liest Version, Benutzer und Ablaufdatum. */
	status(options?: CallOptions): Promise<SourceStatus>;

	libraries(options?: CallOptions): Promise<LibraryInfo[]>;
	series(
		request: PageRequest & { libraryKey?: ContentKey } & CallOptions
	): Promise<ResultPage<SeriesInfo>>;
	/** "Weiterlesen". */
	onDeck(
		request: PageRequest & { libraryKey?: ContentKey } & CallOptions
	): Promise<ResultPage<SeriesInfo>>;
	recentlyAdded(request: PageRequest & CallOptions): Promise<ResultPage<SeriesInfo>>;
	seriesDetail(seriesKey: ContentKey, options?: CallOptions): Promise<SeriesDetail>;
	/** Nur wenn capabilities.search. */
	search(query: string, options?: CallOptions): Promise<SearchHit[]>;

	cover(ref: CoverRef, options?: CallOptions): Promise<Blob>;

	/** Beschreibt eine lesbare Einheit. */
	describeUnit(
		chapterKey: ContentKey,
		options?: CallOptions & PdfOptions & { includeDimensions?: boolean }
	): Promise<ReadableUnit>;
	/** Holt eine Seite (nullbasiert) unverändert, wie die Quelle sie liefert. */
	fetchPage(
		chapterKey: ContentKey,
		page: number,
		options?: CallOptions & PdfOptions
	): Promise<Blob>;

	/** EPUB: Titel und Seitenzahl (A-28). Nur wenn capabilities.epub. */
	bookInfo(chapterKey: ContentKey, options?: CallOptions): Promise<BookInfo>;
	/** EPUB: Inhaltsverzeichnis (A-29). Nur wenn capabilities.epub. */
	bookChapters(chapterKey: ContentKey, options?: CallOptions): Promise<BookTocItem[]>;
	/**
	 * EPUB: eine Buchseite (nullbasiert) als rohes, unbereinigtes HTML, wie die Quelle es liefert (A-30).
	 * Bei Kavita enthält es Host und Image-only-Schlüssel in den Ressourcen-URLs; Aufrufer verarbeiten es
	 * nur über lib/epub/ (Umschreiben, Bereinigen). Nur wenn capabilities.epub.
	 */
	fetchBookPage(chapterKey: ContentKey, page: number, options?: CallOptions): Promise<string>;
	/**
	 * EPUB: eine Ressource (Bild, Schrift, Stylesheet) anhand ihres Dateinamens im Buch (A-31). Der
	 * Auth Key geht nur im Header. Nur wenn capabilities.epub.
	 */
	fetchBookResource(chapterKey: ContentKey, file: string, options?: CallOptions): Promise<Blob>;

	/**
	 * Geschätzte Größe in Byte (A-32 bis A-34, A-42) oder null, wenn die Quelle keine Schätzung kennt.
	 * Nur eine Orientierung (FR-308); die tatsächliche Größe kann abweichen.
	 */
	estimateSize(scope: SizeScope, key: ContentKey, options?: CallOptions): Promise<number | null>;

	/** Nur wenn capabilities.progressSync. */
	getProgress(chapterKey: ContentKey, options?: CallOptions): Promise<SourceProgress>;
	saveProgress(progress: SourceProgress, options?: CallOptions): Promise<void>;

	/**
	 * "Weiterlesen" einer Serie (A-21): das Kapitel, bei dem es weitergeht, oder null, wenn die Serie
	 * keins hat. Nur wenn capabilities.progressSync.
	 */
	continuePoint(seriesKey: ContentKey, options?: CallOptions): Promise<ContentKey | null>;
	/**
	 * Nächstes oder vorheriges Kapitel der Serie (A-22, A-23); null am Rand. Die Quelle bildet
	 * "keins" (bei Kavita Werte kleiner oder gleich 0) auf null ab.
	 */
	adjacentChapter(request: AdjacentChapterRequest & CallOptions): Promise<ContentKey | null>;

	/** Nur wenn capabilities.readingLists. */
	readingLists(request: PageRequest & CallOptions): Promise<ResultPage<ReadingListInfo>>;
	/** Nächster oder vorheriger Eintrag einer Leseliste (A-39, A-40); null am Rand. */
	adjacentReadingListChapter(
		request: AdjacentReadingListRequest & CallOptions
	): Promise<ContentKey | null>;
	readingList(readingListKey: ContentKey, options?: CallOptions): Promise<ReadingListInfo>;
	readingListItems(readingListKey: ContentKey, options?: CallOptions): Promise<ReadingListEntry[]>;

	// ---- Komfortfunktionen (P6); jeweils nur mit der zugehörigen Fähigkeit vorhanden ------------

	/** Vorschaubild einer Seite (nullbasiert, A-18). Nur wenn capabilities.thumbnails. */
	thumbnail?(chapterKey: ContentKey, page: number, options?: CallOptions): Promise<Blob>;
	/** Gelesen-Status ändern (A-24, A-53 bis A-57). Nur wenn capabilities.markRead. */
	markRead?(request: MarkReadRequest, options?: CallOptions): Promise<void>;
	/** Lesezeichen setzen (A-25). Nur wenn capabilities.bookmarks. */
	bookmark?(ref: BookmarkRef, options?: CallOptions): Promise<void>;
	/** Lesezeichen entfernen (A-26). Nur wenn capabilities.bookmarks. */
	unbookmark?(ref: BookmarkRef, options?: CallOptions): Promise<void>;
	/** Lesezeichen eines Kapitels (A-27). Nur wenn capabilities.bookmarks. */
	chapterBookmarks?(chapterKey: ContentKey, options?: CallOptions): Promise<BookmarkRef[]>;
	/** Sammlungen des Nutzers (A-35). Nur wenn capabilities.collections. */
	collections?(options?: CallOptions): Promise<CollectionInfo[]>;
	/** Serien einer Sammlung (A-58). Nur wenn capabilities.collections. */
	collectionSeries?(
		collectionKey: ContentKey,
		request: PageRequest & CallOptions
	): Promise<ResultPage<SeriesInfo>>;
	/** Merkliste "Want to read" (A-59). Nur wenn capabilities.collections. */
	wantToRead?(request: PageRequest & CallOptions): Promise<ResultPage<SeriesInfo>>;
}

/** Wird geworfen, wenn eine Quelle eine Fähigkeit nicht hat, die der Aufrufer ohne Prüfung nutzt. */
export class UnsupportedError extends Error {
	readonly capability: keyof SourceCapabilities;
	constructor(capability: keyof SourceCapabilities, sourceId: string) {
		super(`Quelle "${sourceId}" unterstützt "${capability}" nicht`);
		this.name = 'UnsupportedError';
		this.capability = capability;
	}
}

/** Hilfe für Aufrufer, die eine Fähigkeit ohne vorherige Prüfung voraussetzen. */
export function requireCapability(
	source: ContentSource,
	capability: keyof SourceCapabilities
): void {
	if (!source.capabilities[capability]) throw new UnsupportedError(capability, source.id);
}
