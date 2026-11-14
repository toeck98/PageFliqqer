<script lang="ts">
	// EPUB-Viewer im Shadow DOM (T-503, T-504, T-505, FR-501 bis FR-507):
	// Lädt bereinigte Buchseiten (lokal zuerst, dann Quelle), rendert im isolierten Shadow DOM mit
	// Spalten- oder Scroll-Modus, merkt Lesestelle (pageNum + bookScrollId), fängt Links ab und
	// bietet Typografie-Einstellungen sowie Inhaltsverzeichnis.
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { activeSource } from '#lib/library/context.ts';
	import { m } from '#lib/paraglide/messages.js';
	import {
		contextFromSearch,
		createReadingContextService,
		readerParams,
		type Neighbor,
		type ReadingContext,
		type SearchParams
	} from '#lib/reader/context.ts';
	import { isActivatable, isTypingTarget, keyAction } from '#lib/reader/keys.ts';
	import { describeLocalUnit, touchDownload } from '#lib/reader/offline-unit.ts';
	import { isOfflineError } from '#lib/sources/errors.ts';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import type { BookInfo, BookTocItem } from '#lib/sources/types.ts';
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
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import EpubSettings from './EpubSettings.svelte';
	import { createEpubLocalStore, loadEpubPage, type LoadedEpubPage } from './fetch.ts';
	import { classifyEpubLink } from './links.ts';
	import { describePosition, domTree, findById, locateSaved, scrollDeltaTo } from './position.ts';
	import {
		DEFAULT_EPUB_PREFS,
		epubStyleText,
		loadEpubPrefs,
		saveEpubPrefs,
		type EpubPrefs
	} from './prefs.ts';
	import { createBrowserEpubSanitizer } from './sanitize.ts';
	import themeCss from './theme.css?raw';
	import Toc from './Toc.svelte';

	interface Props {
		chapterKey: ContentKey;
		search: SearchParams;
	}

	let { chapterKey, search }: Props = $props();

	type Failure = 'offline' | 'failed' | 'nosource';

	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let pageLoading = $state(false);
	let failure = $state<Failure>('failed');
	let book = $state.raw<BookInfo>();
	let toc = $state.raw<BookTocItem[]>([]);
	let seriesName = $state('');
	let context = $state.raw<ReadingContext>();
	let prevNeighbor = $state.raw<Neighbor>();
	let nextNeighbor = $state.raw<Neighbor>();

	let prefs = $state<EpubPrefs>({ ...DEFAULT_EPUB_PREFS });
	let currentPage = $state(0);
	let columnIndex = $state(0);
	let columnCount = $state(1);

	let menuVisible = $state(false);
	let settingsOpen = $state(false);
	let tocOpen = $state(false);
	let missingAssetsNotice = $state(false);
	let externalUrl = $state('');
	let externalDialogOpen = $state(false);

	let hostEl = $state<HTMLDivElement>();
	let shadowRoot: ShadowRoot | undefined;
	let viewportEl: HTMLDivElement | undefined;
	let columnsEl: HTMLDivElement | undefined;
	let contentEl: HTMLDivElement | undefined;
	let dynamicStyleEl: HTMLStyleElement | undefined;

	let viewportWidth = $state(0);
	let currentLoaded: LoadedEpubPage | undefined;
	let pageLoadController: AbortController | undefined;
	let tracker: ProgressTracker | undefined;
	let reminder = $state<ReturnType<typeof BackupReminder>>();

	const offlineClock = createOfflineReadingClock({
		now: () => Date.now(),
		isOnline: () => online.online
	});

	let pendingScrollId: string | null = null;
	let pendingFragment: string | null = null;
	let pendingAtEnd = false;
	let prefsLoaded = false;

	const themeVars = $derived(epubStyleText(prefs));
	const totalPages = $derived(Math.max(1, book?.pages ?? 1));

	function currentViewportRect(): DOMRect | null {
		return viewportEl?.getBoundingClientRect() ?? null;
	}

	function captureCurrentScrollId(): string | null {
		if (!contentEl || !viewportEl) return null;
		const rect = currentViewportRect();
		if (!rect) return null;
		const axis = prefs.layout === 'paged' ? 'horizontal' : 'vertical';
		return describePosition(domTree, contentEl, (el) => el.getBoundingClientRect(), rect, axis)
			.scrollId;
	}

	function updateTrackerPosition() {
		const scrollId = captureCurrentScrollId();
		tracker?.update(currentPage, scrollId);
		const deltaMs = offlineClock.touch();
		const atLastPage = !online.online && totalPages > 0 && currentPage >= totalPages - 1;
		if (deltaMs > 0 || atLastPage) {
			const repos = getRepos();
			const key = chapterKey;
			void updateCounters(repos, Date.now(), (counters) => {
				const withTime = accrueOfflineReading(counters, deltaMs);
				return atLastPage ? countOfflineChapter(withTime, key) : withTime;
			})
				.then(() => {
					if (atLastPage) void reminder?.check('chapter-end');
				})
				.catch(() => undefined);
		}
	}

	function applyStyles() {
		if (!dynamicStyleEl || !columnsEl) return;
		const colW = Math.max(240, viewportWidth || hostEl?.clientWidth || 600);
		dynamicStyleEl.textContent = `:host { ${themeVars}; --epub-col-width: ${colW}px; --epub-col-gap: 0px; }`;
		if (prefs.layout === 'paged') {
			columnsEl.style.transform = `translateX(-${columnIndex * colW}px)`;
		} else {
			columnsEl.style.transform = 'none';
		}
	}

	function measureColumns() {
		if (!columnsEl || !viewportEl) return;
		if (prefs.layout !== 'paged') {
			columnCount = 1;
			columnIndex = 0;
			applyStyles();
			return;
		}
		const colW = Math.max(240, viewportWidth || hostEl?.clientWidth || 600);
		const totalW = columnsEl.scrollWidth;
		const nextCount = Math.max(1, Math.round(totalW / colW));
		columnCount = nextCount;
		if (columnIndex >= nextCount) columnIndex = nextCount - 1;
		applyStyles();
	}

	function jumpToElement(el: Element, offset = 0) {
		if (!viewportEl || !columnsEl) return;
		const vpRect = viewportEl.getBoundingClientRect();
		if (prefs.layout === 'paged') {
			const colW = Math.max(240, viewportWidth || hostEl?.clientWidth || 600);
			const elRect = el.getBoundingClientRect();
			const contentLeft = elRect.left - vpRect.left + columnIndex * colW;
			const targetCol = Math.max(0, Math.min(columnCount - 1, Math.floor(contentLeft / colW)));
			columnIndex = targetCol;
			applyStyles();
		} else {
			const delta = scrollDeltaTo(el.getBoundingClientRect(), vpRect, offset, 'vertical');
			viewportEl.scrollTop = Math.max(0, viewportEl.scrollTop + delta);
		}
	}

	function applyPendingTarget() {
		if (!contentEl || !viewportEl) return;
		measureColumns();
		if (pendingFragment) {
			const el = findById(domTree, contentEl, pendingFragment);
			pendingFragment = null;
			pendingScrollId = null;
			pendingAtEnd = false;
			if (el) jumpToElement(el, 0);
			return;
		}
		if (pendingScrollId) {
			const saved = locateSaved(domTree, contentEl, { scrollId: pendingScrollId });
			pendingScrollId = null;
			pendingAtEnd = false;
			if (saved) {
				jumpToElement(saved.node, saved.offset);
				return;
			}
		}
		if (pendingAtEnd) {
			pendingAtEnd = false;
			if (prefs.layout === 'paged') {
				columnIndex = Math.max(0, columnCount - 1);
				applyStyles();
			} else {
				viewportEl.scrollTop = viewportEl.scrollHeight;
			}
			return;
		}
		if (prefs.layout === 'paged') {
			columnIndex = 0;
			applyStyles();
		} else {
			viewportEl.scrollTop = 0;
		}
	}

	function setupShadowDom(el: HTMLDivElement) {
		if (shadowRoot) return;
		shadowRoot = el.attachShadow({ mode: 'open' });

		const baseStyle = document.createElement('style');
		baseStyle.textContent = themeCss;
		dynamicStyleEl = document.createElement('style');

		viewportEl = document.createElement('div');
		viewportEl.className = `epub-viewport ${prefs.layout === 'paged' ? 'mode-paged' : 'mode-scroll'}`;

		columnsEl = document.createElement('div');
		columnsEl.className = 'epub-columns';

		contentEl = document.createElement('div');
		contentEl.className = 'reading-section book-content';

		columnsEl.appendChild(contentEl);
		viewportEl.appendChild(columnsEl);
		shadowRoot.append(baseStyle, dynamicStyleEl, viewportEl);

		viewportEl.addEventListener('scroll', () => {
			if (prefs.layout === 'scroll') updateTrackerPosition();
		});

		contentEl.addEventListener('click', (event) => {
			const anchor = (event.target as Element | null)?.closest('a');
			if (!anchor) return;
			event.preventDefault();
			event.stopPropagation();
			const action = classifyEpubLink({
				href: anchor.getAttribute('href'),
				kavitaPage: anchor.getAttribute('kavita-page'),
				kavitaPart: anchor.getAttribute('kavita-part')
			});
			if (action.kind === 'anchor') {
				if (!contentEl) return;
				const target = findById(domTree, contentEl, action.fragment);
				if (target) {
					jumpToElement(target);
					updateTrackerPosition();
				}
			} else if (action.kind === 'book-page') {
				void goToPage(action.page, { fragment: action.fragment });
			} else if (action.kind === 'external') {
				externalUrl = action.url;
				externalDialogOpen = true;
			}
		});

		// Tap / Wischgesten ohne Textauswahl zu behindern.
		let downX = 0;
		let downY = 0;
		let downTime = 0;
		viewportEl.addEventListener('pointerdown', (e) => {
			downX = e.clientX;
			downY = e.clientY;
			downTime = Date.now();
		});
		viewportEl.addEventListener('pointerup', (e) => {
			if ((e.target as Element | null)?.closest('a')) return;
			const sel =
				(shadowRoot as ShadowRoot & { getSelection?: () => Selection | null })?.getSelection?.() ??
				window.getSelection();
			if (sel && sel.toString().trim().length > 0) return;

			const dx = e.clientX - downX;
			const dy = e.clientY - downY;
			const dt = Date.now() - downTime;

			if (
				prefs.layout === 'paged' &&
				Math.abs(dx) > 48 &&
				Math.abs(dx) > Math.abs(dy) * 1.5 &&
				dt < 600
			) {
				if (dx < 0) stepForward();
				else stepBackward();
				return;
			}

			if (Math.hypot(dx, dy) < 10 && dt < 400) {
				const rect = viewportEl?.getBoundingClientRect();
				if (!rect) return;
				const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
				if (prefs.layout === 'paged' && !menuVisible) {
					if (relX < 0.22) {
						stepBackward();
						return;
					}
					if (relX > 0.78) {
						stepForward();
						return;
					}
				}
				menuVisible = !menuVisible;
			}
		});
	}

	async function loadPage(
		pageIndex: number,
		opts: { fragment?: string | null; atEnd?: boolean; scrollId?: string | null } = {}
	) {
		const source = activeSource();
		if (!source || !book || !contentEl) return;

		pageLoadController?.abort();
		const controller = new AbortController();
		pageLoadController = controller;
		pageLoading = true;
		missingAssetsNotice = false;

		if (opts.fragment !== undefined) pendingFragment = opts.fragment;
		if (opts.scrollId !== undefined) pendingScrollId = opts.scrollId;
		if (opts.atEnd !== undefined) pendingAtEnd = opts.atEnd;

		try {
			const repos = getRepos();
			const storage = getStorageClient();
			const loaded = await loadEpubPage(
				{
					source,
					local: createEpubLocalStore(storage, repos),
					sanitize: createBrowserEpubSanitizer(window),
					urls: URL
				},
				book.key,
				pageIndex,
				{ signal: controller.signal }
			);
			if (controller.signal.aborted) {
				loaded.release();
				return;
			}

			currentLoaded?.release();
			currentLoaded = loaded;
			currentPage = pageIndex;
			missingAssetsNotice = loaded.missing.length > 0;
			contentEl.innerHTML = loaded.html;
			updateTrackerPosition();

			requestAnimationFrame(() => {
				if (controller.signal.aborted) return;
				applyPendingTarget();
				updateTrackerPosition();
			});
		} catch (err) {
			if (controller.signal.aborted) return;
			status = 'error';
			failure = isOfflineError(err) || !online.online ? 'offline' : 'failed';
		} finally {
			if (!controller.signal.aborted) pageLoading = false;
		}
	}

	async function goToPage(
		pageIndex: number,
		opts: { fragment?: string | null; atEnd?: boolean; scrollId?: string | null } = {}
	) {
		if (!book) return;
		const clamped = Math.max(0, Math.min(book.pages - 1, pageIndex));
		await loadPage(clamped, opts);
	}

	function stepForward() {
		if (!book) return;
		if (prefs.layout === 'paged' && columnIndex < columnCount - 1) {
			columnIndex += 1;
			applyStyles();
			updateTrackerPosition();
			return;
		}
		if (currentPage < book.pages - 1) {
			void goToPage(currentPage + 1);
			return;
		}
		const change = nextNeighbor ? resolveChapterChange(nextNeighbor) : null;
		if (change?.kind === 'open') void openChapter(change.chapterKey);
	}

	function stepBackward() {
		if (!book) return;
		if (prefs.layout === 'paged' && columnIndex > 0) {
			columnIndex -= 1;
			applyStyles();
			updateTrackerPosition();
			return;
		}
		if (currentPage > 0) {
			void goToPage(currentPage - 1, { atEnd: prefs.layout === 'paged' });
			return;
		}
		const change = prevNeighbor ? resolveChapterChange(prevNeighbor) : null;
		if (change?.kind === 'open') void openChapter(change.chapterKey, { atEnd: true });
	}

	async function openChapter(targetKey: ContentKey, options: { atEnd?: boolean } = {}) {
		await flushProgress();
		const ctx = context ?? contextFromSearch(search, book?.seriesKey ?? '');
		const qs = readerParams(ctx, options);
		await goto(
			qs
				? resolve(`/book/[chapterId]?${qs}`, { chapterId: targetKey })
				: resolve('/book/[chapterId]', { chapterId: targetKey })
		);
	}

	function leave() {
		void reminder?.check('leave-reader');
		if (context?.kind === 'list') {
			void goto(resolve('/(app)/lists/[id]', { id: context.readingListKey }));
			return;
		}
		const seriesKey = book?.seriesKey ?? (context?.kind === 'series' ? context.seriesKey : '');
		if (seriesKey) {
			void goto(resolve('/(app)/series/[id]', { id: seriesKey }));
		} else {
			void goto(resolve('/(app)'));
		}
	}

	async function flushProgress() {
		await tracker?.flush();
	}

	function updatePrefs(changes: Partial<EpubPrefs>) {
		pendingScrollId = captureCurrentScrollId();
		prefs = { ...prefs, ...changes };
		if (viewportEl) {
			viewportEl.className = `epub-viewport ${prefs.layout === 'paged' ? 'mode-paged' : 'mode-scroll'}`;
		}
		void saveEpubPrefs(getRepos(), prefs);
		requestAnimationFrame(() => {
			applyPendingTarget();
			updateTrackerPosition();
		});
	}

	function onKeyDown(event: KeyboardEvent) {
		if (settingsOpen || tocOpen || externalDialogOpen) return;
		const target = event.target as HTMLElement | null;
		if (isTypingTarget(target)) return;
		if (event.key.toLowerCase() === 'm' && !event.ctrlKey && !event.metaKey && !event.altKey) {
			event.preventDefault();
			menuVisible = !menuVisible;
			return;
		}
		const action = keyAction(event, prefs.layout === 'scroll' ? 'vertical' : 'ltr');
		if (!action) return;
		if ((action === 'next' || action === 'prev') && isActivatable(target)) return;
		event.preventDefault();
		switch (action) {
			case 'next':
				stepForward();
				break;
			case 'prev':
				stepBackward();
				break;
			case 'first':
				void goToPage(0);
				break;
			case 'last':
				void goToPage(totalPages - 1);
				break;
			case 'escape':
				if (menuVisible) menuVisible = false;
				else leave();
				break;
		}
	}

	// Viewport-Größe beobachten und Spalten bei Größenänderung neu messen (mit Lesestellen-Erhalt).
	$effect(() => {
		if (!hostEl) return;
		setupShadowDom(hostEl);
		const observer = new ResizeObserver((entries) => {
			const entry = entries[0];
			if (!entry) return;
			const nextW = Math.round(entry.contentRect.width);
			if (nextW > 0 && nextW !== viewportWidth) {
				if (viewportWidth > 0 && !pendingScrollId) {
					pendingScrollId = captureCurrentScrollId();
				}
				viewportWidth = nextW;
				requestAnimationFrame(() => {
					if (pendingScrollId && contentEl && contentEl.childElementCount > 0) {
						applyPendingTarget();
					} else {
						measureColumns();
					}
				});
			}
		});
		observer.observe(hostEl);
		return () => observer.disconnect();
	});

	// Buch, Einstellungen, Inhaltsverzeichnis, Lesekontext und Startseite laden.
	$effect(() => {
		const key = chapterKey;
		const query = search;
		const controller = new AbortController();

		untrack(() => {
			void (async () => {
				status = 'loading';
				const source = activeSource();
				if (!source) {
					status = 'error';
					failure = 'nosource';
					return;
				}
				const repos = getRepos();

				if (!prefsLoaded) {
					prefs = await loadEpubPrefs(repos);
					prefsLoaded = true;
					if (viewportEl) {
						viewportEl.className = `epub-viewport ${prefs.layout === 'paged' ? 'mode-paged' : 'mode-scroll'}`;
					}
				}

				let loadedBook: BookInfo | undefined;
				let loadedToc: BookTocItem[] = [];
				try {
					const [info, chapters] = await Promise.all([
						source.bookInfo(key, { signal: controller.signal }),
						source.bookChapters(key, { signal: controller.signal }).catch(() => [])
					]);
					loadedBook = info;
					loadedToc = chapters;
				} catch (err) {
					if (controller.signal.aborted) return;
					const localUnit = await describeLocalUnit(repos, key);
					if (!localUnit || localUnit.format !== 'epub') {
						status = 'error';
						failure = isOfflineError(err) || !online.online ? 'offline' : 'failed';
						return;
					}
					loadedBook = {
						key: localUnit.key,
						seriesKey: localUnit.seriesKey,
						volumeKey: localUnit.volumeKey,
						libraryKey: localUnit.libraryKey,
						title: localUnit.title,
						pages: localUnit.pages
					};
				}

				if (controller.signal.aborted || !loadedBook) return;
				book = loadedBook;
				toc = loadedToc;

				const seriesRow = await repos.series.get(loadedBook.seriesKey).catch(() => undefined);
				seriesName = seriesRow?.name ?? loadedBook.title;

				const ctx = contextFromSearch(query, loadedBook.seriesKey);
				context = ctx;

				const progressDeps: ProgressDeps = {
					source,
					repos,
					isOnline: () => online.online,
					now: () => Date.now()
				};
				const target = {
					chapterKey: loadedBook.key,
					seriesKey: loadedBook.seriesKey,
					volumeKey: loadedBook.volumeKey,
					libraryKey: loadedBook.libraryKey,
					pages: loadedBook.pages
				};

				const resume = await resumeChapter(progressDeps, target, { signal: controller.signal });
				if (controller.signal.aborted) return;

				const atEnd = query.get('at') === 'end';
				const startPage = atEnd ? Math.max(0, loadedBook.pages - 1) : resume.page;

				tracker?.dispose();
				tracker = createProgressTracker(progressDeps, target);
				tracker.setBaseline(startPage, atEnd ? null : resume.bookScrollId);
				if (resume.needsSync) void tracker.flush();
				offlineClock.reset();

				status = 'ready';
				await touchDownload(repos, loadedBook.key, Date.now());
				await loadPage(startPage, {
					scrollId: atEnd ? null : resume.bookScrollId,
					atEnd
				});

				// Nachbarn im Hintergrund ermitteln
				const ctxService = createReadingContextService({
					source,
					repos,
					isOnline: () => online.online
				});
				const ref = {
					chapterKey: loadedBook.key,
					seriesKey: loadedBook.seriesKey,
					volumeKey: loadedBook.volumeKey
				};
				void Promise.all([
					ctxService.neighbor(ctx, ref, 'prev', { signal: controller.signal }),
					ctxService.neighbor(ctx, ref, 'next', { signal: controller.signal })
				])
					.then(([prev, next]) => {
						if (controller.signal.aborted) return;
						prevNeighbor = prev;
						nextNeighbor = next;
					})
					.catch(() => undefined);
			})();
		});

		return () => {
			controller.abort();
			pageLoadController?.abort();
			updateTrackerPosition();
			void tracker?.flush();
			void tracker?.dispose();
			currentLoaded?.release();
			currentLoaded = undefined;
		};
	});

	// Synchronisierung beim Verlassen/Schließen des Tabs.
	$effect(() => {
		const onHide = () => {
			if (document.visibilityState === 'hidden') void flushProgress();
		};
		document.addEventListener('visibilitychange', onHide);
		return () => {
			document.removeEventListener('visibilitychange', onHide);
		};
	});
