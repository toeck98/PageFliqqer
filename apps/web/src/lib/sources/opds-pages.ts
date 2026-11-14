// Lesen und Herunterladen über Page Streaming (T-906, FR-904, FR-905, D-21). Reine Funktionen.
//
// Eine lesbare OPDS-Einheit ist ein Eintrag mit Page-Streaming-Link. Aus ihm entsteht ein UnitRecord: Schlüssel
// (Kavita: die Kapitelnummer, sonst ein Kurzcode aus der Vorlage), Seitenzahl aus pse:count und die Vorlage der
// Seitenadresse. OPDS liefert keine Seitenmaße; sie werden beim Laden gemessen (Reader) beziehungsweise beim
// Herunterladen (Handler pse.ts) und in den Seitenplan eingetragen, ohne dass die aktuelle Seite springt.

import type { CatalogEntry, CatalogStream } from '#lib/opds/catalog.ts';
import type { OpdsFlavor } from '#lib/opds/links.ts';
import { fillPseTemplate, lastReadToPage, maxWidthFor } from '#lib/opds/pse.ts';
import type { PageShape } from '#lib/reader/spreads.ts';
import { makeKey, type ContentKey } from './keys.ts';
import type { PageDimension, ReadableUnit } from './types.ts';

/** Was die Quelle über eine lesbare Einheit weiß; liegt in IndexedDB (Tabelle settings). */
export interface UnitRecord {
	key: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	title: string;
	/** Seitenzahl (pse:count). */
	pages: number;
	/** Vorlage der Seitenadresse (Pfad unter der Proxy-Route, mit {pageNumber}, ggf. {maxWidth}; ohne Schlüssel). */
	template: string;
	supportsMaxWidth: boolean;
	/** Nullbasierte Seite aus pse:lastRead (Zählweise je Server umgerechnet), falls der Feed sie nennt. */
	lastReadPage: number | null;
	coverUrl: string | null;
	/** Position im Feed, für die Reihenfolge innerhalb einer Serie. */
	order: number;
}

/** FNV-1a (32 Bit) zweimal mit verschiedenem Startwert: kurzer, stabiler Kurzcode ohne Sonderzeichen. */
export function shortHash(text: string): string {
	const run = (seed: number): number => {
		let h = seed >>> 0;
		for (let i = 0; i < text.length; i++) {
			h ^= text.charCodeAt(i);
			h = Math.imul(h, 0x01000193) >>> 0;
		}
		return h;
	};
	return run(0x811c9dc5).toString(36) + run(0x01234567).toString(36);
}

