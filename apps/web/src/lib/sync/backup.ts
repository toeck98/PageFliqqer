// Sicherung der ausstehenden Lesestände (T-314, D-22, Flow F-09, FR-315).
//
// Safari erlaubt Web-Apps keine Datei ohne Nutzeraktion außerhalb des eigenen Speichers; eine geschlossene
// App kann weder Zeit messen noch sich melden. Deshalb: Export von Hand über das Teilen-Menü und eine
// Erinnerung an den drei erlaubten Stellen (Kapitelende, Verlassen des Readers, Öffnen der App).
//
// Dieses Modul ist reine Logik mit eingespeisten Repositories:
//  - buildBackup / parseBackup / mergeBackup: versionierte JSON-Datei, Prüfung von Format und Version,
//    Zusammenführen pro Kapitel nach Zeitstempel (der jüngere Stand gewinnt), Outbox ohne Doppelte.
//  - Zähler für Lesezeit ohne Netz und offline gelesene Kapitel seit der letzten Sicherung beziehungsweise
//    dem letzten Abgleich, und die Schwellenlogik der Erinnerung.
//
// Die Datei wird aus einer festen Liste von Feldern gebaut (Weißliste). Der Auth Key liegt in der Tabelle
// auth und kommt dort nie heraus (AGENTS.md); ein Test prüft das ausdrücklich.

import * as v from 'valibot';
import { readParsed } from '#lib/app/settings.ts';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { OutboxKind, OutboxRecord, ProgressRecord } from '#lib/storage/schema.ts';
import { isProgressPayload, payloadFromRecord, summarizeOutbox } from './outbox.ts';

// ---- Dateiformat -------------------------------------------------------------------------------

export const BACKUP_FORMAT = 'pagefliqqer-backup';
export const BACKUP_VERSION = 1;

const OUTBOX_KINDS = [
	'progress',
	'mark-read',
	'bookmark',
	'unbookmark',
	'rating',
	'annotation'
] as const satisfies readonly OutboxKind[];

const key = v.pipe(v.string(), v.minLength(1));
const time = v.pipe(v.number(), v.finite());

const ProgressSchema = v.object({
	chapterKey: key,
	seriesKey: key,
	volumeKey: key,
	libraryKey: key,
	pageNum: v.pipe(v.number(), v.integer(), v.minValue(0)),
	bookScrollId: v.nullable(v.string()),
	updatedAtLocal: time,
	serverLastModifiedUtc: v.nullable(v.string())
});

const OutboxSchema = v.object({
	kind: v.picklist(OUTBOX_KINDS),
	chapterKey: key,
	payload: v.unknown(),
	createdAt: time
});

const BackupSchema = v.object({
	format: v.literal(BACKUP_FORMAT),
	version: v.pipe(v.number(), v.integer(), v.minValue(1)),
	createdAt: time,
	progress: v.array(ProgressSchema),
	outbox: v.array(OutboxSchema)
});

export type BackupProgress = v.InferOutput<typeof ProgressSchema>;
export type BackupOutboxEntry = v.InferOutput<typeof OutboxSchema>;
export type BackupFile = v.InferOutput<typeof BackupSchema>;

/** Baut die Sicherung aus offenen Leseständen (dirty) und der Outbox. Enthält nie den Auth Key. */
export async function buildBackup(
	repos: Pick<Repos, 'progress' | 'outbox'>,
	now: number
): Promise<BackupFile> {
	const [dirty, ...entryLists] = await Promise.all([
		repos.progress.dirty(),
		...OUTBOX_KINDS.map((kind) => repos.outbox.byKind(kind))
	]);
	const outbox: BackupOutboxEntry[] = entryLists
		.flat()
		.filter((entry): entry is OutboxRecord => entry !== undefined)
		.map((entry) => ({
			kind: entry.kind,
			chapterKey: entry.chapterId,
			payload: entry.payload,
			createdAt: entry.createdAt
		}));
	return {
		format: BACKUP_FORMAT,
		version: BACKUP_VERSION,
		createdAt: now,
		progress: dirty.map((p) => ({
			chapterKey: p.chapterId,
			seriesKey: p.seriesId,
			volumeKey: p.volumeId,
			libraryKey: p.libraryId,
			pageNum: p.pageNum,
			bookScrollId: p.bookScrollId,
			updatedAtLocal: p.updatedAtLocal,
			serverLastModifiedUtc: p.serverLastModifiedUtc
		})),
		outbox
	};
}

export function serializeBackup(file: BackupFile): string {
	return JSON.stringify(file, null, 2);
}

