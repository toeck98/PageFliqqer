// Pflege der Downloads (T-602, T-611): wertet Download-Regeln aus, löscht Gelesenes automatisch und hält das
// Speicherbudget ein. Läuft nach jedem Abgleich, beim App-Start und vor jedem Download.
//
// Die Entscheidungen stehen in rules.ts und storage/budget.ts (reine Funktionen). Dieses Modul liest die
// Daten aus Dexie, ruft die Entscheidung auf und führt sie über die Download-Engine aus. Alle
// Abhängigkeiten werden eingespeist, damit der Ablauf ohne Browser testbar ist.

import { chapterProgress, type ReadState } from '#lib/library/progress.ts';
import { orderSeriesChapters } from '#lib/reader/context.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import {
	budgetBytes,
	estimateNeed,
	planCleanup,
	toCandidates,
	type CleanupPlan
} from '#lib/storage/budget.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { DownloadRecord, DownloadRuleRecord, LogLevel } from '#lib/storage/schema.ts';
import { chapterKeysOf } from '#lib/sync/actions.ts';
import { SETTINGS, readSetting } from '#lib/app/settings.ts';
import { READ_AHEAD_RESERVE_BYTES } from './read-ahead.ts';
import { evaluateRule, mergePlans, type RuleItem } from './rules.ts';

export type MaintenanceRepos = Pick<
	Repos,
	| 'downloads'
	| 'downloadRules'
	| 'chapters'
	| 'volumes'
	| 'readingLists'
	| 'progress'
	| 'outbox'
	| 'settings'
>;

export interface MaintenanceDeps {
	repos: MaintenanceRepos;
	engine: {
		enqueueMany(
			keys: readonly ContentKey[],
			options: { origin: 'rule' }
		): Promise<{ queued: unknown[]; failed: { key: ContentKey; error: unknown }[] }>;
		remove(key: ContentKey): Promise<void>;
	};
	isOnline(): boolean;
	/** Freier Speicher laut Browser in Byte; null, wenn unbekannt. */
	freeBytes(): Promise<number | null>;
	/** Kapitel, die nie automatisch entfernt werden dürfen (das gerade geöffnete). */
	protectedKeys?(): ReadonlySet<ContentKey>;
	/** Protokoll (Bereich "downloads"); Fehler beim Schreiben spielen keine Rolle. */
	log?(level: LogLevel, message: string, context?: Record<string, unknown>): void;
}

/** Kapitel, auf deren Abgleich noch etwas wartet: Outbox-Einträge jeder Art und offene Lesestände. */
export async function pendingChapterKeys(
	repos: Pick<Repos, 'outbox' | 'progress'>
): Promise<Set<ContentKey>> {
	const kinds = [
		'progress',
		'mark-read',
		'bookmark',
		'unbookmark',
		'rating',
		'annotation'
	] as const;
	const lists = await Promise.all(kinds.map((kind) => repos.outbox.byKind(kind)));
	const keys = new Set<ContentKey>();
	for (const entry of lists.flat()) for (const key of chapterKeysOf(entry)) keys.add(key);
	for (const record of await repos.progress.dirty()) keys.add(record.chapterId);
	return keys;
}

/** Die Elemente einer Regel in Lesereihenfolge (Kapitel einer Serie oder Einträge einer Leseliste). */
export async function loadRuleItems(
	repos: Pick<Repos, 'chapters' | 'volumes' | 'readingLists' | 'progress'>,
	rule: Pick<DownloadRuleRecord, 'seriesId' | 'readingListId'>
): Promise<RuleItem[]> {
	let base: { chapterKey: ContentKey; pages: number; pagesRead?: number }[] = [];
	if (rule.seriesId) {
		const [volumes, chapters] = await Promise.all([
			repos.volumes.bySeries(rule.seriesId),
			repos.chapters.bySeries(rule.seriesId)
		]);
		base = orderSeriesChapters(volumes, chapters).map((c) => ({
			chapterKey: c.id,
			pages: c.pages,
			pagesRead: c.pagesRead
		}));
	} else if (rule.readingListId) {
		base = (await repos.readingLists.items(rule.readingListId)).map((item) => ({
			chapterKey: item.chapterId,
			pages: item.pagesTotal,
			pagesRead: item.pagesRead
		}));
	}
	const progress = await repos.progress.getMany(base.map((b) => b.chapterKey));
	return base.map((b, index) => {
		const local = progress[index];
		return { ...b, progress: local ? { pageNum: local.pageNum, dirty: local.dirty } : undefined };
	});
}

