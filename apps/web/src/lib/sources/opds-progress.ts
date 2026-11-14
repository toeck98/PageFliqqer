// Lesestand für OPDS-Quellen (T-907, FR-906, D-21). Reine Funktionen mit eingespeisten Abhängigkeiten.
//
// Kavitas OPDS-Quelle: Die Schlüssel in den Page-Streaming-Links (Bibliothek, Serie, Band, Kapitel) sind
// Kavitas eigene Kennungen. Der Lesestand eines OPDS-Kapitels wird deshalb unter dem *nativen* Schlüssel
// ("kavita:<Kapitel>") geführt: Es gibt lokal und auf dem Server genau einen Stand je Kapitel, egal ob es über
// die native Anbindung oder über OPDS gelesen wird. Outbox, Konfliktregel und /api/Reader/progress laufen
// unverändert über die native Quelle; der Parameter saveProgress der Bildroute bleibt aus (nur ein Schreibweg).
//
// Andere OPDS-Server: Der Stand bleibt lokal (keine Outbox-Einträge, nichts wird als "ungesendet" markiert).
// Meldet der Server pse:lastRead, dient der Wert als Startwert, solange es keinen eigenen Stand gibt.

import type { ProgressTarget, ResumeResult } from '#lib/sync/progress.ts';
import { localIdOf, makeKey, sourceOf, type ContentKey } from './keys.ts';
import type { ContentSource, ReadableUnit } from './types.ts';

/** Quellenkennung der nativen Kavita-Anbindung (siehe kavita.ts: KAVITA_SOURCE_ID). */
export const NATIVE_KAVITA_ID = 'kavita';

/** Schlüssel einer OPDS-Quelle in die der nativen Quelle übertragen: gleiche Kennung, andere Quelle. */
export function toNativeKey(key: ContentKey, nativeId: string = NATIVE_KAVITA_ID): ContentKey {
	return makeKey(nativeId, localIdOf(key));
}

export type ProgressResolution =
	/** Kein OPDS: die Quelle des Kapitels führt den Stand selbst. */
	| { mode: 'direct'; source: ContentSource; target: ProgressTarget; syncs: true }
	/** Kavitas OPDS-Quelle: der Stand läuft über die native Quelle und ihre Schlüssel. */
	| { mode: 'native'; source: ContentSource; target: ProgressTarget; syncs: true }
	/** OPDS ohne Abgleich: nur lokal; es entstehen keine Outbox-Einträge. */
	| { mode: 'local'; source: ContentSource; target: ProgressTarget; syncs: false };

export interface ProgressLookup {
	/** Findet eine Quelle anhand ihrer Kennung; undefined, wenn sie nicht eingerichtet ist. */
	sourceById(id: string): ContentSource | undefined;
	nativeId?: string;
}

/**
 * Entscheidet, wohin der Lesestand eines Kapitels geht und unter welchen Schlüsseln er geführt wird.
 * `source` ist die Quelle, die das Kapitel liefert (aus dem Schlüssel).
 */
export function resolveProgress(
	source: ContentSource,
	unit: Pick<ReadableUnit, 'key' | 'seriesKey' | 'volumeKey' | 'libraryKey' | 'pages'>,
	lookup: ProgressLookup
): ProgressResolution {
	const own: ProgressTarget = {
		chapterKey: unit.key,
		seriesKey: unit.seriesKey,
		volumeKey: unit.volumeKey,
		libraryKey: unit.libraryKey,
		pages: unit.pages
	};
	if (source.kind !== 'opds') return { mode: 'direct', source, target: own, syncs: true };

	if (source.capabilities.progressSync) {
		const nativeId = lookup.nativeId ?? NATIVE_KAVITA_ID;
		const native = lookup.sourceById(nativeId);
		if (native?.capabilities.progressSync) {
			return {
				mode: 'native',
				source: native,
				syncs: true,
				target: {
					chapterKey: toNativeKey(unit.key, nativeId),
					seriesKey: toNativeKey(unit.seriesKey, nativeId),
					volumeKey: toNativeKey(unit.volumeKey, nativeId),
					libraryKey: toNativeKey(unit.libraryKey, nativeId),
					pages: unit.pages
				}
			};
		}
	}
	return { mode: 'local', source, target: own, syncs: false };
}

/** Quelle gehört zu einem OPDS-Schlüssel? (Kennung beginnt mit "opds-".) */
export function isOpdsKey(key: ContentKey): boolean {
	try {
		return sourceOf(key).startsWith('opds-');
	} catch {
		return false;
	}
}

/**
 * Startseite des Readers. Reihenfolge: ausdrücklich "am Ende öffnen", dann ein vorhandener Stand (Server oder
 * lokal), dann pse:lastRead des Feeds, sonst die erste Seite.
 */
export function startPageFor(options: {
	resume: Pick<ResumeResult, 'page' | 'origin'>;
	unit: Pick<ReadableUnit, 'pages' | 'lastReadPage'>;
	atEnd: boolean;
}): number {
	const { resume, unit, atEnd } = options;
	if (atEnd) return Math.max(0, unit.pages - 1);
	if (
		resume.origin === 'none' &&
		unit.lastReadPage !== null &&
		unit.lastReadPage !== undefined &&
		unit.pages > 0
	) {
		return Math.min(Math.max(0, unit.lastReadPage), unit.pages - 1);
	}
	return resume.page;
}
