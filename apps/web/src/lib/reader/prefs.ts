// Leseeinstellungen des Bild-Readers (T-206, FR-202, FR-204, FR-609).
//
// Gespeichert werden nur ausdrücklich gewählte Werte, je Geltungsbereich (readerPrefs: 'global',
// 'library:<Schlüssel>', 'series:<Schlüssel>'). Beim Laden gilt die Rangfolge
//   Vorgaben < Manga-Vorgabe (rechts nach links) < PDF-Vorgabe (Breite, Einzelseite; FR-402)
//   < global < Bibliothek < Serie < Leseliste.
// Gespeichert wird beim Ändern im Reader je Serie; so merkt sich der Reader Richtung und Versatz pro Serie.

import type { ContentFormat, LibraryKind } from '#lib/sources/types.ts';
import type { ReaderPrefsScope } from '#lib/storage/schema.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import { formatDefaultPrefs } from './formats.ts';
import type { TapZones } from './gestures.ts';
import type { PageLayout, ReadingDirection, SpreadOptions } from './spreads.ts';

export type FitMode = 'height' | 'width' | 'contain' | 'original';
/** 'auto' zeigt im Querformat Doppelseiten, im Hochformat einzelne Seiten. */
export type LayoutPref = 'single' | 'double' | 'auto' | 'scroll';

export interface ReaderPrefs {
	direction: ReadingDirection;
	layout: LayoutPref;
	fit: FitMode;
	/** Titelseite steht in der Doppelansicht allein. */
	coverAlone: boolean;
	/** Paarbildung der Doppelansicht um eine Seite verschoben (FR-609). */
	offset: boolean;
	tapZones: TapZones;
	/** "Immer eins voraus": nächstes Element automatisch laden (T-313, FR-314). */
	readAhead: boolean;
	/** Anteil des aktuellen Elements (0,5 bis 0,99), ab dem das nächste geladen wird. */
	readAheadAt: number;
}

export const DEFAULT_PREFS: ReaderPrefs = {
	direction: 'ltr',
	layout: 'auto',
	fit: 'contain',
	coverAlone: true,
	offset: false,
	tapZones: 'sides',
	readAhead: true,
	readAheadAt: 0.8
};

export const MIN_READ_AHEAD_AT = 0.5;
export const MAX_READ_AHEAD_AT = 0.99;

export const DIRECTIONS: readonly ReadingDirection[] = ['ltr', 'rtl', 'vertical', 'webtoon'];
export const LAYOUTS: readonly LayoutPref[] = ['single', 'double', 'auto', 'scroll'];
export const FIT_MODES: readonly FitMode[] = ['height', 'width', 'contain', 'original'];
export const TAP_ZONES: readonly TapZones[] = ['sides', 'l-shaped', 'off'];

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
	typeof value === 'string' && (allowed as readonly string[]).includes(value)
		? (value as T)
		: undefined;

/** Übernimmt aus einem gespeicherten Objekt nur gültige Werte; Unbekanntes und Fehlerhaftes entfällt. */
export function parsePrefs(raw: Record<string, unknown> | undefined): Partial<ReaderPrefs> {
	if (!raw) return {};
	const out: Partial<ReaderPrefs> = {};
	const direction = oneOf(DIRECTIONS, raw.direction);
	if (direction) out.direction = direction;
	const layout = oneOf(LAYOUTS, raw.layout);
	if (layout) out.layout = layout;
	const fit = oneOf(FIT_MODES, raw.fit);
	if (fit) out.fit = fit;
	const tapZones = oneOf(TAP_ZONES, raw.tapZones);
	if (tapZones) out.tapZones = tapZones;
	if (typeof raw.coverAlone === 'boolean') out.coverAlone = raw.coverAlone;
	if (typeof raw.offset === 'boolean') out.offset = raw.offset;
	if (typeof raw.readAhead === 'boolean') out.readAhead = raw.readAhead;
	if (
		typeof raw.readAheadAt === 'number' &&
		raw.readAheadAt >= MIN_READ_AHEAD_AT &&
		raw.readAheadAt <= MAX_READ_AHEAD_AT
	) {
		out.readAheadAt = raw.readAheadAt;
	}
	return out;
}

export interface PrefLayers {
	global?: Partial<ReaderPrefs>;
	library?: Partial<ReaderPrefs>;
	series?: Partial<ReaderPrefs>;
	/** Leseliste, in deren Kontext gelesen wird; gilt über der Serie (T-313). */
	list?: Partial<ReaderPrefs>;
}

/**
 * Wirksame Einstellungen aus den Ebenen, der Art der Bibliothek (Manga: rechts nach links) und dem
 * Format (PDF: Breite und Einzelseite, FR-402). Die Format-Voreinstellung gilt nur, solange für die
 * Serie (oder die Leseliste) nichts anderes gespeichert ist.
 */