export interface RulesResult {
	/** Warum nichts gewertet wurde. */
	skipped?: 'offline' | 'no-rules';
	enqueued: ContentKey[];
	removed: ContentKey[];
	/** Das Einreihen unterblieb, weil Budget oder freier Speicher nicht reichen. */
	blocked?: 'budget' | 'space';
}

/** Wertet alle aktiven Regeln aus und führt aus, was sich ergibt. */
export async function runRules(deps: MaintenanceDeps): Promise<RulesResult> {
	const { repos, engine } = deps;
	const result: RulesResult = { enqueued: [], removed: [] };
	if (!deps.isOnline()) return { ...result, skipped: 'offline' };

	const rules = (await repos.downloadRules.list()).filter((rule) => rule.enabled);
	if (rules.length === 0) return { ...result, skipped: 'no-rules' };

	const downloads = await repos.downloads.list();
	const byKey = new Map(downloads.map((d) => [d.chapterId, d]));
	const pending = await pendingChapterKeys(repos);
	const protectedKeys = deps.protectedKeys?.() ?? new Set<ContentKey>();

	const plans = [];
	const itemPages = new Map<ContentKey, number>();
	for (const rule of rules) {
		const items = await loadRuleItems(repos, rule);
		for (const item of items) itemPages.set(item.chapterKey, item.pages);
		plans.push(evaluateRule({ rule, items, downloads: byKey, pending, online: true }));
	}
	const plan = mergePlans(plans);

	// Erst löschen, das schafft Platz; das geöffnete Kapitel bleibt.
	for (const key of plan.remove) {
		if (protectedKeys.has(key)) continue;
		await engine.remove(key);
		result.removed.push(key);
	}
	if (result.removed.length > 0)
		deps.log?.('info', 'rules-removed', { count: result.removed.length });

	if (plan.enqueue.length > 0) {
		const complete = (await repos.downloads.list()).filter((d) => d.state === 'complete');
		const need = plan.enqueue.reduce(
			(sum, key) => sum + estimateNeed(null, itemPages.get(key) ?? 0, complete),
			0
		);
		const cleanup = await enforceBudget(deps, { needBytes: need });
		if (!cleanup.fits) {
			deps.log?.('warn', 'rules-blocked', { reason: 'budget', overBy: cleanup.overBy });
			return { ...result, blocked: 'budget' };
		}
		const free = await deps.freeBytes();
		if (free !== null && free < need + READ_AHEAD_RESERVE_BYTES) {
			deps.log?.('warn', 'rules-blocked', { reason: 'space' });
			return { ...result, blocked: 'space' };
		}
		const { failed } = await engine.enqueueMany(plan.enqueue, { origin: 'rule' });
		const failedKeys = new Set(failed.map((f) => f.key));
		result.enqueued = plan.enqueue.filter((key) => !failedKeys.has(key));
		deps.log?.('info', 'rules-enqueued', { count: result.enqueued.length });
	}
	return result;
}

// ---- Speicherbudget ----------------------------------------------------------------------------

export interface BudgetResult extends CleanupPlan {
	/** Obergrenze in Byte; null: keine gesetzt. */
	budget: number | null;
	/** Entfernte Kapitel. */
	removed: ContentKey[];
}

/** Lesezustände der Kapitel (lokaler offener Stand vor Serverstand). */
async function readStatesOf(
	repos: Pick<Repos, 'chapters' | 'progress'>,
	downloads: readonly DownloadRecord[]
): Promise<Map<ContentKey, ReadState>> {
	const keys = downloads.map((d) => d.chapterId);
	const [chapters, progress] = await Promise.all([
		repos.chapters.getMany(keys),
		repos.progress.getMany(keys)
	]);
	const states = new Map<ContentKey, ReadState>();
	keys.forEach((key, index) => {
		const chapter = chapters[index];
		if (chapter) {
			states.set(
				key,
				chapterProgress(chapter.pages, chapter.pagesRead ?? 0, progress[index]).state
			);
		}
	});
	return states;
}

