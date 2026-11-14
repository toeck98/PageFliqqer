// Fortschritt online, Fortsetzen, Kapitelwechsel (T-207, FR-208, FR-209, D-11).
//
// Der Lesestand wird beim Blättern sofort lokal gespeichert (progress, dirty = true) und online
// entprellt an die Quelle gesendet (A-20). Scheitert das Senden oder fehlt das Netz, bleibt dirty = true
// und ein Outbox-Eintrag (kind 'progress', höchstens einer je Kapitel) merkt den Stand vor. In P3 tritt
// die Sync-Engine hinter diese Schnittstelle: Sie arbeitet die Outbox ab und liest zusätzlich
// progress.dirty() als Sicherheitsnetz (ein Stand, der beim Schließen der App noch im Entprellfenster
// lag, hat keinen Outbox-Eintrag, aber dirty = true).
//
// pageNum-Semantik (docs/spikes/T-008): nullbasierte angezeigte Seite; auf der letzten Seite meldet der
// Kavita-Web-Reader die Seitenzahl, was das Kapitel als gelesen markiert. Das tun wir ebenso
// (toReportedPage); beim Öffnen wird der Wert wieder auf die letzte Seite begrenzt (fromReportedPage).
//
// Alles ist reine Logik mit eingespeisten Abhängigkeiten (NFR-07).

import { chapterProgress } from '#lib/library/progress.ts';
import { orderSeriesChapters, type Neighbor } from '#lib/reader/context.ts';
import { isAbortError } from '#lib/sources/errors.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { ContentSource } from '#lib/sources/types.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { ProgressRecord } from '#lib/storage/schema.ts';

// ---- Seitenzählung ------------------------------------------------------------------------------

/** Wert für die Quelle: Auf der letzten Seite (oder dahinter) die Seitenzahl, sonst die Seite selbst. */
export function toReportedPage(page: number, pages: number): number {
	if (pages <= 0) return 0;
	const clamped = Math.max(0, Math.trunc(page));
	return clamped >= pages - 1 ? pages : clamped;
}

/** Angezeigte Seite zu einem Wert der Quelle: nie hinter der letzten Seite, nie negativ. */
export function fromReportedPage(pageNum: number, pages: number): number {
	if (pages <= 0) return 0;
	return Math.min(Math.max(0, Math.trunc(pageNum)), pages - 1);
}

/** ISO-Zeitstempel des Servers in Millisekunden; Kavita liefert UTC oft ohne "Z". NaN, wenn unlesbar. */
export function serverTimeMs(lastModifiedUtc: string | null | undefined): number {
	if (!lastModifiedUtc) return Number.NaN;
	const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(lastModifiedUtc);
	return Date.parse(hasZone ? lastModifiedUtc : `${lastModifiedUtc}Z`);
}

// ---- Gemeinsame Typen ---------------------------------------------------------------------------

export interface ProgressDeps {
	/** Ohne Quelle (nicht eingerichtet) wird nur lokal gespeichert. */
	source: ContentSource | undefined;
	/**
	 * Der Stand bleibt auf diesem Gerät (OPDS-Quelle ohne Abgleich, FR-906): Er wird nie als "ungesendet"
	 * markiert und nie in die Outbox gelegt. Ohne Angabe gilt: Stände warten auf die Quelle.
	 */
	localOnly?: boolean;
	repos: Pick<Repos, 'progress' | 'outbox'>;
	isOnline(): boolean;
	now(): number;
	/** Uhrenabgleich mit dem Server (clock.ts); ohne ihn gelten beide Uhren als gleich. */
	clock?: { toServerTime(deviceMs: number): number; toDeviceTime(serverMs: number): number };
}

export interface ProgressTarget {
	chapterKey: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	/** Seitenzahl des Kapitels. */
	pages: number;
}

/** Inhalt eines Outbox-Eintrags der Art 'progress' (für die Sync-Engine in P3). */
export interface ProgressOutboxPayload {
	chapterKey: ContentKey;
	seriesKey: ContentKey;
	volumeKey: ContentKey;
	libraryKey: ContentKey;
	/** Wert für die Quelle (siehe toReportedPage). */
	pageNum: number;
	bookScrollId: string | null;
	/** Zeitpunkt der lokalen Änderung, Grundlage der Konfliktregel. */
	updatedAtLocal: number;
}

const canSync = (source: ContentSource | undefined): source is ContentSource =>
	source !== undefined && source.capabilities.progressSync;

