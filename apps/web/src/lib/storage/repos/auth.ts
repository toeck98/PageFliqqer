// Zugangsdaten und Quellen. Der Auth Key liegt nur hier (AGENTS.md) und wird nie geloggt.

import type { ReaderDb } from '../db.ts';
import type { AuthRecord, SourceRecord } from '../schema.ts';

export function authRepo(db: ReaderDb) {
	return {
		async get(): Promise<AuthRecord | undefined> {
			return db.auth.get('default');
		},
		/** Der Auth Key allein, für den Header x-api-key. */
		async key(): Promise<string | undefined> {
			return (await db.auth.get('default'))?.authKey;
		},
		async save(record: Omit<AuthRecord, 'id'>): Promise<void> {
			await db.auth.put({ ...record, id: 'default' });
		},
		async clear(): Promise<void> {
			await db.auth.clear();
		}
	};
}

export function sourcesRepo(db: ReaderDb) {
	return {
		get: (id: string) => db.sources.get(id),
		// addedAt ist nicht indiziert (plan.yaml: sources, key id); es gibt nur eine Handvoll Quellen.
		list: async () => (await db.sources.toArray()).sort((a, b) => a.addedAt - b.addedAt),
		put: (record: SourceRecord) => db.sources.put(record),
		async remove(id: string): Promise<void> {
			await db.transaction('rw', db.sources, db.catalogCache, async () => {
				await db.sources.delete(id);
				await db.catalogCache.where('sourceId').equals(id).delete();
			});
		}
	};
}