/** Feed-Adresse ohne Query und Seitenzahl: Einträge desselben Feeds gehören zur selben "Serie". */
function feedIdentity(feedUrl: string): string {
	return feedUrl.split(/[?#]/, 1)[0] ?? feedUrl;
}

export interface UnitKeys {
	key: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
}

/**
 * Schlüssel einer lesbaren Einheit. Kavita: `<Quelle>:<chapterId>` (und Serie, Band, Bibliothek ebenso, aus dem
 * Link). Andere Server: `<Quelle>:e-<Kurzcode der Vorlage>`; die Serie ist der Feed, in dem der Eintrag steht.
 */
export function unitKeys(
	sourceId: string,
	flavor: OpdsFlavor,
	stream: CatalogStream,
	feedUrl: string
): UnitKeys {
	const ids = flavor === 'kavita' ? stream.kavitaIds : null;
	if (ids) {
		return {
			key: makeKey(sourceId, ids.chapterId),
			seriesKey: makeKey(sourceId, ids.seriesId),
			volumeKey: makeKey(sourceId, ids.volumeId),
			libraryKey: makeKey(sourceId, ids.libraryId)
		};
	}
	const feed = shortHash(feedIdentity(feedUrl));
	return {
		key: makeKey(sourceId, `e-${shortHash(stream.template.replace(/\{maxWidth\}/g, ''))}`),
		seriesKey: makeKey(sourceId, `f-${feed}`),
		volumeKey: makeKey(sourceId, `f-${feed}`),
		libraryKey: makeKey(sourceId, 'root')
	};
}

/** UnitRecord zu einem lesbaren Eintrag; null, wenn der Eintrag keinen erreichbaren Page-Streaming-Link hat. */
export function buildUnit(
	sourceId: string,
	flavor: OpdsFlavor,
	feedUrl: string,
	entry: CatalogEntry,
	order: number
): UnitRecord | null {
	const { stream } = entry;
	if (!stream || entry.kind !== 'readable') return null;
	const keys = unitKeys(sourceId, flavor, stream, feedUrl);
	return {
		...keys,
		title: entry.title,
		pages: stream.count,
		template: stream.template,
		supportsMaxWidth: stream.supportsMaxWidth,
		lastReadPage: lastReadToPage(flavor, stream.lastRead, stream.count),
		coverUrl: entry.coverUrl,
		order
	};
}

export function unitToReadable(unit: UnitRecord): ReadableUnit {
	return {
		key: unit.key,
		seriesKey: unit.seriesKey,
		volumeKey: unit.volumeKey,
		libraryKey: unit.libraryKey,
		format: 'image',
		pages: unit.pages,
		title: unit.title,
		lastReadPage: unit.lastReadPage
	};
}

/** Adresse einer Seite (nullbasiert); `maxWidth` nur, wenn der Server es auswertet. */
export function pageUrl(unit: UnitRecord, page: number, maxWidth?: number): string {
	if (!Number.isInteger(page) || page < 0 || page >= unit.pages) {
		throw new RangeError(`Seite ${page} liegt außerhalb von 0 bis ${unit.pages - 1}`);
	}
	return fillPseTemplate(unit.template, {
		pageNumber: page,
		maxWidth: unit.supportsMaxWidth ? maxWidth : undefined
	});
}

/** Breite für {maxWidth} aus der Bildschirmgröße (siehe pse.ts: maxWidthFor); undefined, wenn unbekannt. */
export function maxWidthForScreen(screen: {
	width: number;
	height: number;
	devicePixelRatio: number;
}): number | undefined {
	// Die kürzere Seite: im Hochformat ist sie die Seitenbreite; im Querformat reichen zwei Seiten nebeneinander
	// mit derselben Breite ebenso.
	return maxWidthFor(Math.min(screen.width, screen.height), screen.devicePixelRatio);
}

// ---- Gemessene Seitenmaße -----------------------------------------------------------------------

export interface Measured {
	width: number;
	height: number;
}

/** Eine breite Seite (Doppelseite im Scan) ist merklich breiter als hoch. */
export const WIDE_RATIO = 1.1;

export function isWideSize(size: Measured): boolean {
	return size.height > 0 && size.width / size.height > WIDE_RATIO;
}

/**
 * Trägt gemessene Maße in die Maße der Quelle ein (hier bei OPDS leer). Gemessenes ergänzt nur, was fehlt; ein
 * einmal bekannter Eintrag ändert sich nicht mehr, damit der Seitenplan stabil bleibt, wenn dieselbe Seite in
 * anderer Breite (maxWidth) ein zweites Mal gemessen wird.
 */
export function mergeMeasured(
	known: readonly PageDimension[] | undefined,
	measured: Readonly<Record<number, Measured>>,
	pageCount: number
): PageDimension[] {
	const byPage = new Map<number, PageDimension>();
	for (const d of known ?? []) byPage.set(d.page, d);
	for (const [key, size] of Object.entries(measured)) {
		const page = Number(key);
		if (!Number.isInteger(page) || page < 0 || page >= pageCount) continue;
		if (byPage.has(page) || !(size.width > 0 && size.height > 0)) continue;
		byPage.set(page, { page, width: size.width, height: size.height, isWide: isWideSize(size) });
	}
	return [...byPage.values()].sort((a, b) => a.page - b.page);
}

/** Seitenformen für den Seitenplan; unbekannte Seiten gelten als nicht breit. */
export function shapesFrom(
	dimensions: readonly PageDimension[] | undefined,
	pageCount: number
): PageShape[] {
	const wide = new Set((dimensions ?? []).filter((d) => d.isWide).map((d) => d.page));
	return Array.from({ length: Math.max(0, pageCount) }, (_, page) => ({ isWide: wide.has(page) }));
}
