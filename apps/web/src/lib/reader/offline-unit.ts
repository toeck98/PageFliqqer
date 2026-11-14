// Offline lesen (T-305, FR-305, FR-208, Flow F-03): Kapitel-Info und Seitenmaße aus Dexie, Seiten aus dem
// Speicher.
//
// Ist A-16 (chapter-info) nicht erreichbar, beschreibt describeLocalUnit das Kapitel aus den Tabellen
// chapters (Seitenzahl, Titel, Format), downloads (Zustand, Reihenfolge) und pages (Seitenmaße). Der
// readLocal-Hook des Seitenladers liest Seiten zuerst aus dem Speicher (OPFS beziehungsweise Rückfall);
// erst wenn eine Seite lokal fehlt, geht der Seitenlader ins Netz.

import type { ContentKey } from '#lib/sources/keys.ts';
import type { PageDimension, ReadableUnit } from '#lib/sources/types.ts';
import type { StorageClient } from '#lib/storage/client.ts';
import type { Repos } from '#lib/storage/repos/index.ts';
import type { PageLoaderDeps } from './page-loader.ts';

/**
 * Beschreibt ein Kapitel aus dem lokalen Spiegel. Gibt undefined zurück, wenn weder ein Katalogeintrag
 * noch ein Download bekannt ist. Seitenmaße erscheinen, soweit pages sie kennt (heruntergeladene Seiten).
 */
export async function describeLocalUnit(
	repos: Pick<Repos, 'chapters' | 'downloads' | 'pages'> & {
		settings?: Pick<Repos['settings'], 'get'>;
	},
	chapterKey: ContentKey
): Promise<ReadableUnit | undefined> {
	const [chapter, download, rows, unitSetting] = await Promise.all([
		repos.chapters.get(chapterKey),
		repos.downloads.get(chapterKey),
		repos.pages.byChapter(chapterKey),
		repos.settings
			? repos.settings.get<{ lastReadPage?: number }>(`opds-unit:${chapterKey}`)
			: Promise.resolve(undefined)
	]);
	if (!chapter && !download) return undefined;

	const pages = chapter?.pages ?? download?.unitsTotal ?? 0;
	const dimensions: PageDimension[] = rows
		.filter((r) => r.page < pages && r.width !== null && r.height !== null)
		.map((r) => ({
			page: r.page,
			width: r.width as number,
			height: r.height as number,
			isWide: r.isWide
		}));
	return {
		key: chapterKey,
		seriesKey: (chapter?.seriesId ?? download?.seriesId) as ContentKey,
		volumeKey: (chapter?.volumeId ?? download?.volumeId) as ContentKey,
		libraryKey: (chapter?.libraryId ?? download?.libraryId) as ContentKey,
		format: chapter?.format ?? download?.kind ?? 'image',
		pages,
		title: chapter?.title ?? '',
		dimensions: dimensions.length > 0 ? dimensions : undefined,
		lastReadPage: unitSetting?.lastReadPage ?? chapter?.pagesRead
	};
}

/** Der Hook readLocal des Seitenladers: Seite aus dem Speicher, sonst undefined (dann das Netz). */
export function createLocalPageReader(deps: {
	repos: Pick<Repos, 'pages'>;
	storage: Pick<StorageClient, 'read'>;
}): NonNullable<PageLoaderDeps['readLocal']> {
	return async (chapterKey, page, { signal }) => {
		const row = await deps.repos.pages.get(chapterKey, page);
		if (!row || signal.aborted) return undefined;
		// Fehlt die Datei trotz Eintrag (vom System geräumt), fällt der Lader auf das Netz zurück; die
		// Integritätsprüfung (T-309) markiert das Kapitel beim nächsten Lauf.
		return (await deps.storage.read(row.path, row.mime)) ?? undefined;
	};
}

/** Merkt, wann ein heruntergeladenes Kapitel zuletzt gelesen wurde (Aufräumen, T-6xx). */
export async function touchDownload(
	repos: Pick<Repos, 'downloads'>,
	chapterKey: ContentKey,
	now: number
): Promise<void> {
	if (await repos.downloads.get(chapterKey)) {
		await repos.downloads.update(chapterKey, { lastReadAt: now });
	}
}
