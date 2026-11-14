import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { MIGRATIONS, ReaderDb, SCHEMA_V1, assertMigrations, type Migration } from './db.ts';

const PLAN = new URL('../../../../../plan/plan.yaml', import.meta.url);

interface PlanTable {
	name: string;
	key: string;
	indexes: string[];
}

/** Liest architecture.data_model.tables aus plan.yaml (einzeilige Flow-Einträge). */
function planTables(): PlanTable[] {
	const text = readFileSync(PLAN, 'utf8');
	const start = text.indexOf('    tables:\n      - {name: auth');
	const end = text.indexOf('    opfs_layout:', start);
	expect(start, 'tables-Abschnitt in plan.yaml').toBeGreaterThan(-1);
	return text
		.slice(start, end)
		.split('\n')
		.filter((l) => l.trim().startsWith('- {name:'))
		.map((line) => {
			const name = /name: ([A-Za-z]+)/.exec(line)?.[1] ?? '';
			const key = /key: ("[^"]*"|[^,]+),/.exec(line)?.[1]?.replace(/"/g, '') ?? '';
			const indexes = /indexes: ("[^"]*"|[^,}]+)/.exec(line)?.[1]?.replace(/"/g, '') ?? '';
			return {
				name,
				key: key.trim(),
				indexes: indexes
					.split(',')
					.map((i) => i.trim())
					.filter(Boolean)
			};
		});
}

let counter = 0;
const opened: ReaderDb[] = [];
const freshName = () => `test-${counter++}`;
function open(name: string, migrations?: readonly Migration[]) {
	const db = new ReaderDb(name, migrations);
	opened.push(db);
	return db;
}
afterEach(async () => {
	for (const db of opened.splice(0)) {
		db.close();
		await db.delete();
	}
});

describe('Schema 1 gegen plan.yaml', () => {
	it('enthält genau die Tabellen aus data_model.tables', () => {
		const tables = planTables();
		expect(tables.length).toBe(20);
		expect(Object.keys(SCHEMA_V1).sort()).toEqual(tables.map((t) => t.name).sort());
	});

	it('legt alle Tabellen mit den genannten Schlüsseln und Indizes an', async () => {
		const db = open(freshName());
		await db.open();
		expect(db.tables.map((t) => t.name).sort()).toEqual(
			planTables()
				.map((t) => t.name)
				.sort()
		);

		for (const plan of planTables()) {
			const table = db.table(plan.name);
			const { primKey, idxByName } = table.schema;
			// Primärschlüssel: "++id" (automatisch), "[a+b]" (zusammengesetzt) oder ein Feldname.
			const auto = plan.key.startsWith('++');
			const expectedKey = auto ? plan.key.slice(2) : plan.key.replace(/^\[|\]$/g, '');
			const actualKey = Array.isArray(primKey.keyPath)
				? primKey.keyPath.join('+')
				: primKey.keyPath;
			expect(actualKey, `${plan.name}: Primärschlüssel`).toBe(expectedKey);
			expect(primKey.auto ?? false, `${plan.name}: automatisch`).toBe(auto);
			// Indizes: genau die genannten.
			expect(Object.keys(idxByName).sort(), `${plan.name}: Indizes`).toEqual(
				[...plan.indexes].sort()
			);
		}
	});
});

describe('Migrationsrahmen', () => {
	it('erhält vorhandene Daten bei der Migration von Schema 1 auf ein Test-Schema 2', async () => {
		const name = freshName();

		const v1 = open(name);
		await v1.series.bulkPut([
			{
				id: 'kavita:1',
				libraryId: 'kavita:1',
				name: 'Alpha',
				format: 'image',
				pages: 10,
				pagesRead: 0,
				coverKey: null,
				fetchedAt: 1
			},
			{
				id: 'kavita:2',
				libraryId: 'kavita:1',
				name: 'Beta',
				format: 'pdf',
				pages: 20,
				pagesRead: 5,
				coverKey: null,
				fetchedAt: 2
			}
		]);
		await v1.settings.put({ key: 'theme', value: 'dark' });
		await v1.outbox.add({
			kind: 'progress',
			chapterId: 'kavita:101',
			payload: { pageNum: 3 },
			createdAt: 1,
			attempts: 0,
			nextAttemptAt: 1,
			lastError: null
		});
		v1.close();

		// Test-Schema 2: neuer Index auf series.pagesRead, neue Tabelle, Umformung der Daten.
		const migrations: Migration[] = [
			...MIGRATIONS,
			{
				version: 2,
				stores: { series: 'id, libraryId, name, pagesRead', testExtra: 'id' },
				upgrade: async (tx) => {
					await tx
						.table('series')
						.toCollection()
						.modify((s: { name: string; nameLower?: string }) => {
							s.nameLower = s.name.toLowerCase();
						});
				}
			}
		];
		const v2 = open(name, migrations);
		await v2.open();

		expect(v2.verno).toBe(2);
		expect(await v2.series.count()).toBe(2);
		const beta = await v2.series.get('kavita:2');
		expect(beta).toMatchObject({ name: 'Beta', pages: 20, pagesRead: 5, nameLower: 'beta' });
		// Neuer Index wirkt, andere Tabellen sind unberührt.
		expect((await v2.series.where('pagesRead').above(0).toArray()).map((s) => s.id)).toEqual([
			'kavita:2'
		]);
		expect(await v2.settings.get('theme')).toEqual({ key: 'theme', value: 'dark' });
		expect((await v2.outbox.toArray())[0]?.payload).toEqual({ pageNum: 3 });
		expect(v2.table('testExtra')).toBeDefined();
	});

	it('prüft die Folge der Migrationen', () => {
		expect(() => assertMigrations([])).toThrow();
		expect(() => assertMigrations([{ version: 2, stores: {} }])).toThrow(/lückenlose/);
		expect(() => assertMigrations([...MIGRATIONS, { version: 3, stores: {} }])).toThrow(
			/lückenlose/
		);
		expect(() => assertMigrations(MIGRATIONS)).not.toThrow();
	});
});
