import { describe, expect, it } from 'vitest';
import {
	DEFAULT_BYTES_PER_UNIT,
	GB,
	MAX_BUDGET_GB,
	budgetBytes,
	cleanupOrder,
	estimateNeed,
	isRemovable,
	planCleanup,
	toCandidates,
	type CleanupCandidate
} from './budget.ts';

const MB = 1_000_000;

function cand(key: string, over: Partial<CleanupCandidate> = {}): CleanupCandidate {
	return {
		chapterKey: `kavita:${key}`,
		bytes: 100 * MB,
		origin: 'ahead',
		state: 'complete',
		pinned: false,
		readState: 'read',
		pending: false,
		lastOpenedAt: 1000,
		...over
	};
}

describe('Budget in Byte', () => {
	it('rechnet GB in Byte um, ohne Angabe ist es unbegrenzt', () => {
		expect(budgetBytes(2)).toBe(2 * GB);
		expect(budgetBytes(null)).toBeNull();
		expect(budgetBytes(0)).toBeNull();
		expect(budgetBytes(-1)).toBeNull();
		expect(budgetBytes(NaN)).toBeNull();
	});

	it('begrenzt auf einen sinnvollen Bereich', () => {
		expect(budgetBytes(1_000_000)).toBe(MAX_BUDGET_GB * GB);
		expect(budgetBytes(0.001)).toBe(0.1 * GB);
	});
});

describe('Was automatisch entfernt werden darf (FR-616)', () => {
	it('nie Angepinntes', () => {
		expect(isRemovable(cand('1', { pinned: true }))).toBe(false);
	});

	it('nie Inhalte mit ausstehendem Lesestand', () => {
		expect(isRemovable(cand('1', { pending: true }))).toBe(false);
	});

	it('nie nicht fertige Downloads', () => {
		for (const state of ['queued', 'running', 'paused', 'error'] as const) {
			expect(isRemovable(cand('1', { state }))).toBe(false);
		}
	});

	it('nie das gerade geöffnete Kapitel', () => {
		expect(isRemovable(cand('1'), new Set(['kavita:1']))).toBe(false);
	});

	it('Gelesenes jeder Herkunft darf gehen', () => {
		for (const origin of ['ahead', 'rule', 'trip', 'list', 'manual'] as const) {
			expect(isRemovable(cand('1', { origin }))).toBe(true);
		}
	});

	it('Ungelesenes und Angefangenes nur, wenn es automatisch geladen wurde', () => {
		for (const readState of ['unread', 'reading'] as const) {
			expect(isRemovable(cand('1', { readState, origin: 'ahead' }))).toBe(true);
			expect(isRemovable(cand('1', { readState, origin: 'rule' }))).toBe(true);
			expect(isRemovable(cand('1', { readState, origin: 'trip' }))).toBe(false);
			expect(isRemovable(cand('1', { readState, origin: 'list' }))).toBe(false);
			expect(isRemovable(cand('1', { readState, origin: 'manual' }))).toBe(false);
		}
	});
});

describe('Reihenfolge des Aufräumens', () => {
	it('zuerst nach Herkunft: ahead, rule, trip, list, manual', () => {
		const order = cleanupOrder([
			cand('m', { origin: 'manual' }),
			cand('l', { origin: 'list' }),
			cand('t', { origin: 'trip' }),
			cand('r', { origin: 'rule' }),
			cand('a', { origin: 'ahead' })
		]).map((c) => c.chapterKey);
		expect(order).toEqual(['kavita:a', 'kavita:r', 'kavita:t', 'kavita:l', 'kavita:m']);
	});

	it('innerhalb der Herkunft gelesen vor angefangen vor ungelesen', () => {
		const order = cleanupOrder([
			cand('u', { readState: 'unread' }),
			cand('r', { readState: 'read' }),
			cand('g', { readState: 'reading' })
		]).map((c) => c.chapterKey);
		expect(order).toEqual(['kavita:r', 'kavita:g', 'kavita:u']);
	});

	it('bei gleichem Rang zuerst, was am längsten nicht geöffnet wurde', () => {
		const order = cleanupOrder([
			cand('neu', { lastOpenedAt: 3000 }),
			cand('alt', { lastOpenedAt: 1000 }),
			cand('mitte', { lastOpenedAt: 2000 })
		]).map((c) => c.chapterKey);
		expect(order).toEqual(['kavita:alt', 'kavita:mitte', 'kavita:neu']);
	});

	it('Herkunft schlägt Lesestatus und Alter', () => {
		const order = cleanupOrder([
			cand('manual-alt', { origin: 'manual', lastOpenedAt: 1 }),
			cand('ahead-neu', { origin: 'ahead', lastOpenedAt: 9999 })
		]).map((c) => c.chapterKey);
		expect(order).toEqual(['kavita:ahead-neu', 'kavita:manual-alt']);
	});

	it('lässt nicht entfernbare Kapitel aus', () => {
		const order = cleanupOrder([cand('a', { pinned: true }), cand('b')]).map((c) => c.chapterKey);
		expect(order).toEqual(['kavita:b']);
	});
});