function toRecord(target: ProgressTarget, previous: ProgressRecord | undefined): ProgressRecord {
	return {
		chapterId: target.chapterKey,
		seriesId: target.seriesKey,
		volumeId: target.volumeKey,
		libraryId: target.libraryKey,
		pageNum: previous?.pageNum ?? 0,
		bookScrollId: previous?.bookScrollId ?? null,
		updatedAtLocal: previous?.updatedAtLocal ?? 0,
		serverLastModifiedUtc: previous?.serverLastModifiedUtc ?? null,
		dirty: previous?.dirty ?? false
	};
}

// ---- Abgleich beim Öffnen -----------------------------------------------------------------------

export interface ResumeResult {
	/** Seite, auf der der Reader öffnet (nullbasiert, innerhalb des Kapitels). */
	page: number;
	/** Position innerhalb einer EPUB-Buchseite (T-506) oder null. */
	bookScrollId: string | null;
	/** Woher der Stand stammt. */
	origin: 'server' | 'local' | 'none';
	/** Der lokale Stand ist neuer und noch nicht an die Quelle gemeldet. */
	needsSync: boolean;
}

/**
 * Liest beim Öffnen den Serverstand (A-19) und gleicht ihn mit dem lokalen ab (D-11): Ist
 * lastModifiedUtc des Servers neuer als der lokale Zeitstempel, gewinnt der Server, der lokale Stand wird
 * überschrieben und ein offener Outbox-Eintrag fällt weg. Sonst gilt der lokale Stand; ist er noch nicht
 * gemeldet, bleibt er vorgemerkt. Ohne Netz, ohne Quelle oder bei einem Fehler zählt der lokale Stand.
 */
export async function resumeChapter(
	deps: ProgressDeps,
	target: ProgressTarget,
	options: { signal?: AbortSignal } = {}
): Promise<ResumeResult> {
	const local = await deps.repos.progress.get(target.chapterKey);
	let server: Awaited<ReturnType<ContentSource['getProgress']>> | undefined;
	if (canSync(deps.source) && deps.isOnline()) {
		try {
			server = await deps.source.getProgress(target.chapterKey, { signal: options.signal });
		} catch (error) {
			if (isAbortError(error)) throw error;
			// Quelle nicht erreichbar oder Fehler: mit dem lokalen Stand weiterarbeiten.
		}
	}

	const serverMs = server ? serverTimeMs(server.lastModifiedUtc) : Number.NaN;
	// Ein Eintrag aus der Zeit vor dem Lesen ("0001-01-01") oder ein unlesbarer Wert ist kein Stand.
	const serverHasState = server !== undefined && Number.isFinite(serverMs) && serverMs > 0;

	const localInServerTime = local
		? (deps.clock?.toServerTime(local.updatedAtLocal) ?? local.updatedAtLocal)
		: 0;
	if (server && serverHasState && (!local || serverMs > localInServerTime)) {
		await deps.repos.progress.put({
			...toRecord(target, local),
			pageNum: server.pageNum,
			bookScrollId: server.bookScrollId ?? null,
			updatedAtLocal: deps.clock?.toDeviceTime(serverMs) ?? serverMs,
			serverLastModifiedUtc: server.lastModifiedUtc,
			dirty: false
		});
		await dropOpenProgress(deps, target.chapterKey);
		return {
			page: fromReportedPage(server.pageNum, target.pages),
			bookScrollId: server.bookScrollId ?? null,
			origin: 'server',
			needsSync: false
		};
	}

	if (local) {
		return {
			page: fromReportedPage(local.pageNum, target.pages),
			bookScrollId: local.bookScrollId ?? null,
			origin: 'local',
			needsSync: local.dirty
		};
	}
	return { page: 0, bookScrollId: null, origin: 'none', needsSync: false };
}

/** Entfernt offene progress-Einträge eines Kapitels (der Server hat gewonnen oder alles ist gesendet). */
async function dropOpenProgress(
	deps: Pick<ProgressDeps, 'repos'>,
	chapterKey: ContentKey
): Promise<void> {
	for (const entry of await deps.repos.outbox.byChapter(chapterKey)) {
		if (entry.kind === 'progress' && entry.id !== undefined)
			await deps.repos.outbox.remove(entry.id);
	}
}

// ---- Speichern beim Blättern -------------------------------------------------------------------

