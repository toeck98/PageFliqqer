import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ReaderDb } from '#lib/storage/db.ts';
import { createRepos, type Repos } from '#lib/storage/repos/index.ts';
import type { LogRecord } from '#lib/storage/schema.ts';
import {
	REDACTED,
	TRIM_EVERY,
	buildDiagnosticsExport,
	createLogger,
	describeReason,
	installErrorCapture,
	redactString,
	redactValue,
	serializeExport,
	type DiagnosticsInfo
} from './log.ts';

// Ein Testwert ohne Bedeutung (AGENTS.md: keine echten Schlüssel in Fixtures).
const TEST_KEY = 'test-auth-key-0123456789abcdef';

let n = 0;
let db: ReaderDb;
let repos: Repos;

beforeEach(() => {
	db = new ReaderDb(`log-${n++}`);
	repos = createRepos(db);
});
afterEach(async () => {
	db.close();
	await db.delete();
});

describe('redactString (NFR-04)', () => {
	it('schwärzt den Auth Key an jeder Stelle', () => {
		const text = `Fehler bei ${TEST_KEY} und noch einmal ${TEST_KEY}`;
		const out = redactString(text, [TEST_KEY]);
		expect(out).not.toContain(TEST_KEY);
		expect(out.split(REDACTED)).toHaveLength(3);
	});

	it('schwärzt apiKey-Parameter und Header auch ohne bekanntes Geheimnis', () => {
		expect(redactString('GET /api/Reader/image?chapterId=1&apiKey=abcdef123456&page=2')).toBe(
			`GET /api/Reader/image?chapterId=1&apiKey=${REDACTED}&page=2`
		);
		expect(redactString('x-api-key: abcdef123456')).toBe(`x-api-key: ${REDACTED}`);
		expect(redactString('Authorization: Bearer abcdefghijklmnop')).toContain(REDACTED);
	});

	it('lässt gewöhnliche Texte unverändert', () => {
		expect(redactString('Kapitel 12 geladen')).toBe('Kapitel 12 geladen');
	});

	it('ignoriert zu kurze Geheimnisse', () => {
		expect(redactString('abc abc', ['abc'])).toBe('abc abc');
	});

	it('kürzt überlange Texte', () => {
		expect(redactString('x'.repeat(5000)).length).toBeLessThan(2100);
	});
});

describe('redactValue', () => {
	it('schwärzt Werte unter Geheimnis-Schlüsseln, auch verschachtelt', () => {
		const out = redactValue(
			{ a: 1, authKey: TEST_KEY, nested: { 'x-api-key': 'k', list: [{ Password: 'p' }] } },
			[]
		) as {
			a: number;
			authKey: string;
			nested: { 'x-api-key': string; list: { Password: string }[] };
		};
		expect(out.a).toBe(1);
		expect(out.authKey).toBe(REDACTED);
		expect(out.nested['x-api-key']).toBe(REDACTED);
		expect(out.nested.list[0]?.Password).toBe(REDACTED);
	});

	it('durchsucht Texte nach dem Geheimnis und beschreibt Fehler ohne Stapelspur', () => {
		const error = new Error(`Zugriff mit ${TEST_KEY} verweigert`);
		const out = redactValue({ error }, [TEST_KEY]) as { error: { name: string; message: string } };
		expect(out.error.name).toBe('Error');
		expect(out.error.message).not.toContain(TEST_KEY);
		expect(JSON.stringify(out)).not.toContain('stack');
	});

	it('bricht zu tiefe Verschachtelung ab', () => {
		let deep: Record<string, unknown> = { end: 1 };
		for (let i = 0; i < 20; i++) deep = { next: deep };
		expect(JSON.stringify(redactValue(deep, []))).toContain('[…]');
	});

	it('entfernt Funktionen', () => {
		expect(redactValue({ f: () => 1 }, [])).toEqual({ f: undefined });
	});
});