/** "pagefliqqer-lesestaende-2026-11-14.json" */
export function backupFileName(now: number): string {
	return `pagefliqqer-lesestaende-${new Date(now).toISOString().slice(0, 10)}.json`;
}

export type BackupParseResult =
	| { ok: true; file: BackupFile }
	| { ok: false; reason: 'not-json' | 'not-a-backup' | 'unsupported-version' | 'invalid' };

/** Prüft Format und Version, dann die Form. Unbekannte Felder werden verworfen. */
export function parseBackup(text: string): BackupParseResult {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		return { ok: false, reason: 'not-json' };
	}
	if (
		typeof raw !== 'object' ||
		raw === null ||
		(raw as { format?: unknown }).format !== BACKUP_FORMAT
	) {
		return { ok: false, reason: 'not-a-backup' };
	}
	const version = (raw as { version?: unknown }).version;
	if (typeof version === 'number' && version > BACKUP_VERSION) {
		return { ok: false, reason: 'unsupported-version' };
	}
	const parsed = v.safeParse(BackupSchema, raw);
	if (!parsed.success) return { ok: false, reason: 'invalid' };
	return { ok: true, file: parsed.output };
}

export interface ImportSummary {
	/** Kapitel, deren Stand aus der Datei übernommen wurde. */
	applied: number;
	/** Kapitel, bei denen der lokale Stand jünger oder gleich ist. */
	skipped: number;
	/** Zusätzlich wiederhergestellte Einträge (Lesezeichen, Markierungen und Ähnliches). */
	restoredEntries: number;
}

/**
 * Spielt eine Sicherung ein: Pro Kapitel gewinnt der jüngere Stand (updatedAtLocal), der übernommene wird
 * als offen markiert und in die Outbox gestellt. Ein zweites Einspielen derselben Datei ändert nichts.
 * Ob der Server schon etwas Neueres kennt, entscheidet danach wie immer die Sync-Engine (D-11).
 */
export async function mergeBackup(
	repos: Pick<Repos, 'progress' | 'outbox'>,
	file: BackupFile,
	now: number
): Promise<ImportSummary> {
	// Kandidaten je Kapitel: Lesestände der Datei und, falls dort nur ein Eintrag steht, dessen Inhalt.
	const candidates = new Map<ContentKey, BackupProgress>();
	const offer = (candidate: BackupProgress): void => {
		const known = candidates.get(candidate.chapterKey);
		if (!known || candidate.updatedAtLocal > known.updatedAtLocal) {
			candidates.set(candidate.chapterKey, candidate);
		}
	};
	for (const p of file.progress) offer(p);
	for (const entry of file.outbox) {
		if (entry.kind !== 'progress' || !isProgressPayload(entry.payload)) continue;
		const p = entry.payload;
		offer({
			chapterKey: p.chapterKey,
			seriesKey: p.seriesKey,
			volumeKey: p.volumeKey,
			libraryKey: p.libraryKey,
			pageNum: Math.max(0, Math.trunc(p.pageNum)),
			bookScrollId: p.bookScrollId ?? null,
			updatedAtLocal: p.updatedAtLocal,
			serverLastModifiedUtc: null
		});
	}

	const summary: ImportSummary = { applied: 0, skipped: 0, restoredEntries: 0 };
	for (const candidate of candidates.values()) {
		const local = await repos.progress.get(candidate.chapterKey);
		if (local && local.updatedAtLocal >= candidate.updatedAtLocal) {
			summary.skipped++;
			continue;
		}
		const record: ProgressRecord = {
			chapterId: candidate.chapterKey,
			seriesId: candidate.seriesKey,
			volumeId: candidate.volumeKey,
			libraryId: candidate.libraryKey,
			pageNum: candidate.pageNum,
			bookScrollId: candidate.bookScrollId,
			updatedAtLocal: candidate.updatedAtLocal,
			serverLastModifiedUtc: local?.serverLastModifiedUtc ?? candidate.serverLastModifiedUtc,
			dirty: true
		};
		await repos.progress.put(record);
		// putProgress ersetzt einen vorhandenen Eintrag des Kapitels: höchstens einer je Kapitel.
		await repos.outbox.putProgress(candidate.chapterKey, payloadFromRecord(record), now);
		summary.applied++;
	}

	// Übrige Einträge ohne Doppelte wiederherstellen.
	const existing = new Set<string>();
	for (const kind of OUTBOX_KINDS) {
		if (kind === 'progress') continue;
		for (const entry of await repos.outbox.byKind(kind)) existing.add(entryKey(entry));
	}
	for (const entry of file.outbox) {
		if (entry.kind === 'progress') continue;
		const id = JSON.stringify([entry.kind, entry.chapterKey, entry.payload]);
		if (existing.has(id)) continue;
		existing.add(id);
		await repos.outbox.add(
			{
				kind: entry.kind,
				chapterId: entry.chapterKey,
				payload: entry.payload,
				createdAt: entry.createdAt
			},
			now
		);
		summary.restoredEntries++;
	}
	return summary;
}

