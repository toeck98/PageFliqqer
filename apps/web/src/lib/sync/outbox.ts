// Outbox: Verdichtung und Wiederholungsabstand (T-306, D-11, FR-309).
//
// Der Ausgangskorb hat je Kapitel höchstens einen offenen progress-Eintrag mit dem jüngsten Stand
// (outboxRepo.putProgress legt ihn so an). Hier stehen die Hilfen, die die Sync-Engine zusätzlich
// braucht: Aufräumen von Doppelten, Einträge für Stände, die beim Schließen noch im Entprellfenster
// lagen (progress.dirty ohne Eintrag), und der Abstand zwischen Wiederholungen.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { OutboxRecord, ProgressRecord } from '#lib/storage/schema.ts';
import type { ProgressOutboxPayload } from './progress.ts';

export const SYNC_BASE_DELAY_MS = 5_000;
export const SYNC_MAX_DELAY_MS = 15 * 60_000;

/** Wartezeit nach dem n-ten fehlgeschlagenen Versuch (n ab 1): 5 s · 2^(n-1), höchstens 15 Minuten. */
export function syncBackoff(attempts: number): number {
	return Math.min(SYNC_MAX_DELAY_MS, SYNC_BASE_DELAY_MS * 2 ** Math.max(0, attempts - 1));
}

export type OutboxRepos = Pick<Repos, 'outbox' | 'progress'>;

/** Inhalt eines progress-Eintrags zu einem lokalen Lesestand. */
export function payloadFromRecord(record: ProgressRecord): ProgressOutboxPayload {
	return {
		chapterKey: record.chapterId,
		seriesKey: record.seriesId,
		volumeKey: record.volumeId,
		libraryKey: record.libraryId,
		pageNum: record.pageNum,
		bookScrollId: record.bookScrollId,
		updatedAtLocal: record.updatedAtLocal
	};
}

/** Ist der Inhalt eines Eintrags ein gültiger progress-Inhalt? Beschädigte Einträge werden ersetzt. */
export function isProgressPayload(value: unknown): value is ProgressOutboxPayload {
	if (typeof value !== 'object' || value === null) return false;
	const p = value as Record<string, unknown>;
	return (
		typeof p.chapterKey === 'string' &&
		typeof p.seriesKey === 'string' &&
		typeof p.volumeKey === 'string' &&
		typeof p.libraryKey === 'string' &&
		typeof p.pageNum === 'number' &&
		typeof p.updatedAtLocal === 'number'
	);
}

/**
 * Stellt die Regeln der Outbox her:
 *  - je Kapitel höchstens ein progress-Eintrag (der mit der höchsten Nummer bleibt),
 *  - zu jedem Stand mit dirty = true gibt es einen Eintrag (sonst würde er nie gesendet),
 *  - ein Eintrag, dessen Stand älter ist als der lokale, wird auf den lokalen aktualisiert.
 * Gibt die Zahl der Änderungen zurück.
 */
export async function consolidateOutbox(
	repos: OutboxRepos,
	now: number = Date.now()
): Promise<number> {
	let changes = 0;
	const entries = await repos.outbox.byKind('progress');
	const byChapter = new Map<ContentKey, OutboxRecord[]>();
	for (const entry of entries) {
		const list = byChapter.get(entry.chapterId) ?? [];
		list.push(entry);
		byChapter.set(entry.chapterId, list);
	}
	for (const list of byChapter.values()) {
		// byKind sortiert nach Nummer; der letzte ist der jüngste.
		for (const extra of list.slice(0, -1)) {
			if (extra.id !== undefined) {
				await repos.outbox.remove(extra.id);
				changes++;
			}
		}
	}
	for (const record of await repos.progress.dirty()) {
		const open = byChapter.get(record.chapterId)?.at(-1);
		const payload = open?.payload;
		const current = isProgressPayload(payload) ? payload : undefined;
		if (!open || !current || current.updatedAtLocal < record.updatedAtLocal) {
			await repos.outbox.putProgress(record.chapterId, payloadFromRecord(record), now);
			changes++;
		}
	}
	return changes;
}

export interface OutboxSummary {
	/** Offene Einträge insgesamt. */
	total: number;
	/** Davon mit Fehler beim letzten Versuch. */
	failing: number;
	/** Kapitel mit offenem Stand (Einträge oder dirty). */
	chapters: number;
}

export async function summarizeOutbox(repos: OutboxRepos): Promise<OutboxSummary> {
	const entries = await Promise.all([
		repos.outbox.byKind('progress'),
		repos.outbox.byKind('mark-read'),
		repos.outbox.byKind('bookmark'),
		repos.outbox.byKind('unbookmark'),
		repos.outbox.byKind('rating'),
		repos.outbox.byKind('annotation')
	]).then((lists) => lists.flat());
	const dirty = await repos.progress.dirty();
	const withEntry = new Set<ContentKey>(entries.map((e) => e.chapterId));
	// Ein Stand mit dirty ohne Eintrag zählt als ausstehend: Er wird beim nächsten Abgleich eingereiht.
	const dirtyOnly = dirty.filter((d) => !withEntry.has(d.chapterId));
	return {
		total: entries.length + dirtyOnly.length,
		failing: entries.filter((e) => e.lastError !== null).length,
		chapters: new Set<ContentKey>([...withEntry, ...dirtyOnly.map((d) => d.chapterId)]).size
	};
}
