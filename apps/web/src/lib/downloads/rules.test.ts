import { describe, expect, it } from 'vitest';
import {
	DEFAULT_KEEP_NEXT,
	MAX_KEEP_NEXT,
	clampKeepNext,
	evaluateRule,
	isDeletable,
	isSynced,
	itemState,
	mergePlans,
	type RuleDownload,
	type RuleInput,
	type RuleItem
} from './rules.ts';

const item = (n: number, extra: Partial<RuleItem> = {}): RuleItem => ({
	chapterKey: `kavita:${n}`,
	pages: 10,
	pagesRead: 0,
	...extra
});
const read = (n: number, extra: Partial<RuleItem> = {}) => item(n, { pagesRead: 10, ...extra });
const complete = (pinned = false): RuleDownload => ({ state: 'complete', pinned });

function input(over: Partial<RuleInput> & Pick<RuleInput, 'items'>): RuleInput {
	return {
		rule: { keepNextUnread: 2, deleteAfterRead: false, enabled: true },
		downloads: new Map(),
		pending: new Set(),
		online: true,
		...over
	};
}

describe('Lesezustand', () => {
	it('unterscheidet ungelesen, angefangen und gelesen', () => {
		expect(itemState(item(1))).toBe('unread');
		expect(itemState(item(1, { pagesRead: 3 }))).toBe('reading');
		expect(itemState(read(1))).toBe('read');
	});

	it('ein offener lokaler Stand geht vor dem Serverstand', () => {
		expect(itemState(item(1, { progress: { pageNum: 10, dirty: true } }))).toBe('read');
		expect(itemState(read(1, { progress: { pageNum: 2, dirty: true } }))).toBe('reading');
	});
});

describe('N ungelesene Kapitel bereithalten (FR-602)', () => {
	it('reiht die nächsten N ungelesenen ein, die noch fehlen', () => {
		const plan = evaluateRule(input({ items: [item(1), item(2), item(3), item(4)] }));
		expect(plan.enqueue).toEqual(['kavita:1', 'kavita:2']);
	});

	it('überspringt Gelesenes: Das angefangene Kapitel steht vorn', () => {
		const plan = evaluateRule(
			input({ items: [read(1), item(2, { pagesRead: 4 }), item(3), item(4)] })
		);
		expect(plan.enqueue).toEqual(['kavita:2', 'kavita:3']);
	});

	it('nach dem Auslesen eines Kapitels wird das nächste fehlende eingereiht', () => {
		const downloads = new Map<string, RuleDownload>([
			['kavita:1', complete()],
			['kavita:2', complete()]
		]);
		const before = evaluateRule(input({ items: [item(1), item(2), item(3)], downloads }));
		expect(before.enqueue).toEqual([]);
		const after = evaluateRule(input({ items: [read(1), item(2), item(3)], downloads }));
		expect(after.enqueue).toEqual(['kavita:3']);
	});

	it('zählt Vorhandenes in jedem Zustand mit, auch eingereihtes und fehlgeschlagenes', () => {
		const downloads = new Map<string, RuleDownload>([
			['kavita:1', { state: 'queued', pinned: false }],
			['kavita:2', { state: 'error', pinned: false }]
		]);
		const plan = evaluateRule(input({ items: [item(1), item(2), item(3)], downloads }));
		expect(plan.enqueue).toEqual([]);
	});

	it('hält höchstens N bereit, nicht N zusätzliche', () => {
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete()]]);
		const plan = evaluateRule(input({ items: [item(1), item(2), item(3)], downloads }));
		expect(plan.enqueue).toEqual(['kavita:2']);
	});

	it('N = 0 reiht nichts ein', () => {
		const plan = evaluateRule(
			input({
				items: [item(1)],
				rule: { keepNextUnread: 0, deleteAfterRead: false, enabled: true }
			})
		);
		expect(plan.enqueue).toEqual([]);
	});

	it('tut offline und bei abgeschalteter Regel nichts', () => {
		const items = [read(1), item(2)];
		const rule = { keepNextUnread: 2, deleteAfterRead: true, enabled: true };
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete()]]);
		expect(evaluateRule(input({ items, rule, downloads, online: false }))).toEqual({
			enqueue: [],
			remove: []
		});
		expect(evaluateRule(input({ items, rule: { ...rule, enabled: false }, downloads }))).toEqual({
			enqueue: [],
			remove: []
		});
	});

	it('nichts zu tun, wenn alles gelesen ist', () => {
		expect(evaluateRule(input({ items: [read(1), read(2)] })).enqueue).toEqual([]);
	});
});