describe('Aufräumplan', () => {
	const three = [
		cand('1', { lastOpenedAt: 1 }),
		cand('2', { lastOpenedAt: 2 }),
		cand('3', { lastOpenedAt: 3 })
	];

	it('ohne Budget oder unter dem Budget ist nichts zu tun', () => {
		expect(
			planCleanup({ candidates: three, usedBytes: 300 * MB, budgetBytes: null }).remove
		).toEqual([]);
		const plan = planCleanup({ candidates: three, usedBytes: 300 * MB, budgetBytes: 400 * MB });
		expect(plan).toMatchObject({ remove: [], fits: true, overBy: 0 });
	});

	it('entfernt nur so viel, wie nötig ist', () => {
		const plan = planCleanup({ candidates: three, usedBytes: 300 * MB, budgetBytes: 250 * MB });
		expect(plan.remove).toEqual(['kavita:1']);
		expect(plan).toMatchObject({ fits: true, freedBytes: 100 * MB, usedAfter: 200 * MB });
	});

	it('berücksichtigt den Platz für den bevorstehenden Download', () => {
		const plan = planCleanup({
			candidates: three,
			usedBytes: 300 * MB,
			budgetBytes: 350 * MB,
			needBytes: 120 * MB
		});
		expect(plan.remove).toEqual(['kavita:1']);
		expect(plan.usedAfter + 120 * MB).toBeLessThanOrEqual(350 * MB);
	});

	it('reicht das Aufräumen nicht, bleibt alles stehen und es wird gemeldet', () => {
		const plan = planCleanup({
			candidates: [cand('1'), cand('2', { pinned: true, bytes: 500 * MB })],
			usedBytes: 600 * MB,
			budgetBytes: 300 * MB
		});
		expect(plan.remove).toEqual([]);
		expect(plan.fits).toBe(false);
		expect(plan.overBy).toBe(300 * MB);
	});

	it('Angepinntes und Ausstehendes bleiben auch bei knappem Budget', () => {
		const plan = planCleanup({
			candidates: [cand('1', { pinned: true }), cand('2', { pending: true }), cand('3')],
			usedBytes: 300 * MB,
			budgetBytes: 200 * MB
		});
		expect(plan.remove).toEqual(['kavita:3']);
		expect(plan.remove).not.toContain('kavita:1');
		expect(plan.remove).not.toContain('kavita:2');
	});

	it('der Bedarf allein kann das Budget sprengen', () => {
		const plan = planCleanup({
			candidates: three,
			usedBytes: 0,
			budgetBytes: 100 * MB,
			needBytes: 500 * MB
		});
		expect(plan.fits).toBe(false);
		expect(plan.overBy).toBe(400 * MB);
	});
});

describe('Platzbedarf schätzen', () => {
	it('bevorzugt die Schätzung der Quelle', () => {
		expect(estimateNeed(50 * MB, 10, [])).toBe(50 * MB);
	});

	it('sonst mittlere Größe je Seite der geladenen Kapitel', () => {
		expect(
			estimateNeed(null, 20, [
				{ bytes: 10 * MB, unitsTotal: 10 },
				{ bytes: 30 * MB, unitsTotal: 10 }
			])
		).toBe(40 * MB); // mittlere Größe 2 MB je Seite, 20 Seiten
	});

	it('sonst der Standardwert; ungültige Schätzungen zählen nicht', () => {
		expect(estimateNeed(null, 10, [])).toBe(10 * DEFAULT_BYTES_PER_UNIT);
		expect(estimateNeed(0, 10, [])).toBe(10 * DEFAULT_BYTES_PER_UNIT);
		expect(estimateNeed(NaN, 4, [])).toBe(4 * DEFAULT_BYTES_PER_UNIT);
	});
});

describe('Kandidaten aus Download-Einträgen', () => {
	it('übernimmt Zustand und nimmt als letztes Öffnen das Lesen, sonst den Abschluss', () => {
		const base = {
			seriesId: 'kavita:1',
			volumeId: 'kavita:1',
			libraryId: 'kavita:1',
			kind: 'image' as const,
			state: 'complete' as const,
			unitsTotal: 10,
			unitsDone: 10,
			bytes: 5,
			createdAt: 10,
			pinned: false,
			origin: 'rule' as const,
			error: null
		};
		const [a, b, c] = toCandidates(
			[
				{ ...base, chapterId: 'kavita:1', completedAt: 50, lastReadAt: 90 },
				{ ...base, chapterId: 'kavita:2', completedAt: 50, lastReadAt: null },
				{ ...base, chapterId: 'kavita:3', completedAt: null, lastReadAt: null }
			],
			new Map([['kavita:1', 'reading' as const]]),
			new Set(['kavita:2'])
		);
		expect(a).toMatchObject({ lastOpenedAt: 90, readState: 'reading', pending: false });
		expect(b).toMatchObject({ lastOpenedAt: 50, readState: 'unread', pending: true });
		expect(c?.lastOpenedAt).toBe(10);
	});
});
