// Integritätsprüfung und Reparatur (T-309, FR-313, NFR-06).
//
// iPadOS kann den Speicher einer Web-App ganz oder teilweise räumen. Diese Prüfung gleicht die Tabellen
// downloads, pages und epubResources mit den Dateien ab, die der Storage-Client tatsächlich findet:
//
//  - Ein als vollständig markiertes Kapitel, dem Dateien fehlen (oder deren Größe nicht stimmt), wird als
//    unvollständig markiert (state 'error', error 'incomplete') und kann mit einem Aufruf neu eingereiht
//    werden (repairIncomplete). Die Einträge zu fehlenden Dateien entfallen, damit Zähler stimmen und die
//    Wiederaufnahme genau die fehlenden Seiten lädt.
//  - Verwaiste Dateien (Kapitel ohne Download-Eintrag, nicht referenzierte Dateien fertiger Kapitel,
//    Reste abgebrochener Schreibvorgänge) und verwaiste Einträge werden entfernt.
//
// Geprüft wird nur /v1/chapters; Cover liegen getrennt und ohne Zustandsmarke (covers/store.ts).

import type { ContentKey } from '#lib/sources/keys.ts';
import type { StorageClient } from './client.ts';
import { chapterDirOfPath, chapterPrefix } from './opfs-paths.ts';
import type { Repos } from './repos/index.ts';

export const CHAPTERS_PREFIX = '/v1/chapters';
export const INCOMPLETE_ERROR = 'incomplete';

export interface IntegrityDeps {
	repos: Pick<Repos, 'downloads' | 'pages' | 'epubResources'>;
	storage: StorageClient;
}

export interface IncompleteChapter {
	chapterId: ContentKey;
	/** Zahl fehlender (oder beschädigter) Einheiten. */
	missing: number;
	total: number;
}

export interface IntegrityReport {
	/** Zahl der als vollständig markierten Kapitel, die geprüft wurden. */
	checked: number;
	/** Kapitel, denen Dateien fehlen; sie sind nun als unvollständig markiert. */
	incomplete: IncompleteChapter[];
	/** Zahl entfernter verwaister Dateien. */
	orphanFiles: number;
	/** Zahl entfernter verwaister Datenbankeinträge. */
	orphanRows: number;
	/** Ordner mit Resten abgebrochener Schreibvorgänge wurden bereinigt (Zahl der Reste). */
	sweptPartials: number;
}

export interface IntegrityOptions {
	/** Verwaiste Dateien und Einträge entfernen (Standard: ja). */
	removeOrphans?: boolean;
	/** Unvollständige Kapitel markieren (Standard: ja); sonst nur melden. */
	mark?: boolean;
}

