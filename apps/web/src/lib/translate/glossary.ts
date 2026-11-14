// Namensliste pro Serie und Zielsprache (T-709, FR-809): feste Übersetzungen für Figuren, Orte und Begriffe.
//
// Die Liste liegt in der Tabelle glossaries (Schlüssel [seriesId+targetLang]), geht mit jeder Anfrage an den
// Dienst (dort auch in den Cache-Schlüssel) und ist Teil des Einstellungs-Exports (exportGlossaries).
// Reine Funktionen mit eingespeistem Repository; Grenzen schützen Anfragen und Speicher.

import * as v from 'valibot';
import type { ContentKey } from '#lib/sources/keys.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { GlossaryEntry } from './types.ts';

/** Höchstzahl der Einträge je Liste und Länge eines Begriffs (gleiche Grenzen prüft der Dienst). */
export const MAX_GLOSSARY_ENTRIES = 100;
export const MAX_TERM_LENGTH = 80;

type GlossaryRepos = Pick<Repos, 'glossaries'>;

/** Bereinigt einen Eintrag: Leerraum kürzen, Länge begrenzen. undefined, wenn Quelle oder Ziel leer sind. */
export function cleanEntry(entry: GlossaryEntry): GlossaryEntry | undefined {
	const source = entry.source.trim().slice(0, MAX_TERM_LENGTH);
	const target = entry.target.trim().slice(0, MAX_TERM_LENGTH);
	return source && target ? { source, target } : undefined;
}

/** Bereinigt eine Liste: leere Einträge fallen weg, gleiche Quellbegriffe zählen einmal (der letzte gewinnt). */
export function normalizeEntries(entries: readonly GlossaryEntry[]): GlossaryEntry[] {
	const bySource = new Map<string, GlossaryEntry>();
	for (const raw of entries) {
		const entry = cleanEntry(raw);
		if (!entry) continue;
		const key = entry.source.toLocaleLowerCase();
		// Erneutes Einfügen verschiebt den Eintrag ans Ende, damit er erkennbar der jüngste ist.
		bySource.delete(key);
		bySource.set(key, entry);
	}
	return [...bySource.values()].slice(0, MAX_GLOSSARY_ENTRIES);
}

export type AddResult =
	| { ok: true; entries: GlossaryEntry[]; replaced: boolean }
	| { ok: false; reason: 'empty' | 'full' };

/** Fügt einen Begriff hinzu oder ersetzt den mit gleichem Quellbegriff. */
export function addEntry(entries: readonly GlossaryEntry[], entry: GlossaryEntry): AddResult {
	const cleaned = cleanEntry(entry);
	if (!cleaned) return { ok: false, reason: 'empty' };
	const key = cleaned.source.toLocaleLowerCase();
	const replaced = entries.some((e) => e.source.toLocaleLowerCase() === key);
	if (!replaced && entries.length >= MAX_GLOSSARY_ENTRIES) return { ok: false, reason: 'full' };
	return { ok: true, entries: normalizeEntries([...entries, cleaned]), replaced };
}

export function removeEntry(entries: readonly GlossaryEntry[], source: string): GlossaryEntry[] {
	const key = source.toLocaleLowerCase();
	return entries.filter((e) => e.source.toLocaleLowerCase() !== key);
}

// ---- Speicher ----------------------------------------------------------------------------------

const EntriesSchema = v.array(v.object({ source: v.string(), target: v.string() }));

export async function loadGlossary(
	repos: GlossaryRepos,
	seriesKey: ContentKey,
	targetLang: string
): Promise<GlossaryEntry[]> {
	const record = await repos.glossaries.get(seriesKey, targetLang);
	const parsed = v.safeParse(EntriesSchema, record?.entries);
	return parsed.success ? normalizeEntries(parsed.output) : [];
}

export async function saveGlossary(
	repos: GlossaryRepos,
	seriesKey: ContentKey,
	targetLang: string,
	entries: readonly GlossaryEntry[],
	now: number
): Promise<GlossaryEntry[]> {
	const clean = normalizeEntries(entries);
	await repos.glossaries.put({ seriesId: seriesKey, targetLang, entries: clean, updatedAt: now });
	return clean;
}

// ---- Einstellungs-Export -----------------------------------------------------------------------

export const GLOSSARY_EXPORT_FORMAT = 'pagefliqqer-glossaries';
export const GLOSSARY_EXPORT_VERSION = 1;

const ExportSchema = v.object({
	format: v.literal(GLOSSARY_EXPORT_FORMAT),
	version: v.pipe(v.number(), v.integer(), v.minValue(1)),
	glossaries: v.array(
		v.object({
			seriesKey: v.pipe(v.string(), v.minLength(1)),
			targetLang: v.pipe(v.string(), v.minLength(1)),
			entries: EntriesSchema,
			updatedAt: v.pipe(v.number(), v.finite())
		})
	)
});
export type GlossaryExport = v.InferOutput<typeof ExportSchema>;

/** Alle Namenslisten als Teil des Einstellungs-Exports; enthält nur Begriffe, nie Schlüssel oder Seiteninhalte. */
export async function exportGlossaries(repos: Pick<Repos, 'glossaries'>): Promise<GlossaryExport> {
	const all = await repos.glossaries.list();
	return {
		format: GLOSSARY_EXPORT_FORMAT,
		version: GLOSSARY_EXPORT_VERSION,
		glossaries: all
			.map((record) => ({
				seriesKey: record.seriesId,
				targetLang: record.targetLang,
				entries: normalizeEntries(record.entries),
				updatedAt: record.updatedAt
			}))
			.filter((record) => record.entries.length > 0)
	};
}

export type GlossaryImportResult =
	{ ok: true; lists: number; entries: number } | { ok: false; reason: 'format' | 'version' };

/**
 * Spielt Namenslisten ein. Je Serie und Sprache werden die Einträge zusammengeführt; bei gleichem
 * Quellbegriff gewinnt die Liste mit dem jüngeren Stand.
 */
export async function importGlossaries(
	repos: GlossaryRepos,
	raw: unknown,
	now: number
): Promise<GlossaryImportResult> {
	const parsed = v.safeParse(ExportSchema, raw);
	if (!parsed.success) return { ok: false, reason: 'format' };
	if (parsed.output.version > GLOSSARY_EXPORT_VERSION) return { ok: false, reason: 'version' };
	let lists = 0;
	let entries = 0;
	for (const incoming of parsed.output.glossaries) {
		const record = await repos.glossaries.get(incoming.seriesKey, incoming.targetLang);
		const local = normalizeEntries(record?.entries ?? []);
		const newer = incoming.updatedAt >= (record?.updatedAt ?? 0);
		const merged = newer ? [...local, ...incoming.entries] : [...incoming.entries, ...local];
		const clean = await saveGlossary(repos, incoming.seriesKey, incoming.targetLang, merged, now);
		lists += 1;
		entries += clean.length;
	}
	return { ok: true, lists, entries };
}
