import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from './db.ts';
import { live } from './live.ts';

let n = 0;
let db: ReaderDb;
beforeEach(() => {
	db = new ReaderDb(`live-${n++}`);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

/** Wartet, bis `predicate` auf den gesammelten Werten zutrifft. */
async function until<T>(values: T[], predicate: (values: T[]) => boolean): Promise<void> {
	for (let i = 0; i < 200; i++) {
		if (predicate(values)) return;
		await new Promise((r) => setTimeout(r, 10));
	}
	throw new Error(`Bedingung nicht erfüllt, Werte: ${JSON.stringify(values)}`);
}

describe('live()', () => {
	it('liefert den Anfangswert und aktualisiert bei Änderungen der Tabelle', async () => {
		const values: string[][] = [];
		const subscription = live(() =>
			db.settings.toArray().then((all) => all.map((s) => s.key).sort())
		).subscribe((v) => values.push(v));
		await until(values, (v) => v.length >= 1);
		expect(values[0]).toEqual([]);

		await db.settings.put({ key: 'b', value: 1 });
		await until(values, (v) => v.at(-1)?.join() === 'b');
		await db.settings.put({ key: 'a', value: 1 });
		await until(values, (v) => v.at(-1)?.join() === 'a,b');

		subscription.unsubscribe();
		const count = values.length;
		await db.settings.put({ key: 'c', value: 1 });
		await new Promise((r) => setTimeout(r, 50));
		expect(values.length).toBe(count);
	});

	it('meldet Fehler der Abfrage an den Handler', async () => {
		const errors: unknown[] = [];
		const subscription = live(
			() => {
				throw new Error('kaputt');
			},
			(e) => errors.push(e)
		).subscribe(() => undefined);
		await until(errors, (e) => e.length > 0);
		expect((errors[0] as Error).message).toBe('kaputt');
		subscription.unsubscribe();
	});
});
