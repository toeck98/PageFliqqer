// Download-Engine (T-302, Flow F-02, FR-302, FR-303).
//
// Persistente Warteschlange in der Tabelle downloads: Die Engine hält keinen eigenen Zustand, der einen
// Neustart überleben müsste; start() liest die Tabelle und macht dort weiter, wo es nötig ist.
//
//  - Kapitel werden nacheinander verarbeitet, innerhalb eines Kapitels bis zu `concurrency` (3) Seiten
//    gleichzeitig (UnitHandler, handlers.ts).
//  - Wiederaufnahme ist seitengenau: Was in pages und im Speicher vorliegt, wird nicht erneut geladen.
//  - Fehler einer Seite werden bis zu `maxRetries` (5) mal mit wachsendem Abstand wiederholt.
//  - "Anhalten" hat Gründe (HaltReason): App im Hintergrund, kein Netz, Nutzer, Speicher voll, Key ungültig.
//    Solange einer gilt, läuft nichts; die ersten beiden löst die Umgebung (setForeground, setOnline),
//    die übrigen der Nutzer (resumeAll).
//  - Alle Abhängigkeiten werden eingespeist; die Engine kennt weder Browser noch Svelte (NFR-07).
//
// Fehlercodes in downloads.error: 'quota', 'unauthorized', 'not-found', 'unsupported:<Art>',
// 'failed:<Fehlername>'. Sie enthalten nie Adressen, Schlüssel oder Seiteninhalte (AGENTS.md).

import {
	NotFoundError,
	OfflineError,
	UnauthorizedError,
	isAbortError
} from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import { QuotaExceededError } from '#lib/storage/backend.ts';
import type { StorageClient } from '#lib/storage/client.ts';
import { chapterPrefix, thumbsPrefix } from '#lib/storage/opfs-paths.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { DownloadOrigin, DownloadRecord } from '#lib/storage/schema.ts';
import { DEFAULT_HANDLERS, selectHandler, type HandlerMap } from './handlers.ts';

export const DEFAULT_CONCURRENCY = 3;
export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_BASE_DELAY_MS = 1000;
export const DEFAULT_MAX_DELAY_MS = 30_000;

export type HaltReason = 'foreground' | 'offline' | 'user' | 'quota' | 'auth';

export interface EngineStatus {
	/** Gründe, aus denen nichts läuft (leer: die Engine arbeitet, falls etwas ansteht). */
	halts: HaltReason[];
	/** Kapitel, das gerade geladen wird. */
	active: ContentKey | null;
	/** Arbeitet die Schlange gerade (auch zwischen zwei Kapiteln)? Grundlage für den Wake Lock (T-304). */
	working: boolean;
}

/**
 * Vorrang der Herkunft: Bei erneutem Einreihen gewinnt die stärkere. Einzeln Vorgemerktes (manual) schlägt
 * alles; Regel und Reise schlagen Listen, damit das Löschen einer Liste sie nicht mitnimmt (T-312).
 */
export const ORIGIN_RANK: Record<DownloadOrigin, number> = {
	manual: 5,
	trip: 4,
	rule: 4,
	list: 3,
	ahead: 1
};

/** Wartezeit vor dem n-ten erneuten Versuch (n ab 1): Basis · 2^(n-1), begrenzt. */
export function backoffDelay(
	attempt: number,
	baseMs = DEFAULT_BASE_DELAY_MS,
	maxMs = DEFAULT_MAX_DELAY_MS
): number {
	return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
}

export interface EngineDeps {
	repos: Pick<Repos, 'downloads' | 'pages' | 'chapters' | 'log' | 'epubResources'> &
		Partial<Pick<Repos, 'translations'>>;
	storage: StorageClient;
	/** Die Quelle, die diesen Schlüssel vergeben hat (registry.forKey). */
	sourceFor(key: ContentKey): ContentSource;
	isOnline(): boolean;
	now(): number;
	/** Wartet; lehnt mit einem AbortError ab, wenn `signal` ausgelöst wird. */
	sleep(ms: number, signal: AbortSignal): Promise<void>;
	handlers?: HandlerMap;
	/**
	 * Vor dem Start eines Kapitels (Speicherbudget, T-611): 'over-budget' hält die Warteschlange an
	 * (Grund 'quota'), das Kapitel bleibt angehalten und der Nutzer sieht die Meldung. Fehler der Prüfung
	 * lassen den Download zu.
	 */
	beforeJob?(record: DownloadRecord): Promise<'ok' | 'over-budget'>;
	concurrency?: number;
	maxRetries?: number;
	baseDelayMs?: number;
	maxDelayMs?: number;
}

