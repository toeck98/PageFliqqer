// Lesestand und Ausgangskorb. Die Konfliktregel und der Sync-Ablauf folgen in T-205 und T-301; hier
// stehen nur die Tabellenzugriffe.

import type { ReaderDb } from '../db.ts';
import type { OutboxKind, OutboxRecord, ProgressRecord } from '../schema.ts';

export function progressRepo(db: ReaderDb) {
	return {
		get: (chapterId: string) => db.progress.get(chapterId),
		getMany: (chapterIds: string[]) => db.progress.bulkGet(chapterIds),
		put: (record: ProgressRecord) => db.progress.put(record),
		/** Kapitel mit lokaler Änderung, die die Quelle noch nicht kennt. */
		dirty: () => db.progress.filter((p) => p.dirty).toArray(),
		clearDirty: (chapterId: string, serverLastModifiedUtc: string | null) =>
			db.progress.update(chapterId, { dirty: false, serverLastModifiedUtc })
	};
}

export type NewOutboxRecord = Omit<
	OutboxRecord,
	'id' | 'attempts' | 'lastError' | 'nextAttemptAt' | 'createdAt'
> &
	Partial<Pick<OutboxRecord, 'createdAt' | 'nextAttemptAt'>>;

export function outboxRepo(db: ReaderDb) {
	return {
		/** Legt einen Eintrag an und gibt seine Nummer zurück. */
		add(record: NewOutboxRecord, now: number = Date.now()): Promise<number> {
			return db.outbox.add({
				attempts: 0,
				lastError: null,
				createdAt: now,
				nextAttemptAt: now,
				...record
			});
		},
		/**
		 * Legt den offenen progress-Eintrag eines Kapitels an oder aktualisiert ihn: Es gibt je Kapitel
		 * höchstens einen (D-11: nur der jüngste Stand wird gesendet). Ein Versuchszähler und eine
		 * Fehlermeldung des alten Eintrags werden zurückgesetzt, weil der Inhalt ein neuer ist.
		 */
		async putProgress(
			chapterId: string,
			payload: unknown,
			now: number = Date.now()
		): Promise<number> {
			return db.transaction('rw', db.outbox, async () => {
				const open = (await db.outbox.where('chapterId').equals(chapterId).sortBy('id')).filter(
					(entry) => entry.kind === 'progress'
				);
				const [keep, ...extra] = open;
				if (extra.length > 0) await db.outbox.bulkDelete(extra.map((entry) => entry.id as number));
				if (keep?.id !== undefined) {
					await db.outbox.update(keep.id, {
						payload,
						attempts: 0,
						lastError: null,
						nextAttemptAt: now
					});
					return keep.id;
				}
				return db.outbox.add({
					kind: 'progress',
					chapterId,
					payload,
					createdAt: now,
					attempts: 0,
					lastError: null,
					nextAttemptAt: now
				});
			});
		},
		get: (id: number) => db.outbox.get(id),
		/** Fällige Einträge in Reihenfolge des Anlegens. */
		async due(now: number = Date.now(), limit = 100): Promise<OutboxRecord[]> {
			return db.outbox.where('nextAttemptAt').belowOrEqual(now).limit(limit).sortBy('id');
		},
		byKind: (kind: OutboxKind) => db.outbox.where('kind').equals(kind).sortBy('id'),
		byChapter: (chapterId: string) => db.outbox.where('chapterId').equals(chapterId).sortBy('id'),
		count: () => db.outbox.count(),
		remove: (id: number) => db.outbox.delete(id),
		/** Merkt einen fehlgeschlagenen Versuch und plant den nächsten. */
		async recordFailure(id: number, error: string, nextAttemptAt: number): Promise<void> {
			await db.transaction('rw', db.outbox, async () => {
				const entry = await db.outbox.get(id);
				if (!entry) return;
				await db.outbox.update(id, {
					attempts: entry.attempts + 1,
					lastError: error,
					nextAttemptAt
				});
			});
		}
	};
}
