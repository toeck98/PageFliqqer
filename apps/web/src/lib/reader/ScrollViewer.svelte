<script lang="ts">
	// Scroll-Viewer für Webtoons (T-205): durchgehendes vertikales Scrollen. Jede Seite hat einen Platzhalter
	// im richtigen Seitenverhältnis (aus den Maßen, sonst ein Ersatzverhältnis), damit beim Nachladen
	// nichts springt. Per IntersectionObserver wird bestimmt, welche Seiten nahe am Sichtbereich liegen
	// (nur für sie hält der Seitenlader Bilder im Speicher) und welche Seite in der Bildschirmmitte steht
	// (aktuelle Seite für den Fortschritt).
	import { untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { m } from '#lib/paraglide/messages.js';
	import { locateOnPage, type PageRect } from '#lib/translate/blocks.ts';
	import Overlay from '#lib/translate/Overlay.svelte';
	import RegionSelect from '#lib/translate/RegionSelect.svelte';
	import type { TranslateSession } from '#lib/translate/session.svelte.ts';
	import { attachGestures, createGestureRecognizer, type GestureEvent } from './gestures.ts';
	import type { PageLoader } from './page-loader.ts';
	import { FALLBACK_RATIO, type Size } from './view-math.ts';

	interface Props {
		pageCount: number;
		loader: PageLoader;
		dimensions: readonly (Size | undefined)[];
		/** Aktuelle Seite, nullbasiert. */
		page: number;
		onpagechange: (page: number) => void;
		/** Über Anfang oder Ende hinaus: Kapitelwechsel. */
		onedge: (direction: 'next' | 'prev') => void;
		ontogglemenu: () => void;
		/** Übersetzung des Kapitels (T-704); fehlt sie, gibt es kein Overlay. */
		translate?: TranslateSession;
		/** Ein Bild wurde gemessen (für Quellen ohne Seitenmaße, T-906). */
		onmeasure?: (page: number, size: Size) => void;
	}

	let {
		pageCount,
		loader,
		dimensions,
		page,
		onpagechange,
		onedge,
		ontogglemenu,
		translate,
		onmeasure
	}: Props = $props();

	/** Nach einem Sprung per Regler meldet die Mitte noch nicht die Zielseite; so lange ruhen Meldungen. */
	const JUMP_QUIET_MS = 400;

	let container = $state<HTMLDivElement>();
	let tick = $state(0);
	let measured = $state<Record<number, Size>>({});

	// Beginnt bei der übergebenen Seite; danach führt der Viewer die Seite selbst nach (siehe Effekte unten).
	let current = untrack(() => page);
	let quietUntil = 0;
	const near = new SvelteSet<number>();

	const pages = $derived(Array.from({ length: pageCount }, (_, index) => index));

	/** Breite durch Höhe; so reserviert der Platzhalter genau den Platz des Bildes. */
	function ratioOf(p: number): number {
		const size = measured[p] ?? dimensions[p];
		return size && size.width > 0 && size.height > 0 ? size.width / size.height : FALLBACK_RATIO;
	}

	function stateOf(p: number) {
		void tick;
		return loader.state(p);
	}

	/** Seite und Punkt auf der Seite für eine Position im Anzeigebereich. */
	function locate(x: number, y: number) {
		if (!container) return undefined;
		const box = container.getBoundingClientRect();
		const rects: PageRect[] = [...container.querySelectorAll<HTMLElement>('[data-page]')].map(
			(element) => {
				const r = element.getBoundingClientRect();
				return {
					page: Number(element.dataset.page),
					left: r.left,
					top: r.top,
					width: r.width,
					height: r.height
				};
			}
		);
		return locateOnPage(rects, box.left + x, box.top + y);
	}

	const recognizer = createGestureRecognizer(
		{
			emit(event: GestureEvent) {
				if (event.type === 'toggleMenu') ontogglemenu();
				else if (event.type === 'translate') {
					const hit = locate(event.x, event.y);
					if (hit) void translate?.activate(hit.page, hit.point, event.source);
				}
			},
			hitsField: (x, y) => {
				const hit = locate(x, y);
				return hit !== undefined && translate?.hitsField(hit.page, hit.point) === true;
			}
		},
		{ direction: 'webtoon', doubleTapZoom: false }
	);

	$effect(() => {
		recognizer.configure({
			longPress: translate?.enabled ?? false,
			translateMode: (translate?.enabled ?? false) && translate?.mode === true
		});
	});

	/** Breite der Seiten in Pixeln (Container, höchstens die Spaltenbreite max-w-3xl) für die Schriftgröße. */
	let containerWidth = $state(0);
	const pageWidth = $derived(Math.min(containerWidth, 768));

	$effect(() => {
		if (!container) return;
		return attachGestures(container, recognizer, 'webtoon');
	});

	$effect(() => () => recognizer.dispose());

	$effect(() => loader.subscribe(() => tick++));

	function scrollToPage(target: number): void {
		const element = container?.querySelector<HTMLElement>(`[data-page="${target}"]`);
		if (!container || !element) return;
		quietUntil = performance.now() + JUMP_QUIET_MS;
		container.scrollTop = element.offsetTop;
	}

	// Beobachter: nahe Seiten bestimmen das Fenster, die Seite in der Mitte den Fortschritt.
	$effect(() => {
		const root = container;
		if (!root) return;
		const elements = [...root.querySelectorAll<HTMLElement>('[data-page]')];

		const nearObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const p = Number((entry.target as HTMLElement).dataset.page);
					if (entry.isIntersecting) near.add(p);
					else near.delete(p);
				}
				const focus = [...near].sort((a, b) => a - b);
				loader.setFocus(focus.length > 0 ? focus : [current]);
			},
			{ root, rootMargin: '100% 0px', threshold: 0 }
		);

		// Ein Streifen der Höhe 0 in der Mitte des Sichtbereichs: Wer ihn schneidet, ist die aktuelle Seite.
		const centerObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const p = Number((entry.target as HTMLElement).dataset.page);
					if (p === current || performance.now() < quietUntil) continue;
					current = p;
					onpagechange(p);
				}
			},
			{ root, rootMargin: '-50% 0px -50% 0px', threshold: 0 }
		);

		loader.setFocus([current]);
		scrollToPage(current);
		for (const element of elements) {
			nearObserver.observe(element);
			centerObserver.observe(element);
		}
		return () => {
			nearObserver.disconnect();
			centerObserver.disconnect();
			near.clear();
		};
	});

	// Sprung von außen (Seitenregler, Tastatur).
	$effect(() => {
		const target = page;
		if (target === current) return;
		current = target;
		scrollToPage(target);
	});