export interface EnqueueOptions {
	origin?: DownloadOrigin;
	pinned?: boolean;
}

export interface EnqueueResult {
	queued: DownloadRecord[];
	failed: { key: ContentKey; error: unknown }[];
}

/** Standard-sleep mit setTimeout. */
export function timeoutSleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(abortError());
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(abortError());
		};
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

function abortError(): Error {
	const error = new Error('abgebrochen');
	error.name = 'AbortError';
	return error;
}

type Interrupt = 'pause' | 'remove' | 'halt';

interface Job {
	key: ContentKey;
	controller: AbortController;
	/** Gesetzt, wenn die Engine den Job selbst abbricht (statt dass er scheitert). */
	interrupt: Interrupt | null;
	done: Promise<void>;
}

export class DownloadEngine {
	readonly #deps: EngineDeps;
	readonly #handlers: HandlerMap;
	readonly #halts = new Set<HaltReason>();
	readonly #listeners = new Set<(status: EngineStatus) => void>();
	#job: Job | null = null;
	#loop: Promise<void> | null = null;
	#wake = false;
	#started = false;
	#disposed = false;
	#lastCreatedAt = 0;

	constructor(deps: EngineDeps) {
		this.#deps = deps;
		this.#handlers = deps.handlers ?? DEFAULT_HANDLERS;
	}

	// ---- Zustand ------------------------------------------------------------------------------