export interface Scheduler {
	setTimeout(callback: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export const DEFAULT_PROGRESS_DEBOUNCE_MS = 1500;

export interface ProgressTracker {
	/** Setzt die Ausgangsseite (geöffnete Seite): sie wird nicht als Änderung gemeldet. */
	setBaseline(page: number, bookScrollId?: string | null): void;
	/** Meldet die angezeigte Seite (und optional bookScrollId bei EPUB): sofort lokal gespeichert, entprellt gesendet. */
	update(page: number, bookScrollId?: string | null): Promise<void>;
	/** Sendet einen ausstehenden Stand sofort (App im Hintergrund, Kapitelwechsel, Schließen). */
	flush(): Promise<void>;
	/** Wie flush, danach ist der Tracker unbrauchbar. */
	dispose(): Promise<void>;
}

export interface TrackerOptions {
	debounceMs?: number;
	scheduler?: Scheduler;
}

export function createProgressTracker(
	deps: ProgressDeps,
	target: ProgressTarget,
	options: TrackerOptions = {}
): ProgressTracker {
	const debounceMs = options.debounceMs ?? DEFAULT_PROGRESS_DEBOUNCE_MS;
	const scheduler: Scheduler = options.scheduler ?? {
		setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
		clearTimeout: (handle) => globalThis.clearTimeout(handle as number)
	};
	let timer: unknown;
	let lastReported: number | undefined;
	let lastScrollId: string | null = null;
	let disposed = false;
	/**
	 * Zwei getrennte Reihen: Lokale Schreibzugriffe laufen nacheinander (Reihenfolge der Seiten), Sendungen
	 * ebenfalls. Eine langsame Sendung darf das lokale Speichern nie aufhalten ("sofort lokal").
	 */
	let localChain: Promise<void> = Promise.resolve();
	let sendChain: Promise<void> = Promise.resolve();

	const enqueueLocal = (task: () => Promise<void>): Promise<void> => {
		const run = localChain.then(task, task);
		localChain = run.catch(() => undefined);
		return run;
	};
	const enqueueSend = (task: () => Promise<void>): Promise<void> => {
		const run = sendChain.then(task, task);
		sendChain = run.catch(() => undefined);
		return run;
	};

	function payloadOf(record: ProgressRecord): ProgressOutboxPayload {
		return {
			chapterKey: target.chapterKey,
			seriesKey: target.seriesKey,
			volumeKey: target.volumeKey,
			libraryKey: target.libraryKey,
			pageNum: record.pageNum,
			bookScrollId: record.bookScrollId,
			updatedAtLocal: record.updatedAtLocal
		};
	}

	async function saveLocal(page: number, bookScrollId: string | null): Promise<ProgressRecord> {
		const previous = await deps.repos.progress.get(target.chapterKey);
		const record: ProgressRecord = {
			...toRecord(target, previous),
			pageNum: toReportedPage(page, target.pages),
			bookScrollId,
			// Streng wachsend, damit zwei Änderungen in derselben Millisekunde unterscheidbar bleiben.
			updatedAtLocal: Math.max(deps.now(), (previous?.updatedAtLocal ?? 0) + 1),
			dirty: !deps.localOnly
		};
		await deps.repos.progress.put(record);
		return record;
	}

	async function queue(record: ProgressRecord, error: string | null): Promise<void> {
		const id = await deps.repos.outbox.putProgress(
			target.chapterKey,
			payloadOf(record),
			deps.now()
		);
		if (error !== null) await deps.repos.outbox.recordFailure(id, error, deps.now());
	}

	/** Sendet den aktuellen lokalen Stand; bei Offline oder Fehler bleibt er vorgemerkt. */
	async function send(): Promise<void> {
		const record = await deps.repos.progress.get(target.chapterKey);
		if (!record?.dirty) return;
		const { source } = deps;
		if (!canSync(source) || !deps.isOnline()) {
			await queue(record, null);
			return;
		}
		try {
			await source.saveProgress({
				chapterKey: target.chapterKey,
				seriesKey: target.seriesKey,
				volumeKey: target.volumeKey,
				libraryKey: target.libraryKey,
				pageNum: record.pageNum,
				bookScrollId: record.bookScrollId,
				lastModifiedUtc: null
			});
		} catch (error) {
			await queue(record, error instanceof Error ? error.name : 'Fehler');
			return;
		}
		// Den Zeitstempel des Servers für die spätere Konfliktregel merken (A-19); gelingt das nicht,
		// bleibt er leer, der Stand gilt trotzdem als gemeldet.
		let serverLastModifiedUtc: string | null = null;
		try {
			serverLastModifiedUtc = (await source.getProgress(target.chapterKey)).lastModifiedUtc;
		} catch {
			// unwichtig
		}
		// Nur löschen, wenn inzwischen nichts Neueres gespeichert wurde.
		const current = await deps.repos.progress.get(target.chapterKey);
		if (current && current.updatedAtLocal === record.updatedAtLocal) {
			await deps.repos.progress.clearDirty(target.chapterKey, serverLastModifiedUtc);
			await dropOpenProgress(deps, target.chapterKey);
		}
	}

	/** Wartet, bis alle bisherigen lokalen Schreibzugriffe fertig sind, und sendet dann. */
	async function flushLocalThenSend(): Promise<void> {
		await localChain;
		await send();
	}

	function cancelTimer(): void {
		if (timer !== undefined) scheduler.clearTimeout(timer);
		timer = undefined;
	}

	return {
		setBaseline(page, bookScrollId = null) {
			lastReported = toReportedPage(page, target.pages);
			lastScrollId = bookScrollId ?? null;
		},

		update(page, bookScrollId = null) {
			if (disposed) return Promise.resolve();
			const reported = toReportedPage(page, target.pages);
			const scrollId = bookScrollId ?? null;
			if (reported === lastReported && scrollId === lastScrollId) return Promise.resolve();
			lastReported = reported;
			lastScrollId = scrollId;
			const saved = enqueueLocal(async () => {
				const record = await saveLocal(page, scrollId);
				if (deps.localOnly || (canSync(deps.source) && deps.isOnline())) return;
				// Ohne Netz sofort vormerken: Schließt der Nutzer die App, geht nichts verloren.
				await queue(record, null);
			});
			cancelTimer();
			timer = scheduler.setTimeout(() => {
				timer = undefined;
				void enqueueSend(flushLocalThenSend);
			}, debounceMs);
			return saved;
		},

		flush() {
			cancelTimer();
			return enqueueSend(flushLocalThenSend);
		},

		async dispose() {
			if (disposed) return;
			cancelTimer();
			await enqueueSend(flushLocalThenSend);
			disposed = true;
		}
	};
}

// ---- Kapitelwechsel ----------------------------------------------------------------------------

export type ChapterChange =
	/** Dieses Kapitel öffnen. */
	| { kind: 'open'; chapterKey: ContentKey }
	/** Es gibt keins mehr (Ende oder Anfang der Serie beziehungsweise Liste). */
	| { kind: 'edge' }
	/** Es gibt eins, aber es ist ohne Netz nicht lesbar oder nicht bestimmbar: Hinweis zeigen. */
	| { kind: 'notice'; reason: 'not-downloaded' | 'unknown'; chapterKey?: ContentKey };

/** Übersetzt den Nachbarn aus dem Lesekontext (T-209) in die Aktion des Readers (FR-208). */
export function resolveChapterChange(neighbor: Neighbor): ChapterChange {
	switch (neighbor.status) {
		case 'found':
			return { kind: 'open', chapterKey: neighbor.chapterKey };
		case 'none':
			return { kind: 'edge' };
		case 'unavailable':
			return { kind: 'notice', reason: 'not-downloaded', chapterKey: neighbor.chapterKey };
		case 'unknown':
			return { kind: 'notice', reason: 'unknown' };
	}
}

// ---- Weiterlesen-Einstieg -----------------------------------------------------------------------

/**
 * Kapitel, bei dem das Lesen einer Serie weitergeht. Online fragt es die Quelle (A-21). Ohne Netz, ohne
 * Quelle oder bei einem Fehler ordnet es lokal: das erste noch nicht fertig gelesene Kapitel, ohne Netz
 * nur unter den heruntergeladenen. Null, wenn nichts offen oder lesbar ist.
 */
export async function continueChapter(
	deps: ProgressDeps & {
		repos: Pick<Repos, 'progress' | 'outbox' | 'chapters' | 'volumes' | 'downloads'>;
	},
	seriesKey: ContentKey,
	options: { signal?: AbortSignal } = {}
): Promise<ContentKey | null> {
	let offline = !canSync(deps.source) || !deps.isOnline();
	if (canSync(deps.source) && !offline) {
		try {
			const key = await deps.source.continuePoint(seriesKey, { signal: options.signal });
			if (key) return key;
		} catch (error) {
			if (isAbortError(error)) throw error;
			offline = true;
		}
	}

	const [volumes, chapters] = await Promise.all([
		deps.repos.volumes.bySeries(seriesKey),
		deps.repos.chapters.bySeries(seriesKey)
	]);
	const ordered = orderSeriesChapters(volumes, chapters);
	const records = await deps.repos.progress.getMany(ordered.map((c) => c.id));
	const open = ordered.filter(
		(chapter, index) =>
			chapterProgress(chapter.pages, chapter.pagesRead ?? 0, records[index]).state !== 'read'
	);
	for (const chapter of open) {
		if (!offline || (await deps.repos.downloads.isComplete(chapter.id))) return chapter.id;
	}
	return null;
}
