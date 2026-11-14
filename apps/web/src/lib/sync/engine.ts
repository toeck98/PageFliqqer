// Sync-Engine (T-306, D-11, Flow F-03, FR-309 bis FR-311): arbeitet die Outbox ab und wendet die
// zeitstempelbasierte Konfliktregel an, bevor sie etwas schreibt.
//
// Je Kapitel mit offenem Stand:
//   1. Serverstand lesen (A-19).
//   2. Ist lastModifiedUtc des Servers neuer als der lokale Zeitstempel (beide in Serverzeit, die
//      Geräteuhr über den Date-Kopf korrigiert), gewinnt der Server: Der lokale Stand wird ersetzt, der
//      Outbox-Eintrag verworfen, der Vorgang im Sync-Protokoll vermerkt.
//   3. Sonst gewinnt der lokale Stand: senden (A-20), Eintrag löschen, dirty = false, den neuen
//      Zeitstempel des Servers merken.
// Fehler: attempts erhöhen, nextAttemptAt mit exponentiellem Abstand setzen. 401 stoppt den Lauf und
// fordert einen neuen Key an. Fehlt das Netz, endet der Lauf ohne Fehlversuch.
//
// Auslöser (D-11): App-Start, Ereignis online, Rückkehr in den Vordergrund, alle 60 s während die App
// offen und online ist, und auf Knopfdruck (ignoriert den Wiederholungsabstand).
//
// Abhängigkeiten (Quelle, Uhr, Zeit, Netz) werden eingespeist; so laufen die Konfliktfälle als Unit-Tests.

import { isAbortError, OfflineError, UnauthorizedError } from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { OutboxRecord, ProgressRecord } from '#lib/storage/schema.ts';
import {
	consolidateOutbox,
	isProgressPayload,
	payloadFromRecord,
	summarizeOutbox,
	syncBackoff
} from './outbox.ts';
import { ACTION_KINDS, runAction } from './actions.ts';
import { serverTimeMs, type ProgressOutboxPayload } from './progress.ts';

export type SyncTrigger = 'start' | 'online' | 'visible' | 'interval' | 'manual';

/**
 * - offline:      kein Netz, Stände bleiben vorgemerkt
 * - pending:      Stände warten auf den Abgleich
 * - running:      ein Abgleich läuft
 * - idle:         alles gemeldet
 * - error:        der letzte Abgleich hatte Fehler (wird wiederholt)
 * - unauthorized: der Key ist ungültig; ohne neuen Key kein Abgleich
 */
export type SyncState = 'offline' | 'pending' | 'running' | 'idle' | 'error' | 'unauthorized';

export interface SyncStatus {
	state: SyncState;
	/** Ausstehende Einträge (inklusive Ständen, die noch auf ihren Eintrag warten). */
	pending: number;
	failing: number;
	/** Ende des letzten Laufs, bei dem alles gemeldet war (Geräteuhr). */
	lastSyncAt: number | null;
	/** Name des letzten Fehlers; nie Adressen oder Schlüssel. */
	lastError: string | null;
}

export interface SyncRunResult {
	trigger: SyncTrigger;
	sent: number;
	serverWon: number;
	failed: number;
	skipped: number;
	stopped: 'offline' | 'unauthorized' | null;
}

/** Nachrichten im Sync-Protokoll (Tabelle log, Bereich "sync"); die Oberfläche übersetzt sie. */
export const SYNC_LOG_AREA = 'sync';
export type SyncLogMessage = 'sent' | 'server-wins' | 'error' | 'unauthorized' | 'skew';

export const DEFAULT_SYNC_INTERVAL_MS = 60_000;

export interface Interval {
	setInterval(callback: () => void, ms: number): unknown;
	clearInterval(handle: unknown): void;
}

export interface SyncEngineDeps {
	repos: Pick<Repos, 'outbox' | 'progress' | 'log'>;
	/** Die Quelle zu einem Kapitelschlüssel; undefined, wenn keine eingerichtet ist. */
	sourceFor(key: ContentKey): ContentSource | undefined;
	clock: {
		toServerTime(deviceMs: number): number;
		toDeviceTime(serverMs: number): number;
	};
	isOnline(): boolean;
	isVisible?(): boolean;
	now(): number;
	/** Der Key wurde abgelehnt: neuen anfordern (führt zur Einrichtung). */
	onUnauthorized?(): void;
	/** Ein Lauf endete mit leerer Outbox (für die Zähler der Sicherung, FR-315). */
	onSynced?(result: SyncRunResult): void;
	scheduler?: Interval;
	intervalMs?: number;
	/** Toleranz der Konfliktregel in ms; Standard 0. */
	toleranceMs?: number;
}

