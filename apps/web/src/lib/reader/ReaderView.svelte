<script lang="ts">
	// Der Bild-Reader als Ganzes (T-204 bis T-209): öffnet ein Kapitel, bestimmt Lesekontext, Einstellungen und
	// Startseite, verbindet Viewer, Seitenlader, Menü und Fortschritt und wechselt über den Lesekontext
	// zwischen Kapiteln. Die Routen /reader/[id] und /read/[chapterId] zeigen beide diese Ansicht.
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { createBrowserWakeLock } from '#lib/app/wake-lock.ts';
	import { createReadAheadTrigger, type ReadAheadTrigger } from '#lib/downloads/read-ahead.ts';
	import { downloadService, getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { freeStorageBytes } from '#lib/downloads/space.ts';
	import { activeSource } from '#lib/library/context.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { isOfflineError } from '#lib/sources/errors.ts';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import type { ReadableUnit } from '#lib/sources/types.ts';
	import { getStorageClient } from '#lib/storage/client.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { syncService } from '#lib/sync/service.svelte.ts';
	import {
		accrueOfflineReading,
		countOfflineChapter,
		createOfflineReadingClock,
		updateCounters
	} from '#lib/sync/backup.ts';
	import BackupReminder from '#lib/sync/BackupReminder.svelte';
	import {
		createProgressTracker,
		resolveChapterChange,
		resumeChapter,
		type ProgressDeps,
		type ProgressTracker
	} from '#lib/sync/progress.ts';
	import { buttonClass } from '#lib/ui/button.ts';
	import {
		contextFromSearch,
		readerParams,
		createReadingContextService,
		type ListPosition,
		type Neighbor,
		type ReadingContext,
		type SearchParams
	} from './context.ts';
	import { describeForReader, isPagedImageFormat, pdfOptionsFor } from './formats.ts';
	import { isActivatable, isTypingTarget, keyAction } from './keys.ts';
	import BookmarkList from './BookmarkList.svelte';
	import { localBookmarks, refreshBookmarks, setBookmark, toggleBookmark } from './bookmarks.ts';
	import ChapterEnd from './ChapterEnd.svelte';
	import { endView } from './chapter-end.ts';
	import { backgroundColor, foregroundFor } from './display-filters.ts';
	import DisplayFilters from './DisplayFilters.svelte';
	import { startKeepAwake, type KeepAwake } from './keep-awake.ts';
	import { createLocalPageReader, describeLocalUnit, touchDownload } from './offline-unit.ts';
	import { createPaceRecorder, loadPace, savePace } from './pace.ts';
	import { createPageLoader, type PageLoader } from './page-loader.ts';
	import PagedViewer from './PagedViewer.svelte';
	import {
		listScope,
		loadPrefs,
		promoteSeriesToLibrary,
		resetSeriesPrefs,
		saveReaderChanges,
		savePrefs,
		seriesScope,
		spreadOptionsFor,
		viewMode,
		DEFAULT_PREFS,
		type ReaderPrefs
	} from './prefs.ts';
	import ReaderChrome from './ReaderChrome.svelte';
	import ReaderSettings from './ReaderSettings.svelte';
	import ScrollViewer from './ScrollViewer.svelte';
	import { splitActive } from './split.ts';
	import { createSpreadPlan, type PageShape } from './spreads.ts';
	import { createThumbnailLoader, shrinkInBrowser, type ThumbnailLoader } from './thumbnails.ts';
	import type { Size } from './view-math.ts';

	interface Props {
		chapterKey: ContentKey;
		/** Suchparameter der Adresse: ?list=<Leseliste> setzt den Lesekontext, ?at=end öffnet am Kapitelende. */
		search: SearchParams;
	}

	let { chapterKey, search }: Props = $props();

	type Failure = 'offline' | 'failed' | 'unsupported' | 'nosource';

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	/** Das Kapitel ist ein PDF, das Kavita beim Öffnen serverseitig zerlegt (Ladehinweis, T-401). */
	let preparingPdf = $state(false);
	let failure = $state<Failure>('failed');
	let unit = $state.raw<ReadableUnit>();
	let context = $state.raw<ReadingContext>();
	let prefs = $state<ReaderPrefs>({ ...DEFAULT_PREFS });
	let page = $state(0);
	let loader = $state.raw<PageLoader>();
	let tracker: ProgressTracker | undefined;
	let readAhead: ReadAheadTrigger | undefined;
	let seriesName = $state('');
	let listTitle = $state('');
	let listPosition = $state.raw<ListPosition | null>(null);
	let prevNeighbor = $state.raw<Neighbor>();
	let nextNeighbor = $state.raw<Neighbor>();
	let menuVisible = $state(false);
	let settingsOpen = $state(false);
	let notice = $state('');
	let noticeTimer: ReturnType<typeof setTimeout> | undefined;
	let viewer = $state<ReturnType<typeof PagedViewer>>();
	let reminder = $state<ReturnType<typeof BackupReminder>>();
	let innerWidth = $state(1024);
	let innerHeight = $state(768);
	let retry = $state(0);
	// Komfortfunktionen (P6)
	let thumbnails = $state.raw<ThumbnailLoader>();
	let bookmarkPages = $state<number[]>([]);
	let bookmarksSupported = $state(false);
	let bookmarkListOpen = $state(false);
	let promoteMessage = $state('');
	let chapterEndOpen = $state(false);
	let endNext = $state.raw<Neighbor>();
	let endTitle = $state('');
	let endSeries = $state('');
	let awake: KeepAwake | undefined;
	let maintainedFor: ContentKey | undefined;
	let maintenanceTimer: ReturnType<typeof setTimeout> | undefined;

	const repos = getRepos();
	const pace = createPaceRecorder({
		now: () => Date.now(),
		load: () => loadPace(repos),
		save: (state) => savePace(repos, state)
	});
	/** Ist das nächste Kapitel der Zwischenseite vollständig heruntergeladen? (aktualisiert sich live) */
	const endDownloaded = liveState(
		(key: ContentKey | undefined) => (key ? repos.downloads.isComplete(key) : false),
		false,
		() =>
			endNext?.status === 'found' || endNext?.status === 'unavailable'
				? endNext.chapterKey
				: undefined
	);
	const offlineClock = createOfflineReadingClock({
		now: () => Date.now(),
		isOnline: () => online.online
	});
	const progressDeps = (): ProgressDeps => ({
		source: activeSource(),
		repos,
		isOnline: () => online.online,
		now: () => Date.now()
	});
	const contextService = () =>
		createReadingContextService({
			source: activeSource(),
			repos,
			isOnline: () => online.online
		});

	const landscape = $derived(innerWidth > innerHeight);
	const view = $derived(viewMode(prefs, landscape));
	const pageCount = $derived(unit?.pages ?? 0);
	const widePages = $derived(
		new Set((unit?.dimensions ?? []).filter((d) => d.isWide).map((d) => d.page))
	);
	/** Breite Seiten im Hochformat in Hälften zeigen (FR-609). */
	const splitting = $derived(
		view.mode === 'paged' &&
			splitActive({
				enabled: prefs.splitWide,
				landscape,
				layout: view.layout,
				direction: view.direction
			})
	);
	const background = $derived(backgroundColor(prefs.background));
	const foreground = $derived(foregroundFor(prefs.background));

	/** Maße je Seite aus chapter-info (unbekannte Einträge undefined). */
	const dimensions = $derived.by<(Size | undefined)[]>(() => {
		const list: (Size | undefined)[] = Array.from({ length: pageCount }, () => undefined);
		for (const d of unit?.dimensions ?? []) {
			if (d.page >= 0 && d.page < pageCount && d.width > 0 && d.height > 0) {
				list[d.page] = { width: d.width, height: d.height };
			}
		}
		return list;
	});
	const plan = $derived.by(() => {
		const shapes: PageShape[] = Array.from({ length: pageCount }, (_, index) => ({
			isWide: unit?.dimensions?.find((d) => d.page === index)?.isWide ?? false
		}));
		return createSpreadPlan(shapes, spreadOptionsFor(prefs, landscape));
	});

	// ---- Kapitel öffnen ---------------------------------------------------------------------------

	$effect(() => {
		const key = chapterKey;
		const params = search;
		void retry;
		const controller = new AbortController();
		const { signal } = controller;
		let localLoader: PageLoader | undefined;
		let localTracker: ProgressTracker | undefined;

		status = 'loading';
		preparingPdf = false;
		menuVisible = false;
		chapterEndOpen = false;
		bookmarkListOpen = false;
		pace.reset();
		prevNeighbor = undefined;
		nextNeighbor = undefined;
		let localThumbnails: ThumbnailLoader | undefined;
		// Das offene Kapitel wird nie automatisch gelöscht (FR-603, FR-616).
		downloadService.setOpenChapter(key);

		function fail(reason: Failure): void {
			failure = reason;
			status = 'error';
		}

		// Der synchrone Teil von open() liest reaktive Werte (online); sie sollen den Effekt nicht neu starten.
		untrack(
			() =>
				void (async () => {
					try {
						const source = activeSource();
						if (!source) return fail('nosource');
						const next = await describe(key, signal);
						if (signal.aborted) return;
						if (!next) return fail(online.online ? 'failed' : 'offline');
						if (next.format === 'epub') {
							const qs = params.toString();
							await goto(
								qs
									? resolve(`/book/[chapterId]?${qs}`, { chapterId: key })
									: resolve('/book/[chapterId]', { chapterId: key }),
								{ replaceState: true }
							);
							return;
						}
						if (!isPagedImageFormat(next.format)) return fail('unsupported');

						const ctx = contextFromSearch(params, next.seriesKey);
						const loaded = await loadPrefs(repos, {
							libraryKey: next.libraryKey,
							seriesKey: next.seriesKey,
							listKey: ctx.kind === 'list' ? ctx.readingListKey : undefined,
							format: next.format
						});
						// PDF-Seiten gibt Kavita nur mit extractPdf=true als Bild heraus (D-07).
						const pageOptions = pdfOptionsFor(next.format);
						const target = {
							chapterKey: key,
							seriesKey: next.seriesKey,
							volumeKey: next.volumeKey,
							libraryKey: next.libraryKey,
							pages: next.pages
						};
						const resume = await resumeChapter(progressDeps(), target, { signal });
						if (signal.aborted) return;
						const startPage =
							params.get('at') === 'end' ? Math.max(0, next.pages - 1) : resume.page;

						const dims = new Map(next.dimensions?.map((d) => [d.page, d]));
						localLoader = createPageLoader(
							{
								fetchPage: (chapter, index, o) =>
									source.fetchPage(chapter, index, { ...o, ...pageOptions }),
								readLocal: createLocalPageReader({ repos, storage: getStorageClient() }),
								createObjectURL: (blob) => URL.createObjectURL(blob),
								revokeObjectURL: (url) => URL.revokeObjectURL(url)
							},
							{
								chapterKey: key,
								pageCount: next.pages,
								dimensionsOf: (index) => dims.get(index)
							}
						);
						localTracker = createProgressTracker(progressDeps(), target);
						localTracker.setBaseline(startPage);
						// Vorschaubilder für den Seitenregler: online von der Quelle, sonst aus der gespeicherten Seite.
						const readLocal = createLocalPageReader({ repos, storage: getStorageClient() });
						localThumbnails = createThumbnailLoader(
							{
								isOnline: () => online.online,
								fetchRemote:
									source.capabilities.thumbnails && source.thumbnail
										? (chapter, index, thumbSignal) =>
												source.thumbnail!(chapter, index, { signal: thumbSignal })
										: undefined,
								readLocal: async (chapter, index, thumbSignal) =>
									(await readLocal(chapter, index, { signal: thumbSignal })) ?? null,
								shrink: shrinkInBrowser,
								createObjectURL: (blob) => URL.createObjectURL(blob),
								revokeObjectURL: (url) => URL.revokeObjectURL(url)
							},
							{ chapterKey: key }
						);
						if (resume.needsSync) void localTracker.flush();
						void touchDownload(repos, key, Date.now()).catch(() => undefined);
						offlineClock.reset();

						const service = contextService();
						const ref = { chapterKey: key, seriesKey: next.seriesKey, volumeKey: next.volumeKey };
						const [position, before, after, series, list] = await Promise.all([
							service.position(ctx, key).catch(() => null),
							service.neighbor(ctx, ref, 'prev', { signal }).catch(() => undefined),
							service.neighbor(ctx, ref, 'next', { signal }).catch(() => undefined),
							repos.series.get(next.seriesKey),
							ctx.kind === 'list' ? repos.readingLists.get(ctx.readingListKey) : undefined
						]);
						if (signal.aborted) return;

						unit = next;
						context = ctx;
						prefs = loaded;
						page = startPage;
						loader = localLoader;
						tracker = localTracker;
						readAhead = createReadAheadTrigger({
							settings: () => ({ enabled: prefs.readAhead, threshold: prefs.readAheadAt }),
							isOnline: () => online.online,
							next: () => service.neighbor(ctx, ref, 'next'),
							existing: (id) => repos.downloads.get(id),
							estimate: (id) => source.estimateSize('chapter', id),
							freeBytes: () => freeStorageBytes(),
							enqueue: (id) => getDownloadEngine().enqueue(id, { origin: 'ahead' }),
							now: () => Date.now()
						});
						listPosition = position;
						prevNeighbor = before;
						nextNeighbor = after;
						seriesName = series?.name ?? '';
						listTitle = list?.title ?? '';
						thumbnails = localThumbnails;
						bookmarksSupported = source.capabilities.bookmarks;
						bookmarkPages = await localBookmarks(repos, key);
						status = 'ready';
						void readAhead.onPage(startPage, next.pages).catch(() => undefined);
						// Lesezeichen der Quelle nachladen (A-27); der lokale Stand steht schon.
						void refreshBookmarks({ repos, source, isOnline: () => online.online }, key, signal)
							.then((pages) => {
								if (!signal.aborted) bookmarkPages = pages;
							})
							.catch(() => undefined);
					} catch (error) {
						if (signal.aborted) return;
						fail(isOfflineError(error) ? 'offline' : 'failed');
					}
				})()
		);

		return () => {
			controller.abort();
			// Der Stand wird gesendet, bevor das Kapitel verlassen wird.
			void localTracker?.dispose();
			localLoader?.dispose();
			localThumbnails?.dispose();
			downloadService.setOpenChapter(null);
			if (loader === localLoader) loader = undefined;
			if (thumbnails === localThumbnails) thumbnails = undefined;
			if (tracker === localTracker) tracker = undefined;
		};
	});

	// ---- Display wach halten (FR-607) -------------------------------------------------------------

	// Solange der Reader offen ist und die Einstellung an ist; beim Verlassen wird die Sperre freigegeben.
	$effect(() => {
		if (status !== 'ready') return;
		const keep = untrack(() => prefs.keepAwake);
		const instance = startKeepAwake(createBrowserWakeLock(keep), document, keep);
		awake = instance;
		return () => {
			void instance.dispose();
			if (awake === instance) awake = undefined;
		};
	});
	$effect(() => {
		const keep = prefs.keepAwake;
		void awake?.setEnabled(keep);
	});

	/** Beschreibt das Kapitel online; ohne Netz aus dem lokalen Spiegel (chapters, downloads, pages). */
	async function describe(key: ContentKey, signal: AbortSignal): Promise<ReadableUnit | undefined> {
		const source = activeSource();
		if (source && online.online) {
			try {
				// Ist das Format aus dem lokalen Katalog schon als PDF bekannt, geht extractPdf gleich mit.
				const known = await repos.chapters.get(key);
				return await describeForReader(source, key, {
					signal,
					includeDimensions: source.capabilities.pageDimensions,
					knownFormat: known?.format,
					onPdf: () => {
						if (!signal.aborted) preparingPdf = true;
					}
				});
			} catch (error) {
				if (signal.aborted) return undefined;
				if (!isOfflineError(error)) throw error;
			}
		}
		return describeLocalUnit(repos, key);
	}

	// ---- Seite wechseln, Kapitel wechseln ----------------------------------------------------------

	function setPage(next: number): void {
		if (!unit) return;
		const clamped = Math.min(Math.max(0, Math.trunc(next)), Math.max(0, unit.pages - 1));
		// Lesetempo (Reisemodus): nur gewöhnliches Blättern zählt, Sprünge über den Regler nicht.
		if (clamped !== page) {
			if (Math.abs(clamped - page) <= 2) pace.turn();
			else pace.reset();
		}
		page = clamped;
		void tracker?.update(clamped);
		void readAhead?.onPage(clamped, unit.pages).catch(() => undefined);
		// Kapitel ausgelesen: Download-Regeln auswerten, damit das nächste fehlende eingereiht wird (FR-602).
		// Kurz warten, bis der Lesestand geschrieben ist.
		if (clamped >= unit.pages - 1 && maintainedFor !== chapterKey) {
			maintainedFor = chapterKey;
			clearTimeout(maintenanceTimer);
			maintenanceTimer = setTimeout(() => void downloadService.runMaintenance('reader'), 2500);
		}
		const deltaMs = offlineClock.touch();
		const atLastPage = !online.online && unit.pages > 0 && clamped >= unit.pages - 1;
		if (deltaMs > 0 || atLastPage) {
			const currentKey = chapterKey;
			void updateCounters(repos, Date.now(), (counters) => {
				const withTime = accrueOfflineReading(counters, deltaMs);
				return atLastPage ? countOfflineChapter(withTime, currentKey) : withTime;
			})
				.then(() => {
					if (atLastPage) void reminder?.check('chapter-end');
				})
				.catch(() => undefined);
		}
	}

	/** Suchparameter für den Wechsel zu einem anderen Kapitel: Lesekontext bleibt, optional ans Ende. */
	function chapterQuery(atEnd: boolean): string {
		const ctx = context ?? contextFromSearch(search, unit?.seriesKey ?? '');
		return readerParams(ctx, { atEnd });
	}

	function showNotice(text: string): void {
		notice = text;
		clearTimeout(noticeTimer);
		noticeTimer = setTimeout(() => (notice = ''), 4000);
	}

	async function changeChapter(direction: 'next' | 'prev'): Promise<void> {
		if (!unit || !context) return;
		await tracker?.flush();
		const neighbor = await contextService().neighbor(
			context,
			{ chapterKey, seriesKey: unit.seriesKey, volumeKey: unit.volumeKey },
			direction
		);
		const change = resolveChapterChange(neighbor);
		if (change.kind === 'open') {
			// Beim Zurückgehen öffnet das vorherige Kapitel an seinem Ende.
			const query = chapterQuery(direction === 'prev');
			await goto(
				query
					? resolve(`/reader/[id]?${query}`, { id: change.chapterKey })
					: resolve('/reader/[id]', { id: change.chapterKey })
			);
		} else if (change.kind === 'edge') {
			showNotice(direction === 'next' ? m.reader_notice_end() : m.reader_notice_start());
		} else {
			showNotice(
				change.reason === 'not-downloaded'
					? m.reader_notice_not_downloaded()
					: m.reader_notice_unknown()
			);
		}
	}

	function onedge(direction: 'next' | 'prev'): void {
		// Am Kapitelende erscheint zuerst die Zwischenseite (FR-608); zurück geht es direkt.
		if (direction === 'next') void showChapterEnd();
		else void changeChapter('prev');
	}

	/** Zwischenseite: das nächste Kapitel (in Listen der nächste Eintrag), Verfügbarkeit, Download-Knopf. */
	async function showChapterEnd(): Promise<void> {
		if (!unit || !context) return;
		await tracker?.flush();
		const neighbor =
			(await contextService()
				.neighbor(
					context,
					{ chapterKey, seriesKey: unit.seriesKey, volumeKey: unit.volumeKey },
					'next'
				)
				.catch(() => undefined)) ?? nextNeighbor;
		if (neighbor?.status === 'none') {
			showNotice(m.reader_notice_end());
			return;
		}
		endNext = neighbor;
		endTitle = '';
		endSeries = '';
		if (neighbor && (neighbor.status === 'found' || neighbor.status === 'unavailable')) {
			const known = await repos.chapters.get(neighbor.chapterKey);
			endTitle =
				known?.title || (known?.number ? m.series_chapter({ number: known.number }) : '') || '';
			const seriesRecord = known ? await repos.series.get(known.seriesId) : undefined;
			// Innerhalb einer Serie wiederholt der Serienname nichts; Listen mischen Serien.
			endSeries = context.kind === 'list' ? (seriesRecord?.name ?? '') : '';
		}
		chapterEndOpen = true;
	}

	function openNextFromEnd(): void {
		chapterEndOpen = false;
		void changeChapter('next');
	}

	function leave(): void {
		if (!context) return;
		void reminder?.check('leave-reader');
		void goto(
			context.kind === 'list'
				? resolve('/(app)/lists/[id]', { id: context.readingListKey })
				: resolve('/(app)/series/[id]', { id: unit?.seriesKey ?? context.seriesKey })
		);
	}

	// ---- Einstellungen ----------------------------------------------------------------------------

	function applyPrefs(changes: Partial<ReaderPrefs>): void {
		prefs = { ...prefs, ...changes };
		promoteMessage = '';
		if (!unit) return;
		// Geräte-Einstellungen (Helligkeit, Sepia, Hintergrund, Wach halten) gelten überall und werden global
		// gespeichert, alles andere je Serie (FR-601); "Immer eins voraus" in Listen je Liste (FR-314).
		if ('readAhead' in changes && context?.kind === 'list') {
			const { readAhead: listReadAhead, ...rest } = changes;
			void savePrefs(repos, listScope(context.readingListKey), { readAhead: listReadAhead });
			if (Object.keys(rest).length > 0) {
				void saveReaderChanges(repos, seriesScope(unit.seriesKey), rest);
			}
			return;
		}
		void saveReaderChanges(repos, seriesScope(unit.seriesKey), changes);
	}

	/** "Als Standard für diese Bibliothek übernehmen" (FR-601). */
	async function promoteToLibrary(): Promise<void> {
		if (!unit) return;
		const promoted = await promoteSeriesToLibrary(repos, unit.seriesKey, unit.libraryKey);
		promoteMessage =
			promoted.length > 0 ? m.reader_promoted({ count: promoted.length }) : m.reader_promote_none();
	}

	/** Die Serie folgt wieder der Bibliothek und den globalen Werten. */
	async function resetToLibrary(): Promise<void> {
		if (!unit) return;
		await resetSeriesPrefs(repos, unit.seriesKey);
		prefs = await loadPrefs(repos, {
			libraryKey: unit.libraryKey,
			seriesKey: unit.seriesKey,
			listKey: context?.kind === 'list' ? context.readingListKey : undefined,
			format: unit.format
		});
		promoteMessage = m.reader_reset_done();
	}

	// ---- Lesezeichen (FR-605) ----------------------------------------------------------------------

	const bookmarked = $derived(bookmarkPages.includes(page));

	function bookmarkRef(at: number) {
		return {
			chapterKey,
			seriesKey: unit?.seriesKey ?? '',
			volumeKey: unit?.volumeKey ?? '',
			page: at
		};
	}

	async function toggleCurrentBookmark(): Promise<void> {
		if (!unit) return;
		const on = await toggleBookmark(repos, bookmarkRef(page));
		bookmarkPages = await localBookmarks(repos, chapterKey);
		showNotice(on ? m.bookmark_added({ page: page + 1 }) : m.bookmark_removed({ page: page + 1 }));
		if (online.online) void syncService.syncNow();
	}

	async function removeBookmark(at: number): Promise<void> {
		await setBookmark(repos, bookmarkRef(at), false);
		bookmarkPages = await localBookmarks(repos, chapterKey);
		if (online.online) void syncService.syncNow();
	}

	// ---- Tastatur und Lebenszyklus -----------------------------------------------------------------

	function onkeydown(event: KeyboardEvent): void {
		const target = event.target as HTMLElement | null;
		if (status !== 'ready' || settingsOpen || bookmarkListOpen || isTypingTarget(target)) return;
		// Die Leertaste gehört einer fokussierten Schaltfläche oder einem Link (Bedienung per Tastatur).
		if (event.key === ' ' && isActivatable(target)) return;
		const action = keyAction(event, view.direction);
		if (!action) return;
		event.preventDefault();
		// Auf der Zwischenseite am Kapitelende: vor öffnet das nächste Kapitel, zurück und Esc schließen sie.
		if (chapterEndOpen) {
			if (action === 'next') {
				if (endView(endNext, endDownloaded.value, online.online).canOpen) openNextFromEnd();
			} else if (action === 'prev' || action === 'escape') {
				chapterEndOpen = false;
			}
			return;
		}
		switch (action) {
			case 'next':
			case 'prev':
				if (viewer) viewer.turn(action);
				break;
			case 'first':
				setPage(0);
				break;
			case 'last':
				setPage(pageCount - 1);
				break;
			case 'escape':
				if (menuVisible) menuVisible = false;
				else leave();
				break;
		}
	}

	function flushProgress(): void {
		void tracker?.flush();
	}

	$effect(() => () => {
		clearTimeout(noticeTimer);
		clearTimeout(maintenanceTimer);
	});
</script>

<svelte:window bind:innerWidth bind:innerHeight {onkeydown} onpagehide={flushProgress} />
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'hidden') flushProgress();
	}}