</script>

<div
	bind:this={container}
	bind:clientWidth={containerWidth}
	class="relative h-full w-full overflow-x-hidden overflow-y-auto overscroll-contain select-none"
	role="region"
	aria-label={m.reader_pages_label()}
	aria-roledescription={m.reader_scroll_roledescription()}
>
	<div class="flex justify-center py-2">
		<button
			type="button"
			class="min-h-touch min-w-touch rounded-lg border border-current px-4 py-2"
			onpointerdown={(event) => event.stopPropagation()}
			onclick={() => onedge('prev')}
		>
			{m.reader_prev_chapter()}
		</button>
	</div>

	{#each pages as p (p)}
		{@const state = stateOf(p)}
		<div
			data-page={p}
			class="relative mx-auto w-full max-w-3xl overflow-hidden bg-neutral-900"
			style:aspect-ratio={ratioOf(p)}
		>
			{#if state.status === 'ready' && state.url}
				<img
					src={state.url}
					alt={m.reader_page_alt({ page: p + 1 })}
					decoding="async"
					draggable="false"
					class="pointer-events-none block h-full w-full [-webkit-touch-callout:none]"
					onload={(event) => {
						const image = event.currentTarget as HTMLImageElement;
						if (image.naturalWidth > 0 && image.naturalHeight > 0) {
							measured[p] = { width: image.naturalWidth, height: image.naturalHeight };
							onmeasure?.(p, measured[p]);
						}
					}}
				/>
				{#if translate}
					<Overlay
						blocks={translate.overlayBlocks(p)}
						width={pageWidth}
						height={pageWidth / ratioOf(p)}
						showsOriginal={(id) => translate.showsOriginal(id)}
						pending={translate.pendingMarks(p)}
					/>
					{#if translate.regionActive}
						<RegionSelect
							rect={translate.region?.page === p ? translate.region.rect : undefined}
							onchange={(rect) => translate.setRegion(p, rect)}
						/>
					{/if}
				{/if}
			{:else if state.status === 'error'}
				<div
					class="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center"
				>
					<p>{m.reader_page_error({ page: p + 1 })}</p>
					<button
						type="button"
						class="min-h-touch min-w-touch rounded-lg border border-current bg-white px-4 py-2 font-medium text-black"
						onpointerdown={(event) => event.stopPropagation()}
						onclick={() => loader.request(p).catch(() => undefined)}
					>
						{m.reader_page_retry()}
					</button>
				</div>
			{:else}
				<div class="absolute inset-0 flex items-center justify-center opacity-50">
					{m.reader_page_number({ page: p + 1 })}
				</div>
			{/if}
		</div>
	{/each}

	<div class="flex justify-center py-6">
		<button
			type="button"
			class="min-h-touch min-w-touch rounded-lg border border-current bg-white px-4 py-2 font-medium text-black"
			onpointerdown={(event) => event.stopPropagation()}
			onclick={() => onedge('next')}
		>
			{m.reader_next_chapter()}
		</button>
	</div>
</div>