function entryKey(entry: OutboxRecord): string {
	return JSON.stringify([entry.kind, entry.chapterId, entry.payload]);
}

// ---- Zähler ------------------------------------------------------------------------------------

export interface OfflineCounters {
	/** Beginn der Zählung (Zeitpunkt der letzten Sicherung beziehungsweise des letzten Abgleichs). */
	since: number;
	/** Lesezeit ohne Netz in Millisekunden. */
	offlineMs: number;
	/** Offline zu Ende gelesene Kapitel (je Kapitel einmal). */
	chapters: ContentKey[];
	/** Bis dahin nicht erneut erinnern (Nutzer hat abgelehnt). */
	snoozedUntil: number;
}

export const initialCounters = (now: number): OfflineCounters => ({
	since: now,
	offlineMs: 0,
	chapters: [],
	snoozedUntil: 0
});

/** Eine Pause länger als dies zählt nicht als Lesezeit (App liegt offen, niemand liest). */
export const MAX_READING_GAP_MS = 3 * 60_000;

/** Addiert Lesezeit ohne Netz. Negative und nicht endliche Werte zählen nicht. */
export function accrueOfflineReading(counters: OfflineCounters, deltaMs: number): OfflineCounters {
	if (!Number.isFinite(deltaMs) || deltaMs <= 0) return counters;
	return { ...counters, offlineMs: counters.offlineMs + Math.min(deltaMs, MAX_READING_GAP_MS) };
}

/** Merkt ein offline gelesenes Kapitel (je Kapitel einmal). */
export function countOfflineChapter(
	counters: OfflineCounters,
	chapterKey: ContentKey
): OfflineCounters {
	return counters.chapters.includes(chapterKey)
		? counters
		: { ...counters, chapters: [...counters.chapters, chapterKey] };
}

/** Beide Zähler beginnen neu (nach Sicherung oder erfolgreichem Abgleich, FR-315). */
export function resetCounters(now: number): OfflineCounters {
	return initialCounters(now);
}

export function snoozeReminders(
	counters: OfflineCounters,
	now: number,
	ms: number = DEFAULT_SNOOZE_MS
): OfflineCounters {
	return { ...counters, snoozedUntil: now + ms };
}

/**
 * Misst Lesezeit ohne Netz zwischen zwei Tätigkeiten des Nutzers (Seitenwechsel). Online läuft nichts
 * auf; die Lücke zwischen zwei Tätigkeiten ist auf MAX_READING_GAP_MS begrenzt.
 */
export function createOfflineReadingClock(deps: { now(): number; isOnline(): boolean }) {
	let last: number | undefined;
	return {
		/** Der Nutzer tut etwas; gibt die seit der letzten Tätigkeit angefallene Zeit ohne Netz zurück. */
		touch(): number {
			const now = deps.now();
			const gap = last === undefined ? 0 : Math.min(Math.max(0, now - last), MAX_READING_GAP_MS);
			last = now;
			return deps.isOnline() ? 0 : gap;
		},
		/** Beginn einer neuen Lesesitzung (Reader geöffnet). */
		reset(): void {
			last = undefined;
		}
	};
}

// ---- Erinnerung --------------------------------------------------------------------------------

/** Die einzigen Stellen, an denen die App erinnern darf (FR-315): nie mitten auf einer Seite. */
export const REMINDER_MOMENTS = ['chapter-end', 'leave-reader', 'app-start'] as const;
export type ReminderMoment = (typeof REMINDER_MOMENTS)[number];

export interface ThresholdSetting {
	/** Einzeln abschaltbar. */
	enabled: boolean;
	threshold: number;
}

export interface ReminderSettings {
	/** Lesezeit ohne Netz in Minuten. */
	minutes: ThresholdSetting;
	/** Offline gelesene Kapitel. */
	chapters: ThresholdSetting;
}

export const DEFAULT_SNOOZE_MS = 30 * 60_000;

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
	minutes: { enabled: true, threshold: 60 },
	chapters: { enabled: true, threshold: 3 }
};

export interface ReminderDecision {
	due: boolean;
	/** Welche Schwelle erreicht ist (zuerst die Lesezeit). */
	reason: 'minutes' | 'chapters' | null;
	minutes: number;
	chapters: number;
}

/**
 * Soll jetzt erinnert werden? Nur an den drei erlaubten Stellen, nur wenn etwas offen ist, nicht während
 * der Ruhezeit nach einem "Später" und nur, wenn eine eingeschaltete Schwelle erreicht ist.
 */