</script>

<svelte:window onkeydown={onKeyDown} onpagehide={() => void flushProgress()} />

<div class="relative h-dvh w-full overflow-hidden bg-background text-foreground">
	<div class="h-full w-full" bind:this={hostEl}></div>

	{#if status === 'loading'}
		<div
			class="pointer-events-none fixed inset-0 z-20 flex items-center justify-center bg-background/80 text-sm text-muted-foreground"
		>
			{m.epub_loading()}
		</div>
	{:else if status === 'error'}
		<div
			class="fixed inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-background p-6 text-center"
		>
			<p class="max-w-md text-base text-muted-foreground">
				{failure === 'offline' ? m.epub_error_offline() : m.epub_error_load()}
			</p>
			<a href={resolve('/(app)')} class={buttonClass('primary')}>{m.nav_home()}</a>
		</div>
	{/if}

	{#if pageLoading && status === 'ready'}
		<div
			class="pointer-events-none fixed top-16 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/75 px-3 py-1 text-xs text-white"
		>
			{m.epub_loading()}
		</div>
	{/if}

	{#if missingAssetsNotice}
		<div
			class="fixed bottom-20 left-1/2 z-20 -translate-x-1/2 rounded-lg bg-amber-900/90 px-3 py-1.5 text-xs text-white shadow"
		>
			{m.epub_missing_assets()}
		</div>
	{/if}

	{#if menuVisible && status === 'ready'}
		<header
			class="fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-2 bg-black/85 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-white"
		>
			<div class="flex min-w-0 items-center gap-2">
				{#if book}
					<a
						href={resolve('/(app)/series/[id]', { id: book.seriesKey })}
						class="{buttonClass('ghost')} text-white"
						onclick={() => void flushProgress()}
					>
						← {m.reader_back_series()}
					</a>
				{/if}
				<div class="min-w-0">
					<div class="truncate text-sm font-semibold">{seriesName}</div>
					{#if book}
						<div class="truncate text-xs text-white/75">{book.title}</div>
					{/if}
				</div>
			</div>
			<div class="flex shrink-0 items-center gap-1">
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					onclick={() => (tocOpen = true)}
				>
					{m.epub_toc_button()}
				</button>
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					onclick={() => (settingsOpen = true)}
				>
					{m.reader_settings()}
				</button>
			</div>
		</header>

		<footer
			class="fixed inset-x-0 bottom-0 z-30 flex flex-col gap-2 bg-black/85 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-white"
		>
			<div class="flex items-center gap-3">
				<span class="shrink-0 text-sm tabular-nums">
					{m.reader_page_of({ page: currentPage + 1, total: totalPages })}
					{#if prefs.layout === 'paged' && columnCount > 1}
						· {m.epub_column_indicator({ current: columnIndex + 1, total: columnCount })}
					{/if}
				</span>
				<input
					type="range"
					class="h-touch min-w-0 flex-1 accent-white"
					min="1"
					max={totalPages}
					step="1"
					value={currentPage + 1}
					disabled={totalPages <= 1}
					aria-label={m.reader_page_slider()}
					onchange={(event) => void goToPage(Number(event.currentTarget.value) - 1)}
				/>
			</div>
			<div class="flex items-center justify-between gap-2">
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					disabled={!prevNeighbor || prevNeighbor.status === 'none'}
					onclick={() => stepBackward()}
				>
					{m.reader_prev_chapter()}
				</button>
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					disabled={!nextNeighbor || nextNeighbor.status === 'none'}
					onclick={() => stepForward()}
				>
					{m.reader_next_chapter()}
				</button>
			</div>
		</footer>
	{/if}

	<BackupReminder bind:this={reminder} />
	<EpubSettings bind:open={settingsOpen} {prefs} onchange={updatePrefs} />
	<Toc
		bind:open={tocOpen}
		items={toc}
		{currentPage}
		onselect={(page, fragment) => void goToPage(page, { fragment })}
	/>
	<ConfirmDialog
		bind:open={externalDialogOpen}
		title={m.epub_external_link_title()}
		description={m.epub_external_link_body({ url: externalUrl })}
		confirmLabel={m.epub_external_link_open()}
		cancelLabel={m.epub_external_link_cancel()}
		onconfirm={() => {
			if (externalUrl) window.open(externalUrl, '_blank', 'noopener,noreferrer');
			externalDialogOpen = false;
		}}
	/>
</div>
