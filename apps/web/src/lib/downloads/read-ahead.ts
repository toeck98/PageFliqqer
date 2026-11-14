// "Immer eins voraus" (T-313, Flow F-08, FR-314).
//
// Beim Online-Lesen lädt die App das nächste Element automatisch, sobald etwa 80 % (einstellbar) des
// aktuellen erreicht sind. Das nächste Element bestimmt der Lesekontext (Serie oder Leseliste). Geladen
// wird nur bei Netz, genug freiem Speicher und wenn es nicht schon vorhanden oder vorgemerkt ist; die
// Herkunft ist 'ahead', damit solche Elemente erkennbar sind und nach dem Lesen zuerst aufgeräumt werden.
//
//  - decideReadAhead: reine Entscheidung ohne Ein-/Ausgabe.
//  - createReadAheadTrigger: ruft sie bei Seitenwechseln auf, holt die nötigen Angaben erst ab der
//    Schwelle und merkt sich, was erledigt ist.

import type { Neighbor } from '#lib/reader/context.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { DownloadRecord } from '#lib/storage/schema.ts';

/** Reserve, die nach dem Vorausladen frei bleiben soll (auch wenn die Größe unbekannt ist). */
export const READ_AHEAD_RESERVE_BYTES = 200 * 1000 * 1000;

/** Frühestens nach so langer Zeit wird eine zurückgestellte Entscheidung erneut geprüft. */
export const READ_AHEAD_RETRY_MS = 30_000;

export type ReadAheadSkip =
	| 'disabled'
	| 'below-threshold'
	| 'offline'
	| 'no-next'
	| 'unknown-next'
	| 'already-local'
	| 'no-space';

export type ReadAheadDecision =
	{ action: 'enqueue'; chapterKey: ContentKey } | { action: 'skip'; reason: ReadAheadSkip };

export interface ReadAheadInput {
	/** Wirksamer Schalter für diese Serie oder Leseliste (Voreinstellung, Serie, Liste). */
	enabled: boolean;
	/** Schwelle als Anteil, z. B. 0,8. */
	threshold: number;
	/** Angezeigte Seite, nullbasiert. */
	page: number;
	pageCount: number;
	online: boolean;
	/** Das nächste Element laut Lesekontext. */
	next: Neighbor;
	/** Vorhandener Download-Eintrag des nächsten Elements (jeder Zustand). */
	existing: Pick<DownloadRecord, 'state'> | undefined;
	/** Geschätzte Größe des nächsten Elements in Byte; null, wenn unbekannt. */
	estimateBytes: number | null;
	/** Freier Speicher in Byte; null, wenn unbekannt (dann wird nicht blockiert). */
	freeBytes: number | null;
}

/** Ist der Anteil des Elements erreicht? Die angezeigte Seite zählt als gelesen (Seite 8 von 10 = 80 %). */
export function thresholdReached(page: number, pageCount: number, threshold: number): boolean {
	if (pageCount <= 0 || !Number.isFinite(threshold)) return false;
	return (Math.max(0, page) + 1) / pageCount >= threshold;
}

/** Reicht der freie Platz für das nächste Element plus Reserve? Unbekannte Größen blockieren nicht. */
export function hasSpaceFor(estimateBytes: number | null, freeBytes: number | null): boolean {
	if (freeBytes === null) return true;
	return freeBytes >= (estimateBytes ?? 0) + READ_AHEAD_RESERVE_BYTES;
}

/**
 * Soll das nächste Element jetzt geladen werden? Die Prüfungen laufen in dieser Reihenfolge, damit der
 * Grund für ein Nichtladen eindeutig ist: abgeschaltet, Schwelle, Netz, Nachfolger, schon vorhanden,
 * Speicher.
 */
export function decideReadAhead(input: ReadAheadInput): ReadAheadDecision {
	const skip = (reason: ReadAheadSkip): ReadAheadDecision => ({ action: 'skip', reason });
	if (!input.enabled) return skip('disabled');
	if (!thresholdReached(input.page, input.pageCount, input.threshold))
		return skip('below-threshold');
	if (!input.online) return skip('offline');
	switch (input.next.status) {
		case 'none':
			return skip('no-next');
		case 'unknown':
			return skip('unknown-next');
		case 'unavailable':
			// Ohne Netz bestimmt; online gibt es das nicht. Vorsichtshalber wie offline behandeln.
			return skip('offline');
		case 'found':
			break;
	}
	// Eingereiht, läuft, angehalten, fertig: alles heißt "schon da". Ein Fehlerzustand zählt nicht,
	// den setzt das Einreihen zurück.
	if (input.existing && input.existing.state !== 'error') return skip('already-local');
	if (!hasSpaceFor(input.estimateBytes, input.freeBytes)) return skip('no-space');
	return { action: 'enqueue', chapterKey: input.next.chapterKey };
}

