// Page Streaming Extension (OPDS-PSE 1.2, T-903, FR-904): Vorlagen ausfüllen, Breite wählen, Lesestand lesen.
//
// Der Link http://vaemendis.net/opds-pse/stream trägt eine Adressvorlage mit {pageNumber} (nullbasiert) und
// optional {maxWidth}; pse:count nennt die Seitenzahl. Reine Funktionen.

import { resolveLink, type OpdsFlavor, type SourceRoute } from './links.ts';
import type { OpdsLink } from './parse.ts';

const PAGE_TOKEN = '__PSE_PAGE_NUMBER__';
const WIDTH_TOKEN = '__PSE_MAX_WIDTH__';

export interface PseStream {
	/** Vorlage als Pfad unter der Proxy-Route, mit {pageNumber} und ggf. {maxWidth}; nie mit Schlüssel. */
	template: string;
	/** Seitenzahl (pse:count), immer größer als 0. */
	count: number;
	/** pse:lastRead unverändert; die Zählweise hängt vom Server ab (siehe lastReadToPage). */
	lastRead: number | null;
	lastReadDate: string | null;
	/** Der Server wertet {maxWidth} aus (die Vorlage nennt es). */
	supportsMaxWidth: boolean;
}

/**
 * Löst den Page-Streaming-Link auf. Die Platzhalter werden vor dem Auflösen durch Marken ersetzt, weil URL
 * geschweifte Klammern im Pfad kodieren würde. Null, wenn der Link nicht erreichbar ist, keine Seitenzahl
 * trägt oder {pageNumber} fehlt.
 */
export function resolveStream(
	route: SourceRoute,
	feedUrl: string,
	link: OpdsLink
): PseStream | null {
	if (!link.pse || link.pse.count <= 0) return null;
	if (!link.href.includes('{pageNumber}')) return null;
	const marked = link.href
		.replace(/\{pageNumber\}/g, PAGE_TOKEN)
		.replace(/\{maxWidth\}/g, WIDTH_TOKEN);
	const resolved = resolveLink(route, feedUrl, marked);
	if (!resolved.ok) return null;
	const template = resolved.url
		.replaceAll(PAGE_TOKEN, '{pageNumber}')
		.replaceAll(WIDTH_TOKEN, '{maxWidth}');
	return {
		template,
		count: link.pse.count,
		lastRead: link.pse.lastRead,
		lastReadDate: link.pse.lastReadDate,
		supportsMaxWidth: template.includes('{maxWidth}')
	};
}

/**
 * Füllt die Vorlage für eine Seite (nullbasiert). Ohne `maxWidth` (oder wenn der Server es nicht kennt) bleibt
 * der Parameter weg, sodass der Server das Bild in voller Größe liefert.
 */
export function fillPseTemplate(
	template: string,
	options: { pageNumber: number; maxWidth?: number }
): string {
	const { pageNumber, maxWidth } = options;
	if (!Number.isInteger(pageNumber) || pageNumber < 0) {
		throw new RangeError(`Ungültige Seitenzahl: ${pageNumber}`);
	}
	let out = template.replaceAll('{pageNumber}', String(pageNumber));
	if (maxWidth !== undefined && Number.isFinite(maxWidth) && maxWidth > 0) {
		return out.replaceAll('{maxWidth}', String(Math.round(maxWidth)));
	}
	// Ohne Breite den Parameter samt Wert aus der Query nehmen, sonst die Marke streichen.
	const index = out.indexOf('?');
	if (index >= 0) {
		const kept = out
			.slice(index + 1)
			.split('&')
			.filter((pair) => !pair.includes('{maxWidth}'));
		out = out.slice(0, index) + (kept.length > 0 ? `?${kept.join('&')}` : '');
	}
	return out.replaceAll('{maxWidth}', '');
}

/** Breiten, die angefordert werden; wenige Stufen halten HTTP-Caches und Server-Zwischenspeicher wirksam. */
export const WIDTH_STEPS = [512, 768, 1024, 1536, 2048, 3072, 4096] as const;

/**
 * Wählt die Breite für {maxWidth}: Bildschirmbreite in Gerätepixeln mal Zoomstufe, aufgerundet auf die nächste
 * Stufe (größer als die größte Stufe: die größte). Nicht endliche oder nichtpositive Eingaben ergeben undefined
 * (dann in voller Größe laden).
 */
export function maxWidthFor(
	cssWidth: number,
	devicePixelRatio: number,
	zoom = 1
): number | undefined {
	const pixels = cssWidth * devicePixelRatio * zoom;
	if (!Number.isFinite(pixels) || pixels <= 0) return undefined;
	return WIDTH_STEPS.find((step) => step >= pixels) ?? WIDTH_STEPS[WIDTH_STEPS.length - 1];
}

/**
 * Seite (nullbasiert) zu pse:lastRead.
 *
 * - Kavita: lastRead ist die Zahl der gelesenen Seiten, wie sie Kavitas Fortschritt führt (pagesRead gleich dem
 *   zuletzt gemeldeten nullbasierten pageNum, bei ganz gelesenen Kapiteln die Seitenzahl). Das entspricht der
 *   nativen Anbindung: auf die letzte Seite begrenzen (OpdsService.CreatePageStreamLink, Zweig develop;
 *   nicht an einem Server gemessen).
 * - Andere Server: Die Spezifikation zählt lastRead ab 1 ("die zuletzt gelesene Seite"), also Seite = lastRead - 1.
 *   Welche Zählweise ein Server tatsächlich nutzt, ist je Server zu messen; ohne Messung gilt die Spezifikation.
 *
 * Gibt null zurück, wenn kein Lesestand vorliegt.
 */
export function lastReadToPage(
	flavor: OpdsFlavor,
	lastRead: number | null,
	pages: number
): number | null {
	if (lastRead === null || pages <= 0) return null;
	const value = Math.trunc(lastRead);
	if (value < 0) return null;
	const page = flavor === 'kavita' ? value : value - 1;
	return Math.min(Math.max(page, 0), pages - 1);
}

/** Kennungen in Kavitas Page-Streaming-Link (libraryId, seriesId, volumeId, chapterId). */
export interface KavitaStreamIds {
	libraryId: number;
	seriesId: number;
	volumeId: number;
	chapterId: number;
}

/**
 * Liest die Kennungen aus dem Query der (umgeschriebenen oder rohen) Page-Streaming-Adresse. Null, wenn eine
 * davon fehlt oder keine positive Ganzzahl ist.
 */
export function kavitaStreamIds(href: string): KavitaStreamIds | null {
	const index = href.indexOf('?');
	if (index < 0) return null;
	const params = new URLSearchParams(href.slice(index + 1).split('#', 1)[0]);
	const read = (name: string): number | null => {
		const raw = params.get(name);
		return raw !== null && /^\d+$/.test(raw) && Number(raw) > 0 ? Number(raw) : null;
	};
	const libraryId = read('libraryId');
	const seriesId = read('seriesId');
	const volumeId = read('volumeId');
	const chapterId = read('chapterId');
	if (libraryId === null || seriesId === null || volumeId === null || chapterId === null)
		return null;
	return { libraryId, seriesId, volumeId, chapterId };
}
