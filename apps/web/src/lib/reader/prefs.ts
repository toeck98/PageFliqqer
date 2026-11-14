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
/** Hintergrund hinter den Seiten (FR-606). */
export type BackgroundPref = 'black' | 'dark' | 'gray' | 'paper' | 'white';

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
	/** Helligkeit der Seiten: 1 = unverändert, darunter wird abgedunkelt (FR-606). */
	brightness: number;
	/** Stärke des Sepia-Tons: 0 = aus (FR-606). */
	sepia: number;
	background: BackgroundPref;
	/** Display im Reader wach halten (FR-607). */
	keepAwake: boolean;
	/** Breite Seiten im Hochformat in zwei Hälften teilen (FR-609). */
	splitWide: boolean;
}

export const DEFAULT_PREFS: ReaderPrefs = {
	direction: 'ltr',
	layout: 'auto',
	fit: 'contain',
	coverAlone: true,
	offset: false,
	tapZones: 'sides',
	readAhead: true,
	readAheadAt: 0.8,
	brightness: 1,
	sepia: 0,
	background: 'black',
	keepAwake: false,
	splitWide: false
};

export const MIN_READ_AHEAD_AT = 0.5;
export const MAX_READ_AHEAD_AT = 0.99;
/** Untergrenze der Helligkeit: darunter wäre die Seite nicht mehr lesbar. */
export const MIN_BRIGHTNESS = 0.2;
export const MAX_SEPIA = 0.9;
export const BACKGROUNDS: readonly BackgroundPref[] = ['black', 'dark', 'gray', 'paper', 'white'];

/**
 * Einstellungen, die zum Gerät und zur Umgebung gehören (Licht, Akku), nicht zur Serie: Sie gelten überall
 * und werden im globalen Bereich gespeichert, alles andere je Serie (FR-601, FR-606, FR-607).
 */
export const DEVICE_PREF_KEYS = ['brightness', 'sepia', 'background', 'keepAwake'] as const;

/** Teilt Änderungen in Geräte-Einstellungen (global) und Serien-Einstellungen. */
export function splitChanges(changes: Partial<ReaderPrefs>): {
	device: Partial<ReaderPrefs>;
	series: Partial<ReaderPrefs>;
} {
	const device: Record<string, unknown> = {};
	const series: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(changes)) {
		((DEVICE_PREF_KEYS as readonly string[]).includes(key) ? device : series)[key] = value;
	}
	return { device: device as Partial<ReaderPrefs>, series: series as Partial<ReaderPrefs> };
}

/** CSS-Hintergrundfarbe zu einer Wahl. */
export const BACKGROUND_COLORS: Record<BackgroundPref, string> = {
	black: '#000000',
	dark: '#1c1c1e',
	gray: '#6b6b6b',
	paper: '#f3ead7',
	white: '#ffffff'
};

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
	const background = oneOf(BACKGROUNDS, raw.background);
	if (background) out.background = background;
	if (typeof raw.coverAlone === 'boolean') out.coverAlone = raw.coverAlone;
	if (typeof raw.offset === 'boolean') out.offset = raw.offset;
	if (typeof raw.readAhead === 'boolean') out.readAhead = raw.readAhead;
	if (typeof raw.keepAwake === 'boolean') out.keepAwake = raw.keepAwake;
	if (typeof raw.splitWide === 'boolean') out.splitWide = raw.splitWide;
	if (
		typeof raw.brightness === 'number' &&
		raw.brightness >= MIN_BRIGHTNESS &&
		raw.brightness <= 1
	) {
		out.brightness = raw.brightness;
	}
	if (typeof raw.sepia === 'number' && raw.sepia >= 0 && raw.sepia <= MAX_SEPIA) {
		out.sepia = raw.sepia;
	}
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

/**
 * Speichert Änderungen aus dem Reader: Geräte-Einstellungen (Helligkeit, Sepia, Hintergrund, Wach halten)
 * global, alles andere im angegebenen Bereich (üblicherweise die Serie, FR-601).
 */
export async function saveReaderChanges(
	repos: Pick<Repos, 'readerPrefs'>,
	scope: ReaderPrefsScope,
	changes: Partial<ReaderPrefs>
): Promise<void> {
	const { device, series } = splitChanges(changes);
	if (Object.keys(device).length > 0) await savePrefs(repos, globalScope(), device);
	if (Object.keys(series).length > 0) await savePrefs(repos, scope, series);
}

/**
 * "Als Standard für diese Bibliothek übernehmen" (FR-601): Die für die Serie ausdrücklich gespeicherten
 * Werte werden in den Bereich der Bibliothek geschrieben und gelten damit für alle Serien, die selbst
 * nichts anderes gespeichert haben. Gibt die übernommenen Schlüssel zurück (leer: nichts zu übernehmen).
 */
export async function promoteSeriesToLibrary(
	repos: Pick<Repos, 'readerPrefs'>,
	seriesKey: string,
	libraryKey: string
): Promise<(keyof ReaderPrefs)[]> {
	const stored = parsePrefs((await repos.readerPrefs.get(seriesScope(seriesKey)))?.prefs);
	const promoted = (Object.keys(stored) as (keyof ReaderPrefs)[]).filter(
		// Geräte-Einstellungen sind schon global; eine Serie speichert sie nicht.
		(key) => !(DEVICE_PREF_KEYS as readonly string[]).includes(key)
	);
	if (promoted.length === 0) return [];
	const changes: Record<string, unknown> = {};
	for (const key of promoted) changes[key] = stored[key];
	await savePrefs(repos, libraryScope(libraryKey), changes as Partial<ReaderPrefs>);
	return promoted;
}

/** Verwirft die Serien-Einstellungen: Die Serie folgt wieder der Bibliothek (und global). */
export async function resetSeriesPrefs(
	repos: Pick<Repos, 'readerPrefs'>,
	seriesKey: string
): Promise<void> {
	await repos.readerPrefs.remove(seriesScope(seriesKey));
}

/** Welche Ebene den Wert einer Einstellung liefert (für die Anzeige "kommt von der Bibliothek"). */
export type PrefSource = 'default' | 'global' | 'library' | 'series' | 'list';

export function prefSource(layers: PrefLayers, key: keyof ReaderPrefs): PrefSource {
	if (layers.list && key in layers.list) return 'list';
	if (layers.series && key in layers.series) return 'series';
	if (layers.library && key in layers.library) return 'library';
	if (layers.global && key in layers.global) return 'global';
	return 'default';
}