describe('createLogger', () => {
	const logger = () =>
		createLogger({ repos, secrets: () => [TEST_KEY], now: () => 1_700_000_000_000 });

	it('schreibt Einträge mit Stufe, Bereich, Meldung und Kontext', async () => {
		await logger().warn('sync', 'langsam', { chapterId: 'kavita:1' });
		const [entry] = await repos.log.recent(1);
		expect(entry).toMatchObject({
			level: 'warn',
			area: 'sync',
			message: 'langsam',
			context: { chapterId: 'kavita:1' }
		});
	});

	it('speichert den Auth Key nie, weder in der Meldung noch im Kontext', async () => {
		await logger().error('net', `Anfrage ?apiKey=${TEST_KEY} fehlgeschlagen`, {
			url: `/api/x?apiKey=${TEST_KEY}`,
			authKey: TEST_KEY,
			detail: `Schlüssel ${TEST_KEY}`
		});
		const all = JSON.stringify(await db.log.toArray());
		expect(all).not.toContain(TEST_KEY);
	});

	it('hält den Ringpuffer bei 2.000 Einträgen', async () => {
		const records: Omit<LogRecord, 'id'>[] = Array.from({ length: 2000 }, (_, i) => ({
			ts: i,
			level: 'info',
			area: 'test',
			message: String(i)
		}));
		await db.log.bulkAdd(records);
		const l = createLogger({ repos, secrets: () => [], now: () => 5000 });
		for (let i = 0; i < TRIM_EVERY; i++) await l.info('test', `neu ${i}`);
		expect(await repos.log.count()).toBe(2000);
		// Die ältesten Einträge sind weg, die neuesten da.
		const recent = await repos.log.recent(1);
		expect(recent[0]?.message).toBe(`neu ${TRIM_EVERY - 1}`);
		expect((await db.log.orderBy('ts').first())?.ts).toBeGreaterThanOrEqual(TRIM_EVERY);
	});

	it('wirft nie, wenn das Schreiben scheitert', async () => {
		const broken = createLogger({
			repos: { log: { ...repos.log, add: () => Promise.reject(new Error('voll')) } },
			secrets: () => [],
			now: () => 0
		});
		await expect(broken.error('app', 'x')).resolves.toBeUndefined();
	});
});

describe('installErrorCapture', () => {
	it('protokolliert unbehandelte Fehler und abgelehnte Zusagen und lässt sich entfernen', async () => {
		const listeners = new Map<string, (event: never) => void>();
		const target = {
			addEventListener: (type: string, fn: (event: never) => void) => listeners.set(type, fn),
			removeEventListener: (type: string) => listeners.delete(type)
		};
		const l = createLogger({ repos, secrets: () => [TEST_KEY], now: () => 1 });
		const remove = installErrorCapture(target as never, l);
		listeners.get('error')?.({
			message: `kaputt ${TEST_KEY}`,
			filename: 'https://x.test/app/chunk.js',
			lineno: 7
		} as never);
		listeners.get('unhandledrejection')?.({ reason: new Error('abgelehnt') } as never);
		await new Promise((r) => setTimeout(r, 50));
		const entries = await repos.log.recent(10);
		expect(entries.map((e) => e.message).sort()).toEqual(['uncaught', 'unhandled-rejection']);
		expect(JSON.stringify(entries)).not.toContain(TEST_KEY);
		expect(JSON.stringify(entries)).toContain('chunk.js');
		remove();
		expect(listeners.size).toBe(0);
	});

	it('beschreibt Gründe unterschiedlicher Art', () => {
		expect(describeReason('text')).toEqual({ name: 'Rejection', message: 'text' });
		expect(describeReason(new TypeError('x'))).toEqual({ name: 'TypeError', message: 'x' });
	});
});

describe('Export (FR-702)', () => {
	const info: DiagnosticsInfo = {
		appVersion: '1.2.3',
		serviceWorker: { controlled: true, updateWaiting: false, cache: 'cache-1' },
		online: true,
		storage: {
			persisted: true,
			usageBytes: 10,
			quotaBytes: 100,
			downloadedBytes: 5,
			downloads: 1,
			backend: 'opfs'
		},
		kavitaVersion: '0.9.1.4',
		device: {
			userAgent: 'Test',
			language: 'de',
			standalone: true,
			touchPoints: 5,
			viewport: '820x1180'
		},
		outbox: { pending: 0, failing: 0 }
	};

	it('enthält den Test-Key nicht, auch wenn er in Einträgen und Angaben steckt', () => {
		const entries: LogRecord[] = [
			{
				ts: 1,
				level: 'error',
				area: 'net',
				message: `Antwort 401 für ?apiKey=${TEST_KEY}`,
				context: { authKey: TEST_KEY, text: `Key ${TEST_KEY}` }
			},
			{ ts: 2, level: 'info', area: `bereich-${TEST_KEY}`, message: 'ok' }
		];
		const data = buildDiagnosticsExport({
			info: { ...info, kavitaVersion: `v ${TEST_KEY}` },
			entries,
			secrets: [TEST_KEY],
			now: 1_700_000_000_000
		});
		const text = serializeExport(data, [TEST_KEY]);
		expect(text).not.toContain(TEST_KEY);
		expect(text).toContain('pagefliqqer-diagnostics');
		expect(JSON.parse(text).log).toHaveLength(2);
	});

	it('ist gültiges JSON mit Zeitstempel und Protokoll', () => {
		const data = buildDiagnosticsExport({ info, entries: [], secrets: [], now: 0 });
		const parsed = JSON.parse(serializeExport(data, [])) as { createdAt: string; version: number };
		expect(parsed.createdAt).toBe('1970-01-01T00:00:00.000Z');
		expect(parsed.version).toBe(1);
	});
});
