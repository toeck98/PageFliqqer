// Synthetische Testdaten des Mock-Servers (T-010). Alles hier ist frei erfunden; die Form der
// Antworten folgt den Schemas der Kavita-openapi.json 0.9.1.22. Echte Aufzeichnungen aus T-008
// ersetzen diese Daten später, soweit sie von den Schemas abweichen.

export const MANGA_FORMAT = { Image: 0, Archive: 1, Unknown: 2, Epub: 3, Pdf: 4 } as const;
export const LIBRARY_TYPE = { Manga: 0, Comic: 1, Book: 2 } as const;

export interface MockChapter {
	id: number;
	number: string;
	title: string;
	pages: number;
	/** Nullbasierte Seitenindizes, die doppelt so breit sind (Doppelseiten). */
	widePages: number[];
	/** Spielt für den Farbton der erzeugten Seitenbilder eine Rolle. */
	hue: number;
}

export interface MockVolume {
	id: number;
	number: number;
	name: string;
	chapters: MockChapter[];
}

export interface MockSeries {
	id: number;
	libraryId: number;
	name: string;
	format: number;
	volumes: MockVolume[];
}

export interface MockLibrary {
	id: number;
	name: string;
	type: number;
}

export interface MockReadingList {
	id: number;
	title: string;
	summary: string;
	/** Kapitel-IDs in Listenreihenfolge. */
	chapterIds: number[];
}

export const LIBRARIES: MockLibrary[] = [
	{ id: 1, name: 'Mock Comics', type: LIBRARY_TYPE.Comic },
	{ id: 2, name: 'Mock Manga und Bücher', type: LIBRARY_TYPE.Manga }
];

const ch = (
	id: number,
	number: string,
	title: string,
	pages: number,
	hue: number,
	widePages: number[] = []
): MockChapter => ({
	id,
	number,
	title,
	pages,
	widePages,
	hue
});

export const SERIES: MockSeries[] = [
	{
		id: 1,
		libraryId: 1,
		name: 'Mock Comic Eins',
		format: MANGA_FORMAT.Archive,
		volumes: [
			{ id: 11, number: 1, name: 'Band 1', chapters: [ch(101, '1', 'Testausgabe', 30, 210, [14])] }
		]
	},
	{
		id: 2,
		libraryId: 1,
		name: 'Mock Comic Zwei',
		format: MANGA_FORMAT.Archive,
		volumes: [
			{ id: 12, number: 1, name: 'Band 1', chapters: [ch(102, '1', 'Zweite Testausgabe', 10, 20)] }
		]
	},
	{
		id: 3,
		libraryId: 2,
		name: 'Mock PDF',
		format: MANGA_FORMAT.Pdf,
		volumes: [
			{ id: 13, number: 1, name: 'Band 1', chapters: [ch(301, '1', 'Testdokument', 12, 120)] }
		]
	},
	{
		id: 4,
		libraryId: 2,
		name: 'Mock Manga',
		format: MANGA_FORMAT.Archive,
		volumes: [
			{ id: 14, number: 1, name: 'Band 1', chapters: [ch(201, '1', 'Testkapitel', 20, 330)] }
		]
	},
	{
		id: 5,
		libraryId: 2,
		name: 'Mock EPUB',
		format: MANGA_FORMAT.Epub,
		volumes: [{ id: 15, number: 1, name: 'Band 1', chapters: [ch(401, '1', 'Testbuch', 5, 60)] }]
	}
];

/** Eine Leseliste über zwei Serien (Abnahme T-010). */
export const READING_LISTS: MockReadingList[] = [
	{
		id: 1,
		title: 'Mock Leseliste',
		summary: 'Zwei Serien in fester Reihenfolge.',
		chapterIds: [101, 102]
	}
];

export interface ChapterRef {
	series: MockSeries;
	volume: MockVolume;
	chapter: MockChapter;
	library: MockLibrary;
}

export function findChapter(chapterId: number): ChapterRef | undefined {
	for (const series of SERIES)
		for (const volume of series.volumes)
			for (const chapter of volume.chapters)
				if (chapter.id === chapterId) {
					const library = LIBRARIES.find((l) => l.id === series.libraryId);
					if (library) return { series, volume, chapter, library };
				}
	return undefined;
}

export const seriesPages = (s: MockSeries) =>
	s.volumes.flatMap((v) => v.chapters).reduce((n, c) => n + c.pages, 0);

/** Seiten des EPUBs: kurzer, frei erfundener Text. Bilder und Stylesheet liegen unter "Ressourcen". */
export function epubPageBody(chapter: MockChapter, page: number): string {
	return [
		`<h2 id="kap-${page}">Abschnitt ${page + 1}</h2>`,
		`<p id="p-${page}-1">Dies ist ein erfundener Absatz für Seite ${page + 1} von ${chapter.pages}.</p>`,
		`<p id="p-${page}-2">Zweiter Absatz mit einem <a href="#kap-${page}">Verweis auf die Überschrift</a>.</p>`,
		`<img src="RESOURCE:cover.svg" alt="Platzhalterbild" />`
	].join('\n');
}

export const EPUB_RESOURCES: Record<string, { type: string; body: string }> = {
	'cover.svg': {
		type: 'image/svg+xml',
		body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#9ec5e8"/><text x="10" y="45" font-size="20">Mock</text></svg>'
	},
	'style.css': { type: 'text/css', body: 'p { margin: 0 0 1em; }\nh2 { font-size: 1.4em; }\n' }
};

export interface MockCollection {
	id: number;
	title: string;
	/** Serien-IDs der Sammlung. */
	seriesIds: number[];
}

/** Eine Sammlung über zwei Serien (T-606, FR-107). */
export const MOCK_COLLECTIONS: MockCollection[] = [
	{ id: 1, title: 'Mock Sammlung', seriesIds: [1, 4] }
];

/** Serien der Merkliste "Want to read" (T-606, FR-107). */
export const MOCK_WANT_TO_READ: number[] = [2];