/** Gleicht Datenbank und Dateien ab. */
export async function checkIntegrity(
	deps: IntegrityDeps,
	options: IntegrityOptions = {}
): Promise<IntegrityReport> {
	const { repos, storage } = deps;
	const removeOrphans = options.removeOrphans ?? true;
	const mark = options.mark ?? true;
	const report: IntegrityReport = {
		checked: 0,
		incomplete: [],
		orphanFiles: 0,
		orphanRows: 0,
		sweptPartials: 0
	};

	// Reste halb geschriebener Dateien zuerst entfernen; danach sind alle gelisteten Dateien gültig.
	if (removeOrphans) report.sweptPartials = await storage.sweep(CHAPTERS_PREFIX);

	const [entries, downloads, pageRows, resourceRows] = await Promise.all([
		storage.list(CHAPTERS_PREFIX),
		repos.downloads.list(),
		repos.pages.all(),
		repos.epubResources.all()
	]);
	const sizes = new Map(entries.map((e) => [e.path, e.bytes]));
	const downloadById = new Map(downloads.map((d) => [d.chapterId, d]));
	const downloadByDir = new Map(downloads.map((d) => [chapterPrefix(d.chapterId), d]));

	const rowsByChapter = new Map<
		ContentKey,
		{ pages: typeof pageRows; resources: typeof resourceRows }
	>();
	const slot = (id: ContentKey) => {
		let s = rowsByChapter.get(id);
		if (!s) rowsByChapter.set(id, (s = { pages: [], resources: [] }));
		return s;
	};
	for (const row of pageRows) slot(row.chapterId).pages.push(row);
	for (const row of resourceRows) slot(row.chapterId).resources.push(row);

	/** Pfade, die ein vorhandener Download für sich beansprucht. */
	const referenced = new Set<string>();

	for (const download of downloads) {
		const own = rowsByChapter.get(download.chapterId) ?? { pages: [], resources: [] };
		for (const row of own.pages) referenced.add(row.path);
		for (const row of own.resources) referenced.add(row.path);
		if (download.state !== 'complete') continue;
		report.checked++;

		const goodPage = (path: string, bytes: number) => sizes.get(path) === bytes;
		const goodPages = own.pages.filter((r) => goodPage(r.path, r.bytes));
		const badPages = own.pages.filter((r) => !goodPage(r.path, r.bytes));
		const goodResources = own.resources.filter((r) => goodPage(r.path, r.bytes));
		const badResources = own.resources.filter((r) => !goodPage(r.path, r.bytes));

		// Bilder: Jede der unitsTotal Seiten muss vorhanden sein. Andere Arten: nur die Einträge zählen.
		const total =
			download.kind === 'image' ? download.unitsTotal : own.pages.length + own.resources.length;
		const present =
			download.kind === 'image' ? goodPages.length : goodPages.length + goodResources.length;
		const missing = Math.max(total - present, 0);
		if (missing === 0 && badPages.length === 0 && badResources.length === 0) continue;

		report.incomplete.push({ chapterId: download.chapterId, missing: Math.max(missing, 1), total });
		if (!mark) continue;
		// Einträge ohne gültige Datei entfernen: Zähler stimmen, die Wiederaufnahme lädt genau diese Seiten.
		await repos.pages.removeMany(badPages.map((r) => [r.chapterId, r.page]));
		await repos.epubResources.removeMany(badResources.map((r) => [r.chapterId, r.file]));
		for (const row of [...badPages, ...badResources]) referenced.delete(row.path);
		await repos.downloads.update(download.chapterId, {
			state: 'error',
			error: INCOMPLETE_ERROR,
			unitsDone: present,
			bytes: [...goodPages, ...goodResources].reduce((sum, r) => sum + r.bytes, 0),
			completedAt: null
		});
	}

	if (!removeOrphans) return report;

	// Dateien: Kapitel ohne Download-Eintrag komplett, bei fertigen Kapiteln nur nicht Referenziertes.
	const orphanDirs = new Set<string>();
	const orphanPaths: string[] = [];
	for (const entry of entries) {
		const dir = chapterDirOfPath(entry.path);
		if (!dir) continue;
		const chapter = downloadByDir.get(dir);
		if (chapter === undefined) orphanDirs.add(dir);
		else if (chapter.state === 'complete' && !referenced.has(entry.path))
			orphanPaths.push(entry.path);
	}
	for (const dir of orphanDirs) report.orphanFiles += await storage.remove(dir);
	for (const path of orphanPaths) report.orphanFiles += await storage.remove(path);

	// Einträge zu Kapiteln ohne Download-Eintrag.
	for (const [chapterId, own] of rowsByChapter) {
		if (downloadById.has(chapterId)) continue;
		await repos.pages.removeMany(own.pages.map((r) => [r.chapterId, r.page]));
		await repos.epubResources.removeMany(own.resources.map((r) => [r.chapterId, r.file]));
		report.orphanRows += own.pages.length + own.resources.length;
	}
	return report;
}

export interface RepairEngine {
	resume(chapterKey: ContentKey): Promise<void>;
}

/** Reiht alle als unvollständig markierten Kapitel neu ein; gibt ihre Zahl zurück. */
export async function repairIncomplete(
	deps: Pick<IntegrityDeps, 'repos'>,
	engine: RepairEngine
): Promise<number> {
	let count = 0;
	for (const download of await deps.repos.downloads.list()) {
		if (download.state === 'error' && download.error === INCOMPLETE_ERROR) {
			await engine.resume(download.chapterId);
			count++;
		}
	}
	return count;
}

/** Prüfen und, mit einem Aufruf, alles Unvollständige neu einreihen (Knopf "Reparieren"). */
export async function checkAndRepair(
	deps: IntegrityDeps,
	engine: RepairEngine
): Promise<IntegrityReport & { requeued: number }> {
	const report = await checkIntegrity(deps);
	return { ...report, requeued: await repairIncomplete(deps, engine) };
}
