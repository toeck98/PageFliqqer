// Download-Regeln und automatisches Löschen (T-602, FR-602, FR-603).
//
// Eine Regel gilt für eine Serie oder eine Leseliste:
//   - keepNextUnread = N: die nächsten N noch nicht gelesenen Kapitel (Einträge) sind auf dem Gerät oder
//     eingereiht. Das angefangene Kapitel zählt als ungelesen und steht damit vorn.
//   - deleteAfterRead: vollständig gelesene und abgeglichene Kapitel werden gelöscht, sofern sie nicht
//     angepinnt sind und kein offener Eintrag in der Outbox auf sie wartet.
//
// Die Entscheidungen sind reine Funktionen; das Lesen und Anwenden (Dexie, Engine) liegt in
// rules-runner.ts. Gewertet wird nur, wenn die App online ist.

import { chapterProgress, type ReadState } from '#lib/library/progress.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { DownloadRecord, DownloadRuleRecord, ProgressRecord } from '#lib/storage/schema.ts';

/** Obergrenze für "N ungelesene bereithalten" (schützt vor Tippfehlern, die den Speicher füllen). */
export const MAX_KEEP_NEXT = 50;
export const DEFAULT_KEEP_NEXT = 3;

/** Ein Element in Lesereihenfolge: ein Kapitel einer Serie oder ein Eintrag einer Leseliste. */
export interface RuleItem {
	chapterKey: ContentKey;
	pages: number;
	/** Gelesene Seiten laut Quelle. */
	pagesRead?: number;
	/** Lokaler Lesestand; ein offener (dirty) Stand geht vor den Serverstand. */
	progress?: Pick<ProgressRecord, 'pageNum' | 'dirty'>;
}

export type RuleDownload = Pick<DownloadRecord, 'state' | 'pinned'>;

export interface RuleInput {
	rule: Pick<DownloadRuleRecord, 'keepNextUnread' | 'deleteAfterRead' | 'enabled'>;
	/** In Lesereihenfolge. */
	items: readonly RuleItem[];
	downloads: ReadonlyMap<ContentKey, RuleDownload>;
	/** Kapitel, auf die ein offener Eintrag der Outbox wartet (Lesestand, Gelesen-Status, Lesezeichen). */
	pending: ReadonlySet<ContentKey>;
	online: boolean;
}

export interface RulePlan {
	/** Kapitel, die eingereiht werden sollen (Herkunft 'rule'), in Lesereihenfolge. */
	enqueue: ContentKey[];
	/** Kapitel, die gelöscht werden sollen. */
	remove: ContentKey[];
}

export const EMPTY_PLAN: RulePlan = { enqueue: [], remove: [] };

/** Lesezustand eines Elements (lokaler offener Stand vor Serverstand). */
export function itemState(item: RuleItem): ReadState {
	return chapterProgress(item.pages, item.pagesRead ?? 0, item.progress).state;
}

/** Zahl in den erlaubten Bereich 0 bis MAX_KEEP_NEXT (ganzzahlig) bringen. */
export function clampKeepNext(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_KEEP_NEXT;
	return Math.min(MAX_KEEP_NEXT, Math.max(0, Math.trunc(value)));
}

/**
 * Ist das Kapitel abgeglichen? Ein Kapitel mit offenem Outbox-Eintrag oder offenem lokalem Stand ist es
 * nicht: Ein Löschen ginge vor dem Abgleich verloren (FR-603: nie bei offenem Eintrag).
 */
export function isSynced(item: RuleItem, pending: ReadonlySet<ContentKey>): boolean {
	return !pending.has(item.chapterKey) && item.progress?.dirty !== true;
}

/** Kann dieses Kapitel automatisch gelöscht werden? */
export function isDeletable(
	item: RuleItem,
	download: RuleDownload | undefined,
	pending: ReadonlySet<ContentKey>
): boolean {
	return (
		download?.state === 'complete' &&
		!download.pinned &&
		itemState(item) === 'read' &&
		isSynced(item, pending)
	);
}

/**
 * Plan einer Regel. Eingereiht wird nur online und nur, was fehlt: Ein Kapitel mit Download-Eintrag in
 * jedem Zustand gilt als vorhanden; auch ein fehlgeschlagenes, damit die Auswertung nach jedem Abgleich
 * es nicht in einer Schleife neu startet (der Nutzer kann es von Hand wiederholen).
 */
export function evaluateRule(input: RuleInput): RulePlan {
	const { rule, items, downloads, pending } = input;
	if (!rule.enabled || !input.online) return { enqueue: [], remove: [] };

	const remove: ContentKey[] = [];
	if (rule.deleteAfterRead) {
		for (const item of items) {
			if (isDeletable(item, downloads.get(item.chapterKey), pending)) remove.push(item.chapterKey);
		}
	}

	const enqueue: ContentKey[] = [];
	const want = clampKeepNext(rule.keepNextUnread);
	if (want > 0) {
		const unread = items.filter((item) => itemState(item) !== 'read').slice(0, want);
		for (const item of unread) {
			if (!downloads.has(item.chapterKey)) enqueue.push(item.chapterKey);
		}
	}
	return { enqueue, remove };
}

/**
 * Fasst die Pläne mehrerer Regeln zusammen (ohne Doppelte, Reihenfolge bleibt). Löschen genügt, wenn
 * irgendeine Regel es verlangt. Ein Kapitel kann nie zugleich eingereiht und gelöscht werden, weil das
 * eine ungelesen, das andere gelesen voraussetzt.
 */
export function mergePlans(plans: readonly RulePlan[]): RulePlan {
	return {
		enqueue: [...new Set(plans.flatMap((p) => p.enqueue))],
		remove: [...new Set(plans.flatMap((p) => p.remove))]
	};
}
