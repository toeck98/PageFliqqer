// Speicherbudget (T-611, FR-616): Der Nutzer legt eine Obergrenze für heruntergeladene Inhalte fest; wird
// sie überschritten oder würde ein Download sie überschreiten, räumt die App selbst auf.
//
// Reihenfolge des Aufräumens (reine Funktion, ohne Ein-/Ausgabe):
//   1. Herkunft: ahead, rule, trip, list, manual (automatisch Geladenes zuerst, von Hand Gewähltes zuletzt).
//   2. Lesestatus: gelesen vor angefangen vor ungelesen.
//   3. Am längsten nicht geöffnet zuerst.
// Nie entfernt werden: Angepinntes, Kapitel mit offenem Eintrag in der Outbox (Lesestand wartet auf den
// Abgleich), noch nicht fertige Downloads und das gerade geöffnete Kapitel. Ungelesenes und Angefangenes,
// das der Nutzer ausdrücklich haben wollte (manual, list, trip), wird nie automatisch entfernt: Es zählt
// zum Leitziel "Offline lesen hat Vorrang". Ungelesen automatisch Geladenes (ahead, rule) darf gehen, die
// Regel lädt es bei Bedarf neu.
//
// Reicht das Aufräumen nicht, ändert die Funktion nichts (alles oder nichts) und meldet, um wie viel das
// Budget überschritten wäre; die Warteschlange hält dann an (HaltReason 'quota') und die Oberfläche
// meldet es.

import type { ReadState } from '#lib/library/progress.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { DownloadOrigin, DownloadRecord, DownloadState } from '#lib/storage/schema.ts';

/** 1 GB = 1000 MB, wie iPadOS es anzeigt (siehe formatBytes). */
export const GB = 1_000_000_000;
export const MIN_BUDGET_GB = 0.1;
export const MAX_BUDGET_GB = 1000;

/** Rangfolge der Herkunft beim Aufräumen; niedrig = zuerst entfernen. */
export const CLEANUP_ORIGIN_ORDER: readonly DownloadOrigin[] = [
	'ahead',
	'rule',
	'trip',
	'list',
	'manual'
];

const READ_RANK: Record<ReadState, number> = { read: 0, reading: 1, unread: 2 };

export interface CleanupCandidate {
	chapterKey: ContentKey;
	bytes: number;
	origin: DownloadOrigin;
	state: DownloadState;
	pinned: boolean;
	readState: ReadState;
	/** Offener Eintrag in der Outbox oder offener lokaler Lesestand. */
	pending: boolean;
	/** Zuletzt geöffnet (ms); fehlt es, zählt der Zeitpunkt des Herunterladens. */
	lastOpenedAt: number;
}

/** Budget in Byte aus der Einstellung in GB; null heißt unbegrenzt. */
export function budgetBytes(gb: number | null): number | null {
	if (gb === null || !Number.isFinite(gb) || gb <= 0) return null;
	return Math.round(Math.min(MAX_BUDGET_GB, Math.max(MIN_BUDGET_GB, gb)) * GB);
}

/** Darf dieses Kapitel automatisch entfernt werden? */
export function isRemovable(
	candidate: CleanupCandidate,
	protectedKeys: ReadonlySet<ContentKey> = new Set()
): boolean {
	if (candidate.state !== 'complete') return false;
	if (candidate.pinned || candidate.pending) return false;
	if (protectedKeys.has(candidate.chapterKey)) return false;
	if (candidate.readState === 'read') return true;
	// Ungelesen oder angefangen: nur automatisch Geladenes.
	return candidate.origin === 'ahead' || candidate.origin === 'rule';
}

/** Die entfernbaren Kapitel in der Reihenfolge, in der sie aufgeräumt werden. */
export function cleanupOrder(
	candidates: readonly CleanupCandidate[],
	protectedKeys: ReadonlySet<ContentKey> = new Set()
): CleanupCandidate[] {
	return candidates
		.filter((c) => isRemovable(c, protectedKeys))
		.sort(
			(a, b) =>
				CLEANUP_ORIGIN_ORDER.indexOf(a.origin) - CLEANUP_ORIGIN_ORDER.indexOf(b.origin) ||
				READ_RANK[a.readState] - READ_RANK[b.readState] ||
				a.lastOpenedAt - b.lastOpenedAt ||
				a.chapterKey.localeCompare(b.chapterKey, undefined, { numeric: true })
		);
}