export function evaluateReminder(
	counters: OfflineCounters,
	settings: ReminderSettings,
	moment: ReminderMoment,
	context: { now: number; pending: number }
): ReminderDecision {
	const minutes = Math.floor(counters.offlineMs / 60_000);
	const chapters = counters.chapters.length;
	const none: ReminderDecision = { due: false, reason: null, minutes, chapters };
	if (!(REMINDER_MOMENTS as readonly string[]).includes(moment)) return none;
	if (context.pending <= 0) return none;
	if (context.now < counters.snoozedUntil) return none;
	const usable = (s: ThresholdSetting): boolean =>
		s.enabled && Number.isFinite(s.threshold) && s.threshold >= 1;
	if (usable(settings.minutes) && minutes >= settings.minutes.threshold) {
		return { due: true, reason: 'minutes', minutes, chapters };
	}
	if (usable(settings.chapters) && chapters >= settings.chapters.threshold) {
		return { due: true, reason: 'chapters', minutes, chapters };
	}
	return none;
}

// ---- Speicher der Zähler und Einstellungen -------------------------------------------------------

export const COUNTERS_KEY = 'backup.counters';
export const REMINDER_SETTINGS_KEY = 'backup.reminders';

function parseCounters(raw: unknown): OfflineCounters | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined;
	const c = raw as Record<string, unknown>;
	if (
		typeof c.since !== 'number' ||
		typeof c.offlineMs !== 'number' ||
		typeof c.snoozedUntil !== 'number' ||
		!Array.isArray(c.chapters)
	) {
		return undefined;
	}
	return {
		since: c.since,
		offlineMs: Math.max(0, c.offlineMs),
		chapters: c.chapters.filter((k): k is string => typeof k === 'string'),
		snoozedUntil: c.snoozedUntil
	};
}

function parseThreshold(raw: unknown, fallback: ThresholdSetting): ThresholdSetting {
	if (typeof raw !== 'object' || raw === null) return fallback;
	const t = raw as Record<string, unknown>;
	return {
		enabled: typeof t.enabled === 'boolean' ? t.enabled : fallback.enabled,
		threshold:
			typeof t.threshold === 'number' && Number.isFinite(t.threshold) && t.threshold >= 1
				? Math.floor(t.threshold)
				: fallback.threshold
	};
}

export function parseReminderSettings(raw: unknown): ReminderSettings | undefined {
	if (typeof raw !== 'object' || raw === null) return undefined;
	const r = raw as Record<string, unknown>;
	return {
		minutes: parseThreshold(r.minutes, DEFAULT_REMINDER_SETTINGS.minutes),
		chapters: parseThreshold(r.chapters, DEFAULT_REMINDER_SETTINGS.chapters)
	};
}

type SettingsRepos = Pick<Repos, 'settings'>;

export const loadCounters = (repos: SettingsRepos, now: number): Promise<OfflineCounters> =>
	readParsed(repos, COUNTERS_KEY, parseCounters, initialCounters(now));

export const saveCounters = (repos: SettingsRepos, counters: OfflineCounters): Promise<void> =>
	repos.settings.set(COUNTERS_KEY, counters);

export const loadReminderSettings = (repos: SettingsRepos): Promise<ReminderSettings> =>
	readParsed(repos, REMINDER_SETTINGS_KEY, parseReminderSettings, DEFAULT_REMINDER_SETTINGS);

export const saveReminderSettings = (
	repos: SettingsRepos,
	settings: ReminderSettings
): Promise<void> => repos.settings.set(REMINDER_SETTINGS_KEY, settings);

/** Ändert die gespeicherten Zähler (lesen, ändern, schreiben). */
export async function updateCounters(
	repos: SettingsRepos,
	now: number,
	change: (counters: OfflineCounters) => OfflineCounters
): Promise<OfflineCounters> {
	const next = change(await loadCounters(repos, now));
	await saveCounters(repos, next);
	return next;
}

/**
 * Prüft, ob an dieser Stelle erinnert werden soll (gespeicherte Zähler und Einstellungen, offene
 * Einträge aus der Outbox).
 */
export async function checkReminder(
	repos: Pick<Repos, 'settings' | 'outbox' | 'progress'>,
	moment: ReminderMoment,
	now: number
): Promise<ReminderDecision> {
	const [counters, settings, summary] = await Promise.all([
		loadCounters(repos, now),
		loadReminderSettings(repos),
		summarizeOutbox(repos)
	]);
	return evaluateReminder(counters, settings, moment, { now, pending: summary.total });
}
