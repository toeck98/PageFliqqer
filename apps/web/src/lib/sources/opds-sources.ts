// Verwaltung der OPDS-Quellen (T-904, FR-901). Logik mit eingespeisten Abhängigkeiten, ohne Oberfläche.
//
// Der Betreiber gibt Quellen frei (OPDS_KAVITA, OPDS_UPSTREAMS); der Proxy nennt sie in /opds/index.json. Die App
// bietet genau diese an: aktivieren (mit Prüfung durch Abruf des Startkatalogs), Zugangsdaten setzen, entfernen
// (mit Rückfrage zu heruntergeladenen Inhalten). Zugangsdaten stehen nur im Quellen-Datensatz in IndexedDB und
// gehen nur im Header an den Proxy; die Oberfläche zeigt sie nach dem Speichern nie.

import type { Repos } from '#lib/storage/repos/index.ts';
import type { SourceRecord } from '#lib/storage/schema.ts';
import { UnauthorizedError, isOfflineError } from './errors.ts';
import { isValidSourceId, sourceOf } from './keys.ts';
import { opdsSourceRecord, sourceIdForRoute, type OpdsAuth, type OpdsSource } from './opds.ts';

export interface IndexEntry {
	name: string;
	displayName: string;
	kind: 'kavita' | 'opds';
}

export const INDEX_URL = '/opds/index.json';

/**
 * Liest /opds/index.json. Unbrauchbare Einträge (falscher Name, fehlende Felder) entfallen; unbekannte Felder
 * werden ignoriert. Kein Eintrag enthält je eine Adresse (T-902).
 */
export function parseIndex(value: unknown): IndexEntry[] {
	if (typeof value !== 'object' || value === null) return [];
	const list = (value as { sources?: unknown }).sources;
	if (!Array.isArray(list)) return [];
	const seen = new Set<string>();
	const entries: IndexEntry[] = [];
	for (const item of list as unknown[]) {
		if (typeof item !== 'object' || item === null) continue;
		const { name, displayName, kind } = item as Record<string, unknown>;
		if (typeof name !== 'string' || !isValidSourceId(name) || seen.has(name)) continue;
		if (kind !== 'kavita' && kind !== 'opds') continue;
		seen.add(name);
		entries.push({
			name,
			displayName: typeof displayName === 'string' && displayName.trim() ? displayName : name,
			kind
		});
	}
	return entries;
}

export type IndexResult =
	{ ok: true; entries: IndexEntry[] } | { ok: false; reason: 'offline' | 'failed' };

/** Lädt die Quellenliste des Betreibers. */
export async function fetchIndex(
	fetchFn: typeof fetch,
	signal?: AbortSignal
): Promise<IndexResult> {
	let response: Response;
	try {
		response = await fetchFn(INDEX_URL, { headers: { accept: 'application/json' }, signal });
	} catch (error) {
		if (signal?.aborted) throw error;
		return { ok: false, reason: 'offline' };
	}
	if (!response.ok) return { ok: false, reason: 'failed' };
	try {
		return { ok: true, entries: parseIndex(await response.json()) };
	} catch {
		return { ok: false, reason: 'failed' };
	}
}

export interface SourcesDeps {
	repos: Pick<Repos, 'sources' | 'settings' | 'catalogCache' | 'downloads' | 'db'>;
	/** Baut die Quelle zum Datensatz und registriert sie noch nicht. */
	createSource(record: SourceRecord): OpdsSource;
	register(source: OpdsSource): void;
	unregister(sourceId: string): void;
	/** Gibt es einen Kavita-Auth-Key (Voraussetzung für Kavitas OPDS-Quelle)? */
	hasAuthKey(): boolean;
	/** Löscht ein heruntergeladenes Kapitel samt Dateien (Download-Engine). */
	removeDownload(chapterKey: string): Promise<void>;
	now(): number;
}

export type ActivateResult =
	| { ok: true; record: SourceRecord }
	| { ok: false; reason: 'no-key' | 'unauthorized' | 'offline' | 'failed' };

/**
 * Aktiviert eine Quelle: Prüfung durch Abruf des Startkatalogs, dann speichern und registrieren. Der Datensatz
 * wird erst bei bestandener Prüfung gespeichert. Ob der Server eine Suche anbietet, steht danach in den
 * Fähigkeiten (FR-903).
 */