export function resolvePrefs(
	layers: PrefLayers,
	libraryKind?: LibraryKind,
	format?: ContentFormat
): ReaderPrefs {
	const mangaDefault: Partial<ReaderPrefs> = libraryKind === 'manga' ? { direction: 'rtl' } : {};
	return {
		...DEFAULT_PREFS,
		...mangaDefault,
		...formatDefaultPrefs(format),
		...layers.global,
		...layers.library,
		...layers.series,
		...layers.list
	};
}

/** 'paged' blättert (PagedViewer), 'scroll' scrollt durchgehend (ScrollViewer). */
export type ViewMode =
	| {
			mode: 'paged';
			direction: Exclude<ReadingDirection, 'webtoon'>;
			layout: Exclude<PageLayout, 'scroll'>;
	  }
	| { mode: 'scroll'; direction: 'webtoon'; layout: 'scroll' };

/**
 * Anzeigeart aus den Einstellungen und der Ausrichtung: 'auto' wird im Querformat zu Doppelseiten.
 * Webtoon und Layout 'scroll' bedeuten dasselbe (durchgehendes Scrollen). Doppelseiten gibt es nur
 * bei links nach rechts und rechts nach links; vertikales Blättern zeigt immer einzelne Seiten.
 */
export function viewMode(prefs: ReaderPrefs, landscape: boolean): ViewMode {
	if (prefs.layout === 'scroll' || prefs.direction === 'webtoon') {
		return { mode: 'scroll', direction: 'webtoon', layout: 'scroll' };
	}
	const wantsDouble = prefs.layout === 'double' || (prefs.layout === 'auto' && landscape);
	const canDouble = prefs.direction === 'ltr' || prefs.direction === 'rtl';
	return {
		mode: 'paged',
		direction: prefs.direction,
		layout: wantsDouble && canDouble ? 'double' : 'single'
	};
}

/** Eingabe für den Seitenplan (T-201). */
export function spreadOptionsFor(prefs: ReaderPrefs, landscape: boolean): SpreadOptions {
	const view = viewMode(prefs, landscape);
	return {
		direction: view.direction,
		layout: view.layout,
		offset: prefs.offset,
		coverAlone: prefs.coverAlone
	};
}

// ---- Speicher ----------------------------------------------------------------------------------

export const globalScope = (): ReaderPrefsScope => 'global';
export const libraryScope = (libraryKey: string): ReaderPrefsScope => `library:${libraryKey}`;
export const seriesScope = (seriesKey: string): ReaderPrefsScope => `series:${seriesKey}`;
export const listScope = (listKey: string): ReaderPrefsScope => `list:${listKey}`;

export interface PrefsScopes {
	libraryKey: string;
	seriesKey: string;
	/** Gesetzt, wenn der Reader im Kontext einer Leseliste geöffnet wurde. */
	listKey?: string;
	libraryKind?: LibraryKind;
	/** Inhaltsart des Kapitels; bei 'pdf' greifen die PDF-Voreinstellungen (FR-402). */
	format?: ContentFormat;
}

type PrefsRepos = Pick<Repos, 'readerPrefs' | 'libraries'>;

/** Lädt die wirksamen Einstellungen für eine Serie. */
export async function loadPrefs(repos: PrefsRepos, scopes: PrefsScopes): Promise<ReaderPrefs> {
	const [global, library, series, list, libraryRecord] = await Promise.all([
		repos.readerPrefs.get(globalScope()),
		repos.readerPrefs.get(libraryScope(scopes.libraryKey)),
		repos.readerPrefs.get(seriesScope(scopes.seriesKey)),
		scopes.listKey ? repos.readerPrefs.get(listScope(scopes.listKey)) : undefined,
		scopes.libraryKind ? undefined : repos.libraries.get(scopes.libraryKey)
	]);
	return resolvePrefs(
		{
			global: parsePrefs(global?.prefs),
			library: parsePrefs(library?.prefs),
			series: parsePrefs(series?.prefs),
			list: parsePrefs(list?.prefs)
		},
		scopes.libraryKind ?? libraryRecord?.type,
		scopes.format
	);
}

/** Speichert Änderungen für die Serie (Ergänzung der schon dort gespeicherten Werte). */
export async function savePrefs(
	repos: Pick<Repos, 'readerPrefs'>,
	scope: ReaderPrefsScope,
	changes: Partial<ReaderPrefs>
): Promise<void> {
	const existing = await repos.readerPrefs.get(scope);
	await repos.readerPrefs.put({
		scope,
		prefs: { ...parsePrefs(existing?.prefs), ...changes }
	});
}