describe('Gelesenes automatisch löschen (FR-603)', () => {
	const rule = { keepNextUnread: 0, deleteAfterRead: true, enabled: true };

	it('löscht gelesene, abgeglichene, nicht angepinnte Kapitel', () => {
		const downloads = new Map<string, RuleDownload>([
			['kavita:1', complete()],
			['kavita:2', complete()]
		]);
		const plan = evaluateRule(input({ rule, items: [read(1), item(2)], downloads }));
		expect(plan.remove).toEqual(['kavita:1']);
	});

	it('löscht nie ein Kapitel mit offenem Outbox-Eintrag', () => {
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete()]]);
		const plan = evaluateRule(
			input({ rule, items: [read(1)], downloads, pending: new Set(['kavita:1']) })
		);
		expect(plan.remove).toEqual([]);
	});

	it('löscht nie ein Kapitel mit offenem lokalem Lesestand', () => {
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete()]]);
		const open = read(1, { progress: { pageNum: 10, dirty: true } });
		expect(evaluateRule(input({ rule, items: [open], downloads })).remove).toEqual([]);
	});

	it('löscht nie Angepinntes', () => {
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete(true)]]);
		expect(evaluateRule(input({ rule, items: [read(1)], downloads })).remove).toEqual([]);
	});

	it('löscht nur fertige Downloads', () => {
		const downloads = new Map<string, RuleDownload>([
			['kavita:1', { state: 'running', pinned: false }],
			['kavita:2', { state: 'paused', pinned: false }]
		]);
		expect(evaluateRule(input({ rule, items: [read(1), read(2)], downloads })).remove).toEqual([]);
	});

	it('löscht nichts ohne die Option', () => {
		const downloads = new Map<string, RuleDownload>([['kavita:1', complete()]]);
		const plan = evaluateRule(
			input({ rule: { ...rule, deleteAfterRead: false }, items: [read(1)], downloads })
		);
		expect(plan.remove).toEqual([]);
	});

	it('hilfsfunktionen beantworten dieselbe Frage einzeln', () => {
		expect(isSynced(read(1), new Set())).toBe(true);
		expect(isSynced(read(1), new Set(['kavita:1']))).toBe(false);
		expect(isDeletable(read(1), undefined, new Set())).toBe(false);
		expect(isDeletable(item(1), complete(), new Set())).toBe(false);
		expect(isDeletable(read(1), complete(), new Set())).toBe(true);
	});
});

describe('mehrere Regeln', () => {
	it('führt Pläne ohne Doppelte zusammen und behält die Reihenfolge', () => {
		expect(
			mergePlans([
				{ enqueue: ['a', 'b'], remove: ['x'] },
				{ enqueue: ['b', 'c'], remove: ['x', 'y'] }
			])
		).toEqual({ enqueue: ['a', 'b', 'c'], remove: ['x', 'y'] });
	});
});

describe('Eingaben', () => {
	it('begrenzt N auf 0 bis ' + MAX_KEEP_NEXT, () => {
		expect(clampKeepNext(-4)).toBe(0);
		expect(clampKeepNext(3.9)).toBe(3);
		expect(clampKeepNext(500)).toBe(MAX_KEEP_NEXT);
		expect(clampKeepNext(NaN)).toBe(DEFAULT_KEEP_NEXT);
	});
});