export async function activateSource(
	deps: SourcesDeps,
	entry: IndexEntry,
	auth: OpdsAuth,
	options: { signal?: AbortSignal } = {}
): Promise<ActivateResult> {
	if (entry.kind === 'kavita' && !deps.hasAuthKey()) return { ok: false, reason: 'no-key' };
	const draft = opdsSourceRecord({ ...entry, auth, search: false, now: deps.now() });
	const probe = deps.createSource(draft);
	let search: boolean;
	try {
		const { feed } = await probe.catalog.load(probe.catalog.start(), options);
		search = feed.searchUrl !== null;
	} catch (error) {
		if (options.signal?.aborted) throw error;
		if (error instanceof UnauthorizedError) return { ok: false, reason: 'unauthorized' };
		return { ok: false, reason: isOfflineError(error) ? 'offline' : 'failed' };
	}
	const record = opdsSourceRecord({ ...entry, auth, search, now: deps.now() });
	await deps.repos.sources.put(record);
	deps.unregister(record.id);
	deps.register(deps.createSource(record));
	return { ok: true, record };
}

/** Registriert alle gespeicherten OPDS-Quellen (App-Start). Eine kaputte Quelle verhindert die anderen nicht. */
export async function registerStoredSources(
	deps: Pick<SourcesDeps, 'repos' | 'createSource' | 'register' | 'unregister'>
): Promise<void> {
	for (const record of await deps.repos.sources.list()) {
		if (record.kind !== 'opds') continue;
		try {
			deps.unregister(record.id);
			deps.register(deps.createSource(record));
		} catch {
			// Datensatz unbrauchbar: die Quelle bleibt unregistriert, die Einstellungen zeigen sie weiter.
		}
	}
}

export interface SourceDownloads {
	chapters: string[];
	bytes: number;
}

/** Heruntergeladene Inhalte einer Quelle (für die Rückfrage beim Entfernen). */
export async function downloadsOfSource(
	repos: Pick<Repos, 'downloads'>,
	sourceId: string
): Promise<SourceDownloads> {
	const mine = (await repos.downloads.list()).filter((d) => {
		try {
			return sourceOf(d.chapterId) === sourceId;
		} catch {
			return false;
		}
	});
	return {
		chapters: mine.map((d) => d.chapterId),
		bytes: mine.reduce((sum, d) => sum + d.bytes, 0)
	};
}

/**
 * Entfernt eine Quelle. Mit `deleteDownloads` verschwinden auch ihre heruntergeladenen Inhalte; sonst bleiben sie
 * erhalten (und sind offline weiter lesbar, solange ihre Seiten lokal liegen). Katalog-Zwischenspeicher, gemerkte
 * Einheiten und Kapitel-Datensätze der Quelle fallen immer weg, sofern kein Download sie noch braucht.
 */
export async function removeSource(
	deps: SourcesDeps,
	sourceId: string,
	options: { deleteDownloads: boolean }
): Promise<void> {
	const downloads = await downloadsOfSource(deps.repos, sourceId);
	if (options.deleteDownloads) {
		for (const key of downloads.chapters) await deps.removeDownload(key);
	}
	const kept = options.deleteDownloads ? new Set<string>() : new Set(downloads.chapters);
	const { db } = deps.repos;
	const prefix = `${sourceId}:`;
	await db.transaction('rw', db.settings, db.chapters, async () => {
		const settings = await db.settings.where('key').startsWith(`opds-unit:${prefix}`).toArray();
		// Einheiten heruntergeladener Kapitel bleiben, damit sie sich weiter beschreiben lassen.
		await db.settings.bulkDelete(
			settings.filter((s) => !kept.has(s.key.slice('opds-unit:'.length))).map((s) => s.key)
		);
		const chapters = await db.chapters.where('id').startsWith(prefix).primaryKeys();
		await db.chapters.bulkDelete(chapters.filter((id) => !kept.has(id)));
	});
	await deps.repos.sources.remove(sourceId);
	deps.unregister(sourceId);
}

export { sourceIdForRoute };
