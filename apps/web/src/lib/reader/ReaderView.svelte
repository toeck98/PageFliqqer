<script lang="ts">
	// Der Bild-Reader als Ganzes (T-204 bis T-209): öffnet ein Kapitel, bestimmt Lesekontext, Einstellungen und
	// Startseite, verbindet Viewer, Seitenlader, Menü und Fortschritt und wechselt über den Lesekontext
	// zwischen Kapiteln. Die Routen /reader/[id] und /read/[chapterId] zeigen beide diese Ansicht.
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { createReadAheadTrigger, type ReadAheadTrigger } from '#lib/downloads/read-ahead.ts';
	import { getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { freeStorageBytes } from '#lib/downloads/space.ts';
	import { activeSource } from '#lib/library/context.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { isOfflineError } from '#lib/sources/errors.ts';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import type { ReadableUnit } from '#lib/sources/types.ts';
	import { getStorageClient } from '#lib/storage/client.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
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
	import { createLocalPageReader, describeLocalUnit, touchDownload } from './offline-unit.ts';
	import { createPageLoader, type PageLoader } from './page-loader.ts';
	import PagedViewer from './PagedViewer.svelte';
	import {
		listScope,
		loadPrefs,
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
	import { createSpreadPlan, type PageShape } from './spreads.ts';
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

	const repos = getRepos();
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
		prevNeighbor = undefined;
		nextNeighbor = undefined;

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
						status = 'ready';
						void readAhead.onPage(startPage, next.pages).catch(() => undefined);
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
			if (loader === localLoader) loader = undefined;
			if (tracker === localTracker) tracker = undefined;
		};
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
		page = clamped;
		void tracker?.update(clamped);
		void readAhead?.onPage(clamped, unit.pages).catch(() => undefined);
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
		void changeChapter(direction);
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
		if (!unit) return;
		if ('readAhead' in changes && context?.kind === 'list') {
			const { readAhead: listReadAhead, ...rest } = changes;
			void savePrefs(repos, listScope(context.readingListKey), { readAhead: listReadAhead });
			if (Object.keys(rest).length > 0) void savePrefs(repos, seriesScope(unit.seriesKey), rest);
			return;
		}
		void savePrefs(repos, seriesScope(unit.seriesKey), changes);
	}

	// ---- Tastatur und Lebenszyklus -----------------------------------------------------------------

	function onkeydown(event: KeyboardEvent): void {
		const target = event.target as HTMLElement | null;
		if (status !== 'ready' || settingsOpen || isTypingTarget(target)) return;
		// Die Leertaste gehört einer fokussierten Schaltfläche oder einem Link (Bedienung per Tastatur).
		if (event.key === ' ' && isActivatable(target)) return;
		const action = keyAction(event, view.direction);
		if (!action) return;
		event.preventDefault();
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

	$effect(() => () => clearTimeout(noticeTimer));
</script>

<svelte:window bind:innerWidth bind:innerHeight {onkeydown} onpagehide={flushProgress} />
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'hidden') flushProgress();
	}}
/>

<div class="fixed inset-0 overflow-hidden bg-black text-white">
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
			onseek={setPage}
			onprevchapter={() => onedge('prev')}
			onnextchapter={() => onedge('next')}
			ontoggleoffset={() => applyPrefs({ offset: !prefs.offset })}
			onsettings={() => (settingsOpen = true)}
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

		<ReaderSettings bind:open={settingsOpen} {prefs} onchange={applyPrefs} />
		<BackupReminder bind:this={reminder} />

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