/**
 * Hält das Speicherbudget ein: Passt `belegt + needBytes` nicht hinein, werden Kapitel in der Reihenfolge
 * aus budget.ts entfernt. Reicht das nicht, bleibt alles stehen und `fits` ist false (die Warteschlange
 * hält dann an, FR-616).
 */
export async function enforceBudget(
	deps: MaintenanceDeps,
	options: { needBytes?: number } = {}
): Promise<BudgetResult> {
	const { repos, engine } = deps;
	const budget = budgetBytes(await readSetting(repos, SETTINGS.storageBudgetGb));
	const empty: BudgetResult = {
		remove: [],
		freedBytes: 0,
		usedAfter: 0,
		fits: true,
		overBy: 0,
		budget,
		removed: []
	};
	if (budget === null) return empty;

	const downloads = await repos.downloads.list();
	const usedBytes = downloads.reduce((sum, d) => sum + d.bytes, 0);
	const candidates = toCandidates(
		downloads,
		await readStatesOf(repos, downloads),
		await pendingChapterKeys(repos)
	);
	const plan = planCleanup({
		candidates,
		usedBytes,
		budgetBytes: budget,
		needBytes: options.needBytes,
		protectedKeys: deps.protectedKeys?.()
	});
	const removed: ContentKey[] = [];
	for (const key of plan.remove) {
		await engine.remove(key);
		removed.push(key);
	}
	if (removed.length > 0) {
		deps.log?.('info', 'budget-cleanup', { count: removed.length, freedBytes: plan.freedBytes });
	}
	if (!plan.fits) deps.log?.('warn', 'budget-exceeded', { overBy: plan.overBy });
	return { ...plan, budget, removed };
}

/**
 * Vor dem Start eines Downloads: Platz im Budget schaffen. Gibt 'over-budget' zurück, wenn das nicht
 * gelingt; die Engine hält dann an und meldet es.
 */
export async function beforeDownload(
	deps: MaintenanceDeps,
	record: Pick<DownloadRecord, 'chapterId' | 'unitsTotal'>,
	sourceEstimate: number | null
): Promise<'ok' | 'over-budget'> {
	const complete = (await deps.repos.downloads.list()).filter((d) => d.state === 'complete');
	const need = estimateNeed(sourceEstimate, record.unitsTotal, complete);
	// Das Kapitel selbst darf nicht aufgeräumt werden, auch wenn es schon Teile belegt.
	const own = new Set<ContentKey>([record.chapterId, ...(deps.protectedKeys?.() ?? [])]);
	const result = await enforceBudget({ ...deps, protectedKeys: () => own }, { needBytes: need });
	return result.fits ? 'ok' : 'over-budget';
}

// ---- Auslöser ----------------------------------------------------------------------------------

export type MaintenanceReason = 'start' | 'sync' | 'reader' | 'manual' | 'settings';

export interface MaintenanceRunner {
	/** Läuft höchstens einmal gleichzeitig; Aufrufe während eines Laufs lösen genau einen weiteren aus. */
	run(reason: MaintenanceReason): Promise<void>;
}

/** Ein Lauf: Regeln auswerten (online), danach das Budget prüfen. */
export function createMaintenanceRunner(
	deps: MaintenanceDeps,
	options: { onResult?: (rules: RulesResult, budget: BudgetResult) => void } = {}
): MaintenanceRunner {
	let running: Promise<void> | null = null;
	let again = false;

	async function once(): Promise<void> {
		try {
			const rules = await runRules(deps);
			const budget = await enforceBudget(deps);
			options.onResult?.(rules, budget);
		} catch (error) {
			deps.log?.('error', 'maintenance-failed', {
				error: error instanceof Error ? error.name : 'Error'
			});
		}
	}

	return {
		run() {
			if (running) {
				again = true;
				return running;
			}
			running = (async () => {
				do {
					again = false;
					await once();
				} while (again);
			})().finally(() => {
				running = null;
			});
			return running;
		}
	};
}
