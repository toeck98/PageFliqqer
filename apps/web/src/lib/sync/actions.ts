// Weitere Ausgangskorb-Einträge neben dem Lesestand (T-603, T-606): Lesezeichen und Gelesen-Status.
//
// Anders als der Lesestand (immer der jüngste Wert, Konfliktregel nach Zeitstempel) sind das ausdrückliche
// Handlungen des Nutzers: Sie werden der Reihe nach an die Quelle gesendet und danach entfernt. Beide
// Aufrufe sind für die Quelle idempotent, ein erneuter Versuch nach einem Fehler ist also gefahrlos.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { BookmarkRef, ContentSource, MarkReadRequest } from '#lib/sources/types.ts';
import type { OutboxKind, OutboxRecord } from '#lib/storage/schema.ts';

/** Die Arten, die dieses Modul sendet (der Lesestand läuft über progress.ts). */
export const ACTION_KINDS: readonly OutboxKind[] = ['mark-read', 'bookmark', 'unbookmark'];

/** Inhalt eines bookmark- oder unbookmark-Eintrags: eine Seite eines Kapitels. */
export type BookmarkPayload = BookmarkRef;

export interface MarkReadPayload extends MarkReadRequest {
	/** Kapitel, auf die sich die Markierung lokal auswirkt (Schutz vor automatischem Löschen, Anzeige). */
	chapterKeys: ContentKey[];
}

const isString = (value: unknown): value is string => typeof value === 'string';

export function isBookmarkPayload(value: unknown): value is BookmarkPayload {
	if (typeof value !== 'object' || value === null) return false;
	const p = value as Record<string, unknown>;
	return (
		isString(p.chapterKey) &&
		isString(p.seriesKey) &&
		isString(p.volumeKey) &&
		typeof p.page === 'number' &&
		Number.isInteger(p.page) &&
		p.page >= 0
	);
}

export function isMarkReadPayload(value: unknown): value is MarkReadPayload {
	if (typeof value !== 'object' || value === null) return false;
	const p = value as Record<string, unknown>;
	return (
		(p.scope === 'chapter' || p.scope === 'volume' || p.scope === 'series') &&
		isString(p.key) &&
		isString(p.seriesKey) &&
		typeof p.read === 'boolean' &&
		Array.isArray(p.chapterKeys) &&
		p.chapterKeys.every(isString)
	);
}

/** Die Kapitel, die ein Eintrag der Outbox betrifft (für den Schutz vor dem Aufräumen, FR-603, FR-616). */
export function chapterKeysOf(
	entry: Pick<OutboxRecord, 'kind' | 'chapterId' | 'payload'>
): ContentKey[] {
	if (entry.kind === 'mark-read' && isMarkReadPayload(entry.payload)) {
		return [...new Set([entry.chapterId, ...entry.payload.chapterKeys])];
	}
	return [entry.chapterId];
}

export type ActionOutcome = 'sent' | 'skipped';

/**
 * Sendet einen Eintrag an die Quelle. 'skipped': Die Quelle kann es nicht (oder der Inhalt ist
 * beschädigt); der Eintrag wird verworfen, weil ein Wiederholen nie gelänge. Fehler der Quelle (Netz,
 * Key, Server) werden weitergegeben; der Aufrufer plant den nächsten Versuch.
 */
export async function runAction(
	source: ContentSource | undefined,
	entry: Pick<OutboxRecord, 'kind' | 'payload'>
): Promise<ActionOutcome> {
	if (!source) return 'skipped';
	switch (entry.kind) {
		case 'mark-read': {
			if (!isMarkReadPayload(entry.payload) || !source.capabilities.markRead || !source.markRead) {
				return 'skipped';
			}
			const { scope, key, seriesKey, read } = entry.payload;
			await source.markRead({ scope, key, seriesKey, read });
			return 'sent';
		}
		case 'bookmark':
		case 'unbookmark': {
			if (!isBookmarkPayload(entry.payload) || !source.capabilities.bookmarks) return 'skipped';
			const send = entry.kind === 'bookmark' ? source.bookmark : source.unbookmark;
			if (!send) return 'skipped';
			await send.call(source, {
				chapterKey: entry.payload.chapterKey,
				seriesKey: entry.payload.seriesKey,
				volumeKey: entry.payload.volumeKey,
				page: entry.payload.page
			});
			return 'sent';
		}
		default:
			return 'skipped';
	}
}