/>

<div
	class="fixed inset-0 overflow-hidden"
	style:background-color={background}
	style:color={foreground}
>
	{#if status === 'ready' && unit && loader && context}
		{#key chapterKey}
			{#if view.mode === 'paged'}
				<PagedViewer
					bind:this={viewer}
					{plan}
					{loader}
					{dimensions}
					{page}
					direction={view.direction}
					fit={prefs.fit}
					tapZones={prefs.tapZones}
					splitWide={splitting}
					{widePages}
					onpagechange={setPage}
					{onedge}
					ontogglemenu={() => (menuVisible = !menuVisible)}
				/>
			{:else}
				<ScrollViewer
					pageCount={unit.pages}
					{loader}
					{dimensions}
					{page}
					onpagechange={setPage}
					{onedge}
					ontogglemenu={() => (menuVisible = !menuVisible)}
				/>
			{/if}
		{/key}

		<DisplayFilters brightness={prefs.brightness} sepia={prefs.sepia} />

		<ReaderChrome
			visible={menuVisible}
			title={unit.title || m.reader_title()}
			subtitle={context.kind === 'list' ? listTitle : seriesName}
			listPosition={context.kind === 'list' ? listPosition : null}
			{page}
			pageCount={unit.pages}
			rtl={view.direction === 'rtl'}
			hasPrevChapter={prevNeighbor?.status !== 'none'}
			hasNextChapter={nextNeighbor?.status !== 'none'}
			showOffset={view.mode === 'paged' && view.layout === 'double'}
			offset={prefs.offset}
			{thumbnails}
			bookmarks={bookmarkPages}
			canBookmark={bookmarksSupported}
			{bookmarked}
			onseek={setPage}
			onprevchapter={() => void changeChapter('prev')}
			onnextchapter={() => void changeChapter('next')}
			ontoggleoffset={() => applyPrefs({ offset: !prefs.offset })}
			onsettings={() => (settingsOpen = true)}
			ontogglebookmark={() => void toggleCurrentBookmark()}
			onbookmarks={() => (bookmarkListOpen = true)}
		>
			{#snippet back()}
				{#if context?.kind === 'list'}
					<a href={resolve('/(app)/lists/[id]', { id: context.readingListKey })}>
						{m.reader_back_list()}
					</a>
				{:else if unit}
					<a href={resolve('/(app)/series/[id]', { id: unit.seriesKey })}
						>{m.reader_back_series()}</a
					>
				{/if}
			{/snippet}
		</ReaderChrome>

		<ReaderSettings
			bind:open={settingsOpen}
			{prefs}
			onchange={applyPrefs}
			onpromote={() => void promoteToLibrary()}
			onreset={() => void resetToLibrary()}
			message={promoteMessage}
			doublePages={view.mode === 'paged' && view.layout === 'double'}
		/>
		<BookmarkList
			bind:open={bookmarkListOpen}
			pages={bookmarkPages}
			onjump={setPage}
			onremove={(at) => void removeBookmark(at)}
		/>
		<BackupReminder bind:this={reminder} />

		{#if chapterEndOpen}
			<ChapterEnd
				next={endNext}
				nextTitle={endTitle}
				nextSeries={endSeries}
				downloaded={endDownloaded.value}
				online={online.online}
				isList={context.kind === 'list'}
				direction={view.direction}
				onopen={openNextFromEnd}
				onclose={() => (chapterEndOpen = false)}
				onleave={leave}
			/>
		{/if}

		{#if notice}
			<div
				role="status"
				class="pointer-events-none absolute inset-x-0 bottom-24 z-20 mx-auto w-fit max-w-[90vw] rounded-lg bg-white px-4 py-3 text-center font-medium text-black shadow-lg"
			>
				{notice}
			</div>
		{/if}
	{:else if status === 'loading'}
		<div
			role="status"
			class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white/70"
		>
			<p>{m.reader_loading()}</p>
			{#if preparingPdf}
				<p class="max-w-sm text-sm text-white/60">{m.reader_loading_pdf()}</p>
			{/if}
		</div>
	{:else}
		<div class="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
			<p role="alert">
				{#if failure === 'offline'}
					{m.reader_error_offline()}
				{:else if failure === 'unsupported'}
					{m.reader_error_unsupported()}
				{:else if failure === 'nosource'}
					{m.reader_error_nosource()}
				{:else}
					{m.reader_error_failed()}
				{/if}
			</p>
			<div class="flex flex-wrap justify-center gap-2">
				<button type="button" class={buttonClass('secondary')} onclick={() => retry++}>
					{m.reader_retry()}
				</button>
				<a href={resolve('/(app)')} class={buttonClass('primary')}>{m.back()}</a>
			</div>
		</div>
	{/if}
</div>