// ---- Wirksamer Schalter ------------------------------------------------------------------------

/** Wirksamer Schalter: Voreinstellung (global), überlagert von Bibliothek, Serie und Leseliste (FR-314). */
export function effectiveReadAhead(layers: {
	global?: boolean;
	library?: boolean;
	series?: boolean;
	list?: boolean;
}): boolean {
	return layers.list ?? layers.series ?? layers.library ?? layers.global ?? true;
}

// ---- Auslöser im Reader ------------------------------------------------------------------------

export interface ReadAheadTriggerDeps {
	/** Wirksame Einstellungen; wird bei jeder Prüfung gelesen, damit der Schalter im Reader sofort gilt. */
	settings(): { enabled: boolean; threshold: number };
	isOnline(): boolean;
	/** Der Nachfolger im Lesekontext (online über die Quelle, sonst lokal). */
	next(): Promise<Neighbor>;
	existing(chapterKey: ContentKey): Promise<Pick<DownloadRecord, 'state'> | undefined>;
	estimate(chapterKey: ContentKey): Promise<number | null>;
	freeBytes(): Promise<number | null>;
	enqueue(chapterKey: ContentKey): Promise<unknown>;
	now(): number;
}

export interface ReadAheadTrigger {
	/** Bei jedem Seitenwechsel aufrufen; null, wenn (noch) nichts zu entscheiden war. */
	onPage(page: number, pageCount: number): Promise<ReadAheadDecision | null>;
}

/**
 * Ein Auslöser je geöffnetem Element. Unterhalb der Schwelle kostet er nichts (keine Abfrage). Danach
 * entscheidet er; war das Ergebnis endgültig (eingereiht, schon vorhanden, kein Nachfolger), prüft er nicht
 * mehr, bei vorübergehenden Gründen (kein Netz, kein Platz, Nachfolger unbekannt) frühestens nach
 * READ_AHEAD_RETRY_MS erneut.
 */
export function createReadAheadTrigger(deps: ReadAheadTriggerDeps): ReadAheadTrigger {
	let settled = false;
	let busy = false;
	let nextCheckAt = 0;

	return {
		async onPage(page, pageCount) {
			if (settled || busy) return null;
			const { enabled, threshold } = deps.settings();
			// Billige Vorprüfung ohne Abfragen: abgeschaltet oder Schwelle nicht erreicht.
			if (!enabled || !thresholdReached(page, pageCount, threshold)) return null;
			if (deps.now() < nextCheckAt) return null;
			busy = true;
			try {
				const online = deps.isOnline();
				// Ohne Netz gibt es nichts zu bestimmen; zurückstellen, ohne den Kontext zu fragen.
				const next: Neighbor = online
					? await deps.next()
					: { status: 'unavailable', chapterKey: '' };
				const found = next.status === 'found' ? next.chapterKey : undefined;
				const existing = found && online ? await deps.existing(found) : undefined;
				const needSpace = found !== undefined && online && !existing;
				const estimateBytes = needSpace ? await deps.estimate(found).catch(() => null) : null;
				const freeBytes = needSpace ? await deps.freeBytes() : null;
				const decision = decideReadAhead({
					enabled,
					threshold,
					page,
					pageCount,
					online,
					next,
					existing,
					estimateBytes,
					freeBytes
				});
				if (decision.action === 'enqueue') {
					await deps.enqueue(decision.chapterKey);
					settled = true;
				} else if (decision.reason === 'already-local' || decision.reason === 'no-next') {
					// Endgültig: Für dieses Element gibt es nichts mehr zu tun.
					settled = true;
				} else {
					nextCheckAt = deps.now() + READ_AHEAD_RETRY_MS;
				}
				return decision;
			} finally {
				busy = false;
			}
		}
	};
}