export interface CleanupInput {
	candidates: readonly CleanupCandidate[];
	/** Belegter Platz aller Downloads in Byte (auch laufender und eingereihter). */
	usedBytes: number;
	/** Obergrenze in Byte; null: unbegrenzt. */
	budgetBytes: number | null;
	/** Platz, den ein bevorstehender Download braucht. */
	needBytes?: number;
	protectedKeys?: ReadonlySet<ContentKey>;
}

export interface CleanupPlan {
	/** In dieser Reihenfolge entfernen; leer, wenn nichts zu tun ist oder das Aufräumen nicht reicht. */
	remove: ContentKey[];
	freedBytes: number;
	/** Belegung nach dem Plan (ohne bevorstehenden Download). */
	usedAfter: number;
	/** Passt alles ins Budget, wenn der Plan ausgeführt wird? */
	fits: boolean;
	/** Wie weit das Budget überschritten bliebe (0, wenn es passt). */
	overBy: number;
}

/** Plant das Aufräumen, bis `usedBytes + needBytes` ins Budget passt. */
export function planCleanup(input: CleanupInput): CleanupPlan {
	const need = Math.max(0, input.needBytes ?? 0);
	if (input.budgetBytes === null) {
		return { remove: [], freedBytes: 0, usedAfter: input.usedBytes, fits: true, overBy: 0 };
	}
	const limit = input.budgetBytes - need;
	if (input.usedBytes <= limit) {
		return { remove: [], freedBytes: 0, usedAfter: input.usedBytes, fits: true, overBy: 0 };
	}

	const remove: CleanupCandidate[] = [];
	let used = input.usedBytes;
	for (const candidate of cleanupOrder(input.candidates, input.protectedKeys)) {
		if (used <= limit) break;
		remove.push(candidate);
		used -= candidate.bytes;
	}
	if (used > limit) {
		// Es reicht nicht: nichts löschen, was am Ende doch nicht hilft.
		return {
			remove: [],
			freedBytes: 0,
			usedAfter: input.usedBytes,
			fits: false,
			overBy: input.usedBytes - limit
		};
	}
	return {
		remove: remove.map((c) => c.chapterKey),
		freedBytes: input.usedBytes - used,
		usedAfter: used,
		fits: true,
		overBy: 0
	};
}

/** Standardgröße je Seite, wenn nichts bekannt ist (grober Mittelwert für Comicseiten). */
export const DEFAULT_BYTES_PER_UNIT = 250_000;

/**
 * Erwarteter Platzbedarf eines Kapitels: die Schätzung der Quelle, sonst Seitenzahl mal die mittlere Größe
 * je Seite der schon geladenen Kapitel, sonst Seitenzahl mal Standardwert.
 */
export function estimateNeed(
	sourceEstimate: number | null,
	unitsTotal: number,
	complete: readonly Pick<DownloadRecord, 'bytes' | 'unitsTotal'>[]
): number {
	if (sourceEstimate !== null && Number.isFinite(sourceEstimate) && sourceEstimate > 0) {
		return sourceEstimate;
	}
	const units = Math.max(0, unitsTotal);
	let bytes = 0;
	let total = 0;
	for (const d of complete) {
		if (d.unitsTotal > 0 && d.bytes > 0) {
			bytes += d.bytes;
			total += d.unitsTotal;
		}
	}
	return Math.round(units * (total > 0 ? bytes / total : DEFAULT_BYTES_PER_UNIT));
}

/** Baut die Kandidaten aus Download-Einträgen (reine Zuordnung). */
export function toCandidates(
	downloads: readonly DownloadRecord[],
	readStates: ReadonlyMap<ContentKey, ReadState>,
	pending: ReadonlySet<ContentKey>
): CleanupCandidate[] {
	return downloads.map((d) => ({
		chapterKey: d.chapterId,
		bytes: d.bytes,
		origin: d.origin,
		state: d.state,
		pinned: d.pinned,
		readState: readStates.get(d.chapterId) ?? 'unread',
		pending: pending.has(d.chapterId),
		lastOpenedAt: d.lastReadAt ?? d.completedAt ?? d.createdAt
	}));
}