	status(): EngineStatus {
		return {
			halts: [...this.#halts],
			active: this.#job?.key ?? null,
			working: this.#loop !== null
		};
	}

	subscribe(listener: (status: EngineStatus) => void): () => void {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#notify(): void {
		const status = this.status();
		for (const listener of [...this.#listeners]) listener(status);
	}

	/** Löst auf, sobald nichts mehr läuft und nichts mehr startet (für Tests und Abschlussmeldungen). */
	async idle(): Promise<void> {
		while (this.#loop) await this.#loop;
	}

	// ---- Start und Anhalten -------------------------------------------------------------------

	/** Nimmt die Arbeit auf: Aufgaben, die beim Beenden "läuft" meldeten, kommen zurück in die Schlange. */
	async start(): Promise<void> {
		if (this.#disposed) return;
		this.#started = true;
		for (const record of await this.#deps.repos.downloads.byState('running')) {
			await this.#deps.repos.downloads.update(record.chapterId, { state: 'queued' });
		}
		this.#kick();
	}

	/** Bricht die laufende Arbeit ab; danach nimmt die Engine keine mehr auf. */
	async dispose(): Promise<void> {
		this.#disposed = true;
		this.#abortActive('halt');
		await this.idle();
	}

	/** Die App wechselt in den Vordergrund (sichtbar) oder Hintergrund (T-304, FR-303). */
	setForeground(visible: boolean): void {
		this.#setHalt('foreground', !visible);
	}

	/** Das Netz ist da oder fehlt. */
	setOnline(online: boolean): void {
		this.#setHalt('offline', !online);
	}

	/** Hält die ganze Warteschlange an. */
	pauseAll(): void {
		this.#setHalt('user', true);
	}

	/** Setzt alles fort, was der Nutzer, ein voller Speicher oder ein ungültiger Key angehalten hat. */
	async resumeAll(): Promise<void> {
		for (const reason of ['user', 'quota', 'auth'] as const) this.#halts.delete(reason);
		for (const record of await this.#deps.repos.downloads.byState('paused')) {
			if (record.error === 'quota' || record.error === 'unauthorized') {
				await this.#deps.repos.downloads.update(record.chapterId, { state: 'queued', error: null });
			}
		}
		this.#notify();
		this.#kick();
	}

	#setHalt(reason: HaltReason, on: boolean): void {
		if (this.#halts.has(reason) === on) return;
		if (on) {
			this.#halts.add(reason);
			this.#abortActive('halt');
		} else {
			this.#halts.delete(reason);
			this.#kick();
		}
		this.#notify();
	}

	#abortActive(interrupt: Interrupt): void {
		const job = this.#job;
		if (!job) return;
		job.interrupt ??= interrupt;
		job.controller.abort();
	}

	// ---- Einreihen ----------------------------------------------------------------------------

	/**
	 * Reiht ein Kapitel ein (Zustand queued). Ist es schon vorhanden, bleibt der Eintrag; die stärkere
	 * Herkunft und "angepinnt" setzen sich durch, ein fehlgeschlagener Eintrag wird neu gestartet.
	 */
	async enqueue(chapterKey: ContentKey, options: EnqueueOptions = {}): Promise<DownloadRecord> {
		const { downloads, chapters } = this.#deps.repos;
		const origin = options.origin ?? 'manual';
		const existing = await downloads.get(chapterKey);
		if (existing) {
			const changes: Partial<DownloadRecord> = {};
			if (ORIGIN_RANK[origin] > ORIGIN_RANK[existing.origin]) changes.origin = origin;
			if (options.pinned && !existing.pinned) changes.pinned = true;
			if (existing.state === 'error') {
				changes.state = 'queued';
				changes.error = null;
			}
			if (Object.keys(changes).length > 0) await downloads.update(chapterKey, changes);
			const updated = { ...existing, ...changes };
			if (changes.state) this.#kick();
			return updated;
		}

		// Kapitelangaben aus dem lokalen Katalog, sonst bei der Quelle erfragen.
		const known = await chapters.get(chapterKey);
		const unit = known ? null : await this.#deps.sourceFor(chapterKey).describeUnit(chapterKey);
		const createdAt = Math.max(this.#deps.now(), this.#lastCreatedAt + 1);
		this.#lastCreatedAt = createdAt;
		const record: DownloadRecord = {
			chapterId: chapterKey,
			seriesId: known?.seriesId ?? (unit?.seriesKey as ContentKey),
			volumeId: known?.volumeId ?? (unit?.volumeKey as ContentKey),
			libraryId: known?.libraryId ?? (unit?.libraryKey as ContentKey),
			kind: known?.format ?? unit?.format ?? 'image',
			state: 'queued',
			unitsTotal: known?.pages ?? unit?.pages ?? 0,
			unitsDone: 0,
			bytes: 0,
			createdAt,
			completedAt: null,
			lastReadAt: null,
			pinned: options.pinned ?? false,
			origin,
			error: null
		};
		await downloads.put(record);
		this.#kick();
		return record;
	}

	/** Reiht mehrere Kapitel in der gegebenen Reihenfolge ein; Fehler einzelner Kapitel stoppen den Rest nicht. */
	async enqueueMany(
		keys: readonly ContentKey[],
		options: EnqueueOptions = {}
	): Promise<EnqueueResult> {
		const result: EnqueueResult = { queued: [], failed: [] };
		for (const key of keys) {
			try {
				result.queued.push(await this.enqueue(key, options));
			} catch (error) {
				result.failed.push({ key, error });
			}
		}
		return result;
	}

	// ---- Bedienung einzelner Kapitel ----------------------------------------------------------

	/** Hält ein Kapitel an (bleibt in der Schlange, aber nicht aktiv). */
	async pause(chapterKey: ContentKey): Promise<void> {
		const record = await this.#deps.repos.downloads.get(chapterKey);
		if (!record || record.state === 'complete') return;
		if (this.#job?.key === chapterKey) {
			// Den Zustand schreibt der Job beim Beenden.
			this.#abortActive('pause');
			await this.#job?.done;
			return;
		}
		await this.#deps.repos.downloads.update(chapterKey, { state: 'paused' });
		this.#notify();
	}

	/** Setzt ein angehaltenes oder fehlgeschlagenes Kapitel fort ("Wiederholen"). */
	async resume(chapterKey: ContentKey): Promise<void> {
		const record = await this.#deps.repos.downloads.get(chapterKey);
		if (!record || (record.state !== 'paused' && record.state !== 'error')) return;
		await this.#deps.repos.downloads.update(chapterKey, { state: 'queued', error: null });
		this.#kick();
	}

	/** "Wiederholen" nach einem Fehler; wie resume. */
	retry(chapterKey: ContentKey): Promise<void> {
		return this.resume(chapterKey);
	}

	/**
	 * Entfernt ein Kapitel ganz: bricht einen laufenden Abruf ab und löscht Dateien und Einträge
	 * (downloads, pages, epubResources) gemeinsam. Gilt auch für fertige Kapitel (Speicherverwaltung).
	 */
	async remove(chapterKey: ContentKey): Promise<void> {
		if (this.#job?.key === chapterKey) {
			this.#abortActive('remove');
			await this.#job?.done;
		}
		await this.#deps.storage.remove(chapterPrefix(chapterKey));
		await this.#deps.storage.remove(thumbsPrefix(chapterKey));
		await this.#deps.repos.downloads.remove(chapterKey);
		// Übersetzungen gehören zum Kapitel und gehen mit ihm (T-705, FR-803).
		await this.#deps.repos.translations?.removeChapter(chapterKey);
		this.#notify();
	}

	/** Bricht ein noch nicht fertiges Kapitel ab und räumt auf. */
	async cancel(chapterKey: ContentKey): Promise<void> {
		const record = await this.#deps.repos.downloads.get(chapterKey);
		if (record?.state === 'complete') return;
		await this.remove(chapterKey);
	}

	// ---- Schleife -----------------------------------------------------------------------------

	#kick(): void {
		if (this.#disposed || !this.#started) return;
		this.#wake = true;
		if (this.#loop) return;
		this.#loop = this.#run().finally(() => {
			this.#loop = null;
			this.#notify();
		});
		this.#notify();
	}

	async #run(): Promise<void> {
		do {
			this.#wake = false;
			while (!this.#disposed && this.#halts.size === 0) {
				const next = await this.#next();
				if (!next) break;
				await this.#runJob(next);
			}
		} while (this.#wake && !this.#disposed);
	}

	/** Das nächste Kapitel: automatisch Vorgeladenes zuletzt, sonst nach Anlegezeit. */
	async #next(): Promise<DownloadRecord | undefined> {
		const queued = await this.#deps.repos.downloads.byState('queued');
		queued.sort(
			(a, b) =>
				Number(a.origin === 'ahead') - Number(b.origin === 'ahead') || a.createdAt - b.createdAt
		);
		return queued[0];
	}

	async #runJob(record: DownloadRecord): Promise<void> {
		const { downloads } = this.#deps.repos;
		const key = record.chapterId;
		let finish!: () => void;
		const job: Job = {
			key,
			controller: new AbortController(),
			interrupt: null,
			done: new Promise<void>((resolve) => (finish = resolve))
		};
		this.#job = job;
		this.#notify();
		try {
			if (!this.#deps.isOnline()) {
				this.#halts.add('offline');
				return;
			}
			if (this.#deps.beforeJob) {
				const verdict = await this.#deps.beforeJob(record).catch(() => 'ok' as const);
				if (verdict === 'over-budget') {
					// Wie ein voller Speicher: anhalten und melden; "Fortsetzen" nimmt es wieder auf.
					this.#halts.add('quota');
					await downloads.update(key, { state: 'paused', error: 'quota' });
					return;
				}
			}
			const source = this.#deps.sourceFor(key);
			const handler = selectHandler(this.#handlers, source, record.kind);
			if (!handler) {
				await downloads.update(key, { state: 'error', error: `unsupported:${record.kind}` });
				return;
			}
			await downloads.update(key, { state: 'running', error: null });
			const prepared = await handler.prepare(
				{
					source,
					storage: this.#deps.storage,
					repos: this.#deps.repos,
					now: this.#deps.now
				},
				key,
				{ signal: job.controller.signal }
			);
			const progress = { done: prepared.done, bytes: prepared.doneBytes };
			await downloads.update(key, {
				unitsTotal: prepared.total,
				unitsDone: progress.done,
				bytes: progress.bytes
			});

			let failure: unknown;
			const queue = [...prepared.missing];
			const worker = async (): Promise<void> => {
				while (failure === undefined && !job.controller.signal.aborted) {
					const step = queue.shift();
					if (step === undefined) return;
					try {
						const bytes = await this.#runStep(prepared.run, step, job.controller.signal);
						progress.done++;
						progress.bytes += bytes;
						await downloads.update(key, { unitsDone: progress.done, bytes: progress.bytes });
					} catch (error) {
						if (failure === undefined && !job.interrupt) {
							failure = error;
							job.controller.abort();
						}
						return;
					}
				}
			};
			const workers = Math.max(1, this.#deps.concurrency ?? DEFAULT_CONCURRENCY);
			await Promise.all(Array.from({ length: workers }, worker));

			if (job.interrupt) return await this.#interrupted(job);
			if (failure !== undefined) throw failure;
			await downloads.update(key, {
				state: 'complete',
				unitsDone: prepared.total,
				completedAt: this.#deps.now(),
				error: null
			});
		} catch (error) {
			if (job.interrupt) await this.#interrupted(job);
			else await this.#failed(key, error);
		} finally {
			this.#job = null;
			finish();
			this.#notify();
		}
	}

	/** Eine Seite mit Wiederholungen und wachsendem Abstand. */
	async #runStep(
		run: (step: number, options: { signal: AbortSignal }) => Promise<number>,
		step: number,
		signal: AbortSignal
	): Promise<number> {
		const retries = this.#deps.maxRetries ?? DEFAULT_MAX_RETRIES;
		for (let attempt = 0; ; attempt++) {
			try {
				return await run(step, { signal });
			} catch (error) {
				if (signal.aborted || isAbortError(error)) throw error;
				if (error instanceof QuotaExceededError || error instanceof UnauthorizedError) throw error;
				if (error instanceof NotFoundError) throw error;
				// Kein Netz heißt: anhalten statt Versuche zu verbrennen. Ein einzelner Netzfehler bei
				// grundsätzlich vorhandenem Netz wird wie jeder andere Fehler wiederholt.
				if (error instanceof OfflineError && !this.#deps.isOnline()) throw error;
				if (attempt >= retries) throw error;
				await this.#deps.sleep(
					backoffDelay(attempt + 1, this.#deps.baseDelayMs, this.#deps.maxDelayMs),
					signal
				);
			}
		}
	}

	async #interrupted(job: Job): Promise<void> {
		const { downloads } = this.#deps.repos;
		if (job.interrupt === 'remove') return;
		// Pause: bleibt angehalten. Anhalten von außen (Hintergrund, kein Netz, Nutzer): zurück in die Schlange.
		await downloads.update(job.key, {
			state: job.interrupt === 'pause' ? 'paused' : 'queued'
		});
	}

	async #failed(key: ContentKey, error: unknown): Promise<void> {
		const { downloads } = this.#deps.repos;
		if (error instanceof QuotaExceededError) {
			this.#halts.add('quota');
			await downloads.update(key, { state: 'paused', error: 'quota' });
		} else if (error instanceof UnauthorizedError) {
			this.#halts.add('auth');
			await downloads.update(key, { state: 'paused', error: 'unauthorized' });
		} else if (error instanceof OfflineError && !this.#deps.isOnline()) {
			this.#halts.add('offline');
			await downloads.update(key, { state: 'queued', error: null });
		} else if (error instanceof NotFoundError) {
			await downloads.update(key, { state: 'error', error: 'not-found' });
		} else {
			const name = error instanceof Error ? error.name : 'Error';
			await downloads.update(key, { state: 'error', error: `failed:${name}` });
			await this.#deps.repos.log
				.add('warn', 'downloads', 'Download fehlgeschlagen', { chapter: key, error: name })
				.catch(() => undefined);
		}
	}
}