export class SyncEngine {
	readonly #deps: SyncEngineDeps;
	readonly #listeners = new Set<(status: SyncStatus) => void>();
	#running: Promise<SyncRunResult> | null = null;
	#rerun: SyncTrigger | null = null;
	#timer: unknown;
	#status: SyncStatus = {
		state: 'idle',
		pending: 0,
		failing: 0,
		lastSyncAt: null,
		lastError: null
	};
	/** Ergebnis des letzten Laufs, bestimmt 'error' und 'unauthorized'. */
	#last: { failed: number; unauthorized: boolean } = { failed: 0, unauthorized: false };

	constructor(deps: SyncEngineDeps) {
		this.#deps = deps;
	}

	status(): SyncStatus {
		return this.#status;
	}

	subscribe(listener: (status: SyncStatus) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#publish(patch: Partial<SyncStatus>): void {
		this.#status = { ...this.#status, ...patch };
		for (const listener of [...this.#listeners]) listener(this.#status);
	}

	/** Liest Zähler und Netzzustand neu (nach Änderungen an der Outbox, bei Netzwechsel). */
	async refresh(): Promise<void> {
		if (this.#running) return;
		const summary = await summarizeOutbox(this.#deps.repos);
		this.#publish({
			pending: summary.total,
			failing: summary.failing,
			state: this.#idleState(summary.total)
		});
	}

	#idleState(pending: number): SyncState {
		if (this.#last.unauthorized) return 'unauthorized';
		if (!this.#deps.isOnline()) return 'offline';
		if (this.#last.failed > 0) return 'error';
		return pending > 0 ? 'pending' : 'idle';
	}

	// ---- Auslöser -----------------------------------------------------------------------------

	/** App-Start: einmal abgleichen und den 60-Sekunden-Takt beginnen. */
	start(): Promise<SyncRunResult> {
		this.startPeriodic();
		return this.sync('start');
	}

	/** Beendet den Takt (der laufende Abgleich wird zu Ende geführt). */
	stop(): void {
		this.stopPeriodic();
	}

	startPeriodic(): void {
		const scheduler = this.#deps.scheduler;
		if (!scheduler || this.#timer !== undefined) return;
		this.#timer = scheduler.setInterval(() => {
			if (this.#deps.isOnline() && (this.#deps.isVisible?.() ?? true)) void this.sync('interval');
		}, this.#deps.intervalMs ?? DEFAULT_SYNC_INTERVAL_MS);
	}

	stopPeriodic(): void {
		if (this.#timer === undefined) return;
		this.#deps.scheduler?.clearInterval(this.#timer);
		this.#timer = undefined;
	}

	/** Der Browser meldet "online". */
	handleOnline(): Promise<SyncRunResult> {
		return this.sync('online');
	}

	/** Die App ist wieder sichtbar. */
	handleVisible(): Promise<SyncRunResult> {
		return this.sync('visible');
	}

	/** Knopf "Jetzt abgleichen": ignoriert den Wiederholungsabstand. */
	syncNow(): Promise<SyncRunResult> {
		return this.sync('manual');
	}

	/** Gleicht ab. Läuft schon ein Abgleich, folgt danach genau ein weiterer. */
	sync(trigger: SyncTrigger): Promise<SyncRunResult> {
		if (this.#running) {
			this.#rerun = trigger === 'manual' || this.#rerun === 'manual' ? 'manual' : trigger;
			return this.#running;
		}
		const run = this.#runLoop(trigger).finally(() => {
			this.#running = null;
		});
		this.#running = run;
		return run;
	}

	async #runLoop(trigger: SyncTrigger): Promise<SyncRunResult> {
		let result = await this.#run(trigger);
		while (this.#rerun && result.stopped === null) {
			const next = this.#rerun;
			this.#rerun = null;
			result = await this.#run(next);
		}
		this.#rerun = null;
		return result;
	}

	// ---- Ein Lauf -----------------------------------------------------------------------------

	async #run(trigger: SyncTrigger): Promise<SyncRunResult> {
		const { repos } = this.#deps;
		const result: SyncRunResult = {
			trigger,
			sent: 0,
			serverWon: 0,
			failed: 0,
			skipped: 0,
			stopped: null
		};
		if (!this.#deps.isOnline()) {
			result.stopped = 'offline';
			await this.#finish(result);
			return result;
		}
		this.#publish({ state: 'running' });
		const now = this.#deps.now();
		await consolidateOutbox(repos, now);
		const force = trigger === 'manual';
		const isDue = (entry: OutboxRecord) => force || entry.nextAttemptAt <= this.#deps.now();

		const progressEntries = (await repos.outbox.byKind('progress')).filter(isDue);
		const stopped = await this.#process(progressEntries, result, async (entry) => {
			const outcome = await this.#progress(entry);
			if (outcome === 'sent') result.sent++;
			else if (outcome === 'server-wins') result.serverWon++;
			else result.skipped++;
		});

		// Lesezeichen und Gelesen-Status (T-603, T-606): in der Reihenfolge, in der sie entstanden sind.
		if (!stopped) {
			const actions = (await Promise.all(ACTION_KINDS.map((kind) => repos.outbox.byKind(kind))))
				.flat()
				.sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
				.filter(isDue);
			await this.#process(actions, result, async (entry) => {
				const outcome = await runAction(this.#deps.sourceFor(entry.chapterId), entry);
				if (entry.id !== undefined) await repos.outbox.remove(entry.id);
				if (outcome === 'sent') {
					result.sent++;
					await this.#log('sent', { kind: entry.kind, chapterId: entry.chapterId });
				} else {
					result.skipped++;
				}
			});
		}
		await this.#finish(result);
		if (result.stopped === 'unauthorized') this.#deps.onUnauthorized?.();
		return result;
	}

	/**
	 * Arbeitet Einträge der Reihe nach ab und ordnet Fehler ein: 401 und fehlendes Netz beenden den Lauf,
	 * andere Fehler merken einen Versuch und den nächsten Termin. Gibt true zurück, wenn der Lauf endet.
	 */
	async #process(
		entries: OutboxRecord[],
		result: SyncRunResult,
		handle: (entry: OutboxRecord) => Promise<void>
	): Promise<boolean> {
		for (const entry of entries) {
			try {
				await handle(entry);
			} catch (error) {
				if (error instanceof UnauthorizedError) {
					result.stopped = 'unauthorized';
					await this.#log('unauthorized', {});
					return true;
				}
				if (error instanceof OfflineError || isAbortError(error)) {
					result.stopped = 'offline';
					return true;
				}
				result.failed++;
				const name = error instanceof Error ? error.name : 'Error';
				if (entry.id !== undefined) {
					await this.#deps.repos.outbox.recordFailure(
						entry.id,
						name,
						this.#deps.now() + syncBackoff(entry.attempts + 1)
					);
				}
				await this.#log('error', { chapterId: entry.chapterId, error: name });
			}
		}
		return false;
	}

	async #finish(result: SyncRunResult): Promise<void> {
		this.#last = {
			failed: result.failed,
			unauthorized: result.stopped === 'unauthorized'
		};
		const summary = await summarizeOutbox(this.#deps.repos);
		const clean = result.stopped === null && result.failed === 0 && summary.total === 0;
		this.#publish({
			pending: summary.total,
			failing: summary.failing,
			state: this.#idleState(summary.total),
			lastError: result.failed > 0 ? this.#status.lastError : null,
			...(clean ? { lastSyncAt: this.#deps.now() } : {})
		});
		if (clean) this.#deps.onSynced?.(result);
	}

	async #log(message: SyncLogMessage, context: Record<string, unknown>): Promise<void> {
		if (message === 'error' && typeof context.error === 'string') {
			this.#publish({ lastError: context.error });
		}
		await this.#deps.repos.log
			.add('info', SYNC_LOG_AREA, message, context, this.#deps.now())
			.catch(() => undefined);
	}

	/** Gleicht ein Kapitel ab. Wirft bei Netz-, Key- und anderen Fehlern; der Aufrufer ordnet sie ein. */
	async #progress(entry: OutboxRecord): Promise<'sent' | 'server-wins' | 'skipped'> {
		const { repos, clock } = this.#deps;
		const chapterKey = entry.chapterId;
		const local = await repos.progress.get(chapterKey);

		// Der aktuellste bekannte lokale Stand: Eintrag oder, falls neuer, der Lesestand selbst.
		let stand: ProgressOutboxPayload | undefined = isProgressPayload(entry.payload)
			? entry.payload
			: undefined;
		if (local?.dirty && (!stand || local.updatedAtLocal > stand.updatedAtLocal)) {
			stand = payloadFromRecord(local);
		}
		// Ein Eintrag, den der lokale Stand schon überholt hat und der nichts Neues meldet, ist veraltet.
		if (!stand || (local && !local.dirty && local.updatedAtLocal >= stand.updatedAtLocal)) {
			await this.#dropEntry(entry, Number.POSITIVE_INFINITY);
			return 'skipped';
		}

		const source = this.#deps.sourceFor(chapterKey);
		if (!source || !source.capabilities.progressSync) {
			// Quellen ohne Abgleich überspringt die Engine (F-06); der Stand bleibt lokal.
			await this.#dropEntry(entry, Number.POSITIVE_INFINITY);
			if (local?.dirty) await repos.progress.clearDirty(chapterKey, local.serverLastModifiedUtc);
			return 'skipped';
		}

		const server = await source.getProgress(chapterKey);
		const serverMs = serverTimeMs(server.lastModifiedUtc);
		// Ein Eintrag aus der Zeit vor dem Lesen ("0001-01-01") ist kein Stand.
		const serverHasState = Number.isFinite(serverMs) && serverMs > 0;
		const localServerTime = clock.toServerTime(stand.updatedAtLocal);
		const unchangedSinceLastSync =
			local?.serverLastModifiedUtc != null &&
			local.serverLastModifiedUtc === server.lastModifiedUtc;

		if (
			serverHasState &&
			!unchangedSinceLastSync &&
			serverMs > localServerTime + (this.#deps.toleranceMs ?? 0)
		) {
			// Der Server gewinnt: ein anderes Gerät hat später gelesen.
			const base: ProgressRecord = local ?? {
				chapterId: chapterKey,
				seriesId: stand.seriesKey,
				volumeId: stand.volumeKey,
				libraryId: stand.libraryKey,
				pageNum: 0,
				bookScrollId: null,
				updatedAtLocal: 0,
				serverLastModifiedUtc: null,
				dirty: false
			};
			await repos.progress.put({
				...base,
				pageNum: server.pageNum,
				bookScrollId: server.bookScrollId ?? null,
				updatedAtLocal: clock.toDeviceTime(serverMs),
				serverLastModifiedUtc: server.lastModifiedUtc,
				dirty: false
			});
			await this.#dropEntry(entry, Number.POSITIVE_INFINITY);
			await this.#log('server-wins', {
				chapterId: chapterKey,
				localPage: stand.pageNum,
				serverPage: server.pageNum
			});
			return 'server-wins';
		}

		// Der lokale Stand gewinnt: senden.
		await source.saveProgress({
			chapterKey,
			seriesKey: stand.seriesKey,
			volumeKey: stand.volumeKey,
			libraryKey: stand.libraryKey,
			pageNum: stand.pageNum,
			bookScrollId: stand.bookScrollId,
			lastModifiedUtc: null
		});
		// Den neuen Zeitstempel des Servers merken; gelingt das nicht, gilt der Stand trotzdem als gemeldet.
		let serverLastModifiedUtc: string | null = null;
		try {
			serverLastModifiedUtc = (await source.getProgress(chapterKey)).lastModifiedUtc;
		} catch (error) {
			if (error instanceof UnauthorizedError) throw error;
		}
		const current = await repos.progress.get(chapterKey);
		// Nur als gemeldet markieren, wenn inzwischen nichts Neueres gespeichert wurde.
		if (current && current.updatedAtLocal === stand.updatedAtLocal) {
			await repos.progress.clearDirty(chapterKey, serverLastModifiedUtc);
		}
		await this.#dropEntry(entry, stand.updatedAtLocal);
		await this.#log('sent', {
			chapterId: chapterKey,
			page: stand.pageNum,
			serverPage: server.pageNum
		});
		return 'sent';
	}

	/**
	 * Entfernt den Eintrag, falls er nichts Neueres enthält als `sentAt` (der Tracker kann ihn während des
	 * Abgleichs auf einen neueren Stand aktualisiert haben; der bleibt dann bestehen).
	 */
	async #dropEntry(entry: OutboxRecord, sentAt: number): Promise<void> {
		if (entry.id === undefined) return;
		const fresh = await this.#deps.repos.outbox.get(entry.id);
		if (!fresh) return;
		const payload = fresh.payload;
		if (isProgressPayload(payload) && payload.updatedAtLocal > sentAt) return;
		await this.#deps.repos.outbox.remove(entry.id);
	}
}

/** Die Ankündigung, wenn die Geräteuhr merklich falsch geht (für das Protokoll). */
export async function logClockSkew(
	repos: Pick<Repos, 'log'>,
	offsetMs: number,
	now: number
): Promise<void> {
	await repos.log.add('warn', SYNC_LOG_AREA, 'skew', { offsetMs: Math.round(offsetMs) }, now);
}
