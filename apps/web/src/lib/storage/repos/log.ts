// Diagnoseprotokoll. Nie Auth Key, URLs mit Schlüssel oder Seiteninhalte hineinschreiben (AGENTS.md).

import type { ReaderDb } from '../db.ts';
import type { LogLevel, LogRecord } from '../schema.ts';

/** Älteste Einträge werden über diese Zahl hinaus gelöscht. */
export const LOG_LIMIT = 2000;

export function logRepo(db: ReaderDb) {
	return {
		async add(
			level: LogLevel,
			area: string,
			message: string,
			context?: Record<string, unknown>,
			now: number = Date.now()
		): Promise<void> {
			await db.log.add({ ts: now, level, area, message, context });
		},
		/** Neueste zuerst. */
		recent: (limit = 200) => db.log.orderBy('ts').reverse().limit(limit).toArray(),
		/** Neueste Einträge eines Bereichs (z. B. "sync" für das Sync-Protokoll), neueste zuerst. */
		recentByArea: (area: string, limit = 50) =>
			db.log
				.orderBy('ts')
				.reverse()
				.filter((entry) => entry.area === area)
				.limit(limit)
				.toArray(),
		count: () => db.log.count(),
		/** Kürzt auf die neuesten `keep` Einträge. */
		async trim(keep: number = LOG_LIMIT): Promise<void> {
			const excess = (await db.log.count()) - keep;
			if (excess <= 0) return;
			const oldest = await db.log.orderBy('ts').limit(excess).primaryKeys();
			await db.log.bulkDelete(oldest);
		},
		clear: () => db.log.clear()
	};
}

export type { LogRecord };
