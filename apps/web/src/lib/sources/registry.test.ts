import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '../storage/db.ts';
import { createFakeSource } from './fake-source.ts';
import { SourceRegistry } from './registry.ts';
import { UnsupportedError, requireCapability } from './types.ts';
import { seriesToRecord } from './records.ts';

describe('SourceRegistry', () => {
	it('findet die Quelle zu einem Schlüssel', () => {
		const registry = new SourceRegistry();
		const a = createFakeSource({ id: 'alpha' });
		const b = createFakeSource({ id: 'beta' });
		registry.register(a);
		registry.register(b);
		expect(registry.forKey('alpha:1')).toBe(a);
		expect(registry.forKey('beta:7')).toBe(b);
		expect(registry.list()).toHaveLength(2);
	});

	it('weist doppelte, ungültige und unbekannte Quellen ab', () => {
		const registry = new SourceRegistry();
		registry.register(createFakeSource({ id: 'alpha' }));
		expect(() => registry.register(createFakeSource({ id: 'alpha' }))).toThrow(/schon registriert/);
		expect(() => registry.register(createFakeSource({ id: 'Bad_Id' }))).toThrow(/Ungültige/);
		expect(() => registry.forKey('gamma:1')).toThrow(/Unbekannte Quelle/);
		expect(() => registry.forKey('kein-schluessel')).toThrow();
	});

	it('meldet fehlende Fähigkeiten', () => {
		const source = createFakeSource({ id: 'alpha', capabilities: { search: false } });
		expect(() => requireCapability(source, 'search')).toThrow(UnsupportedError);
		expect(() => requireCapability(source, 'pageStreaming')).not.toThrow();
	});
});

describe('Schlüssel verschiedener Quellen kollidieren nicht (NFR-13)', () => {
	let n = 0;
	const dbs: ReaderDb[] = [];
	afterEach(async () => {
		for (const db of dbs.splice(0)) {
			db.close();
			await db.delete();
		}
	});

	it('hält zwei Serien mit derselben Kennung 1 getrennt in Registry und Datenbank', async () => {
		const registry = new SourceRegistry();
		const kavita = createFakeSource({ id: 'kavita', seriesCount: 2 });
		const other = createFakeSource({ id: 'other', seriesCount: 2 });
		registry.register(kavita);
		registry.register(other);

		const db = new ReaderDb(`collision-${n++}`);
		dbs.push(db);
		const now = 1_000;
		for (const source of registry.list()) {
			const page = await source.series({ pageNumber: 1, pageSize: 10 });
			await db.series.bulkPut(page.items.map((s) => seriesToRecord(s, now)));
		}

		// Je Quelle zwei Serien mit den Kennungen 1 und 2: vier verschiedene Schlüssel.
		expect(await db.series.count()).toBe(4);
		expect((await db.series.get('kavita:1'))?.name).toBe('kavita-Serie 1');
		expect((await db.series.get('other:1'))?.name).toBe('other-Serie 1');

		// Die Quelle zum Schlüssel liefert den Inhalt der richtigen Quelle.
		const pageOfOther = await registry.forKey('other:1').fetchPage('other:1', 3);
		expect(await pageOfOther.text()).toBe('other:1#3');
		const detail = await registry.forKey('kavita:2').seriesDetail('kavita:2');
		expect(detail.series.key).toBe('kavita:2');
		expect(detail.volumes[0]?.chapters[0]?.key).toBe('kavita:2');
	});
});
