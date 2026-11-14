<script lang="ts">
	// Blätter-Viewer (T-204, D-12): zeigt die aktuelle Ansicht (eine Seite oder ein Seitenpaar) als <img>,
	// wartet vor dem Einblenden auf img.decode(), bewegt Zoom und Verschiebung per CSS-Transform und
	// bekommt Gesten von der Gestenschicht (T-203). Die Seite ist die einzige Quelle der Wahrheit: der
	// Viewer meldet Wechsel nur und zeigt, was ihm `page` vorgibt. Bilder liefert der Seitenlader (T-202).
	import { untrack } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { locateOnPage, type PageRect } from '#lib/translate/blocks.ts';
	import Overlay from '#lib/translate/Overlay.svelte';
	import RegionSelect from '#lib/translate/RegionSelect.svelte';
	import type { TranslateSession } from '#lib/translate/session.svelte.ts';
	import {
		attachGestures,
		createGestureRecognizer,
		type GestureEvent,
		type TapZones
	} from './gestures.ts';
	import type { PageLoader } from './page-loader.ts';
	import type { FitMode } from './prefs.ts';
	import type { ReadingDirection, SpreadPlan } from './spreads.ts';
	import { isSplittable, splitStep, visibleSide, type Half } from './split.ts';
	import {
		clampTransform,
		edgesOf,
		fitSize,
		initialTransform,
		naturalOf,
		overflows,
		panBy,
		zoomAt,
		type Size,
		type Transform
	} from './view-math.ts';

	interface Props {
		plan: SpreadPlan;
		loader: PageLoader;
		/** Maße je Seite (Index = Seitennummer); unbekannte Einträge sind undefined. */
		dimensions: readonly (Size | undefined)[];
		/** Aktuelle Seite, nullbasiert. */
		page: number;
		direction: Exclude<ReadingDirection, 'webtoon'>;
		fit: FitMode;
		tapZones: TapZones;
		/** Breite Seiten in zwei Hälften nacheinander zeigen (Hochformat, FR-609). */
		splitWide?: boolean;
		/** Seiten, die Kavita als breit meldet (für die Teilung). */
		widePages?: ReadonlySet<number>;
		/** Eine andere Seite wurde angezeigt. */
		onpagechange: (page: number) => void;
		/** Über das Ende beziehungsweise den Anfang hinaus geblättert: Kapitelwechsel. */
		onedge: (direction: 'next' | 'prev') => void;
		ontogglemenu: () => void;
		/** Übersetzung des Kapitels (T-704); fehlt sie, gibt es kein Overlay und keine Übersetzungsgesten. */
		translate?: TranslateSession;
		/** Ein Bild wurde gemessen (für Quellen ohne Seitenmaße, T-906). */
		onmeasure?: (page: number, size: Size) => void;
	}

	let {
		plan,
		loader,
		dimensions,
		page,
		direction,
		fit,
		tapZones,
		splitWide = false,
		widePages = new Set<number>(),
		onpagechange,
		onedge,
		ontogglemenu,
		translate,
		onmeasure
	}: Props = $props();

	const MAX_SCALE = 5;

	let surface = $state<HTMLDivElement>();
	let width = $state(0);
	let height = $state(0);
	/** Zählt Änderungen im Seitenlader, damit die Anzeige neu rechnet. */
	let tick = $state(0);
	/** Maße, die aus geladenen Bildern gemessen wurden (genauer als die gemeldeten). */
	let measured = $state<Record<number, Size>>({});
	/** Seite → URL, deren Bild fertig dekodiert ist. */
	let revealed = $state<Record<number, string>>({});
	let transform = $state<Transform>({ scale: 1, x: 0, y: 0 });
	/** Bei geteilten Breitseiten: welche Hälfte gerade steht (0 = die zuerst gelesene). */
	let half = $state<Half>(0);
	/** Hälfte, mit der die nächste Seite beginnt (beim Zurückblättern in eine geteilte Seite die zweite). */
	let nextHalf: Half = 0;

	const spreadIndex = $derived(Math.max(0, plan.spreadOf(page)));
	const spread = $derived(plan.spreads[spreadIndex]);
	const rtl = $derived(direction === 'rtl');
	const viewport = $derived<Size>({ width, height });

	/** Wird diese Seite geteilt gezeigt? Nur als einzelne Seite einer Ansicht. */
	function isSplit(p: number): boolean {
		return (
			splitWide &&
			spread?.pages.length === 1 &&
			isSplittable(widePages.has(p), measured[p] ?? dimensions[p])
		);
	}

	/** Darstellungsgröße jeder Seite der Ansicht (Reihenfolge wie angezeigt, links nach rechts). */
	const sizes = $derived.by(() => {
		const pages = spread?.pages ?? [];
		const area = { width: width / Math.max(1, pages.length), height };
		return pages.map((p) => {
			const natural = naturalOf(measured[p] ?? dimensions[p]);
			return fitSize(
				isSplit(p) ? { width: natural.width / 2, height: natural.height } : natural,
				area,
				fit
			);
		});
	});
	const content = $derived<Size>({
		width: sizes.reduce((sum, s) => sum + s.width, 0),
		height: sizes.reduce((max, s) => Math.max(max, s.height), 0)
	});
	const hasOverflow = $derived(overflows(content, viewport));

	function stateOf(p: number) {
		void tick;
		return loader.state(p);
	}

	// ---- Gesten ----------------------------------------------------------------------------------

	const recognizer = createGestureRecognizer({
		emit: handleGesture,
		edges: () => edgesOf(transform, content, viewport),
		hitsField: (x, y) => {
			const hit = locate(x, y);
			return hit !== undefined && translate?.hitsField(hit.page, hit.point) === true;
		}
	});

	/** Bildschirmrechtecke der gezeigten Seiten (enthalten Zoom und Verschiebung). */
	function pageRects(): PageRect[] {
		if (!surface) return [];
		return [...surface.querySelectorAll<HTMLElement>('[data-page]')].map((element) => {
			const p = Number(element.dataset.page);
			const box = element.getBoundingClientRect();
			const base = { page: p, left: box.left, top: box.top, width: box.width, height: box.height };
			return isSplit(p)
				? { ...base, xStart: visibleSide(half, direction) === 'right' ? 0.5 : 0, xSpan: 0.5 }
				: base;
		});
	}

	/** Seite und Punkt auf der Seite für eine Position im Anzeigebereich. */
	function locate(x: number, y: number) {
		if (!surface) return undefined;
		const box = surface.getBoundingClientRect();
		return locateOnPage(pageRects(), box.left + x, box.top + y);
	}

	function handleGesture(event: GestureEvent): void {
		switch (event.type) {
			case 'next':
				step('next');
				break;
			case 'prev':
				step('prev');
				break;
			case 'toggleMenu':
				ontogglemenu();
				break;
			case 'zoom':
				transform = zoomAt(transform, event.scale, event.x, event.y, content, viewport, MAX_SCALE);
				recognizer.setScale(transform.scale);
				break;
			case 'pan':
				transform = panBy(transform, event.dx, event.dy, content, viewport);
				break;
			case 'translate': {
				const hit = locate(event.x, event.y);
				if (hit) void translate?.activate(hit.page, hit.point, event.source);
				break;
			}
		}
	}

	function step(which: 'next' | 'prev'): void {
		if (splitWide) {
			const first = spread?.pages[0];
			const move = splitStep({ page: first ?? page, half }, which, plan.pageCount, (p) =>
				isSplittable(widePages.has(p), measured[p] ?? dimensions[p])
			);
			if (move.kind === 'half') {
				half = move.half;
				return;
			}
			if (move.kind === 'edge') {
				onedge(which);
				return;
			}
			nextHalf = move.half;
			onpagechange(move.page);
			return;
		}
		const target = spreadIndex + (which === 'next' ? 1 : -1);
		if (target < 0 || target >= plan.spreads.length) {
			onedge(which);
			return;
		}
		onpagechange(plan.firstPageOf(target));
	}

	/** Für die Tastatursteuerung des Readers. */
	export function turn(which: 'next' | 'prev'): void {
		step(which);
	}

	$effect(() => {
		if (!surface) return;
		return attachGestures(surface, recognizer, direction);
	});

	$effect(() => {
		recognizer.configure({
			direction,
			tapZones,
			viewport: { width, height },
			overflow: hasOverflow,
			longPress: translate?.enabled ?? false,
			translateMode: (translate?.enabled ?? false) && translate?.mode === true
		});
	});

	$effect(() => () => recognizer.dispose());

	// ---- Zoom zurücksetzen und Lage halten -------------------------------------------------------

	// Eine andere Seite beginnt mit der vorgesehenen Hälfte (sonst mit der ersten); schaltet die Teilung
	// ab, gibt es keine Hälften mehr.
	$effect(() => {
		void page;
		void splitWide;
		untrack(() => {
			half = splitWide ? nextHalf : 0;
			nextHalf = 0;
		});
	});

	// Ein anderer Seitenwechsel, Anpassungsmodus oder eine andere Richtung beginnt wieder bei Zoom 1.
	$effect(() => {
		void spread?.index;
		void half;
		void fit;
		void rtl;
		untrack(() => {
			transform = initialTransform(content, viewport, rtl);
			recognizer.setScale(1);
		});
	});

	// Ändern sich Größe oder Maße (Drehen, Bild geladen), bleibt der Zoom, die Lage wird nachgezogen.
	$effect(() => {
		const c = content;
		const v = viewport;
		untrack(() => {
			transform =
				transform.scale === 1 ? initialTransform(c, v, rtl) : clampTransform(transform, c, v);
		});
	});

	// ---- Seitenlader -----------------------------------------------------------------------------

	$effect(() => loader.subscribe(() => tick++));

	$effect(() => {
		if (!spread) return;
		// Im Doppelseitenmodus bleiben alle Seiten der Nachbaransichten im Fenster.
		const neighbours = [plan.spreads[spreadIndex - 1], plan.spreads[spreadIndex + 1]];
		const double = spread.pages.length > 1 || neighbours.some((s) => (s?.pages.length ?? 0) > 1);
		loader.setFocus(spread.pages, double ? neighbours.flatMap((s) => s?.pages ?? []) : []);
	});

	// Nachbaransichten vorab dekodieren, damit das Blättern verzögerungsfrei wirkt (FR-201).
	// Es werden nur Verweise auf die zwei Nachbarn gehalten; alles andere gibt der Browser frei.
	const warm: HTMLImageElement[] = [];
	$effect(() => {
		void tick;
		const next: HTMLImageElement[] = [];
		for (const s of [plan.spreads[spreadIndex + 1], plan.spreads[spreadIndex - 1]]) {
			for (const p of s?.pages ?? []) {
				const url = loader.state(p).url;
				if (!url) continue;
				const image = new Image();
				image.src = url;
				image.decode().catch(() => undefined);
				next.push(image);
			}
		}
		warm.splice(0, warm.length, ...next);
	});
	$effect(() => () => {
		warm.length = 0;
	});

	// ---- Bilder ----------------------------------------------------------------------------------

	async function reveal(p: number, url: string, image: HTMLImageElement): Promise<void> {
		if (image.naturalWidth > 0 && image.naturalHeight > 0) {
			measured[p] = { width: image.naturalWidth, height: image.naturalHeight };
			onmeasure?.(p, measured[p]);
		}
		try {
			// Bleibt decode() hängen, wird das Bild nach kurzer Zeit trotzdem eingeblendet.
			await Promise.race([image.decode(), new Promise((resolve) => setTimeout(resolve, 3000))]);
		} catch {
			// decode() fehlt oder scheitert: das Bild zeigt sich trotzdem, nur ohne Vorab-Dekodierung.
		}
		revealed[p] = url;
	}
</script>

<div
	bind:this={surface}
	bind:clientWidth={width}
	bind:clientHeight={height}
	class="relative h-full w-full touch-none overflow-hidden select-none"
	role="region"
	aria-label={m.reader_pages_label()}
	aria-roledescription={m.reader_pages_roledescription()}
>
	<div
		class="absolute top-0 left-0 flex origin-top-left items-center will-change-transform"
		style:width="{content.width}px"
		style:height="{content.height}px"
		style:transform="translate3d({transform.x}px, {transform.y}px, 0) scale({transform.scale})"
	>
		{#each spread?.pages ?? [] as p, index (p)}
			{@const state = stateOf(p)}
			{@const size = sizes[index] ?? { width: 0, height: 0 }}
			{@const split = isSplit(p)}
			<div
				class="relative shrink-0 overflow-hidden"
				data-page={p}
				style:width="{size.width}px"
				style:height="{size.height}px"
			>
				{#if state.status === 'ready' && state.url}
					{#key state.url}
						{@const url = state.url}
						<img
							src={url}
							alt={m.reader_page_alt({ page: p + 1 })}
							decoding="async"
							draggable="false"
							class="pointer-events-none block h-full max-w-none [-webkit-touch-callout:none] {split
								? 'w-[200%]'
								: 'w-full'}"
							style:margin-left={split && visibleSide(half, direction) === 'right'
								? '-100%'
								: undefined}
							style:opacity={revealed[p] === url ? 1 : 0}
							onload={(event) => reveal(p, url, event.currentTarget as HTMLImageElement)}
						/>
					{/key}
					{#if translate}
						<!-- Übersetzungsfelder liegen im selben Transform-Container; bei geteilter Breitseite
						     bedeckt die Ebene das ganze Bild, sodass die Anteile der Seite stimmen. -->
						<div
							class="pointer-events-none absolute inset-y-0 {split ? 'w-[200%]' : 'w-full'}"
							style:left={split && visibleSide(half, direction) === 'right' ? '-100%' : '0'}
						>
							<Overlay
								blocks={translate.overlayBlocks(p)}
								width={split ? size.width * 2 : size.width}
								height={size.height}
								showsOriginal={(id) => translate.showsOriginal(id)}
								pending={translate.pendingMarks(p)}
							/>
						</div>
						{#if translate.regionActive}
							<RegionSelect
								rect={translate.region?.page === p ? translate.region.rect : undefined}
								scale={transform.scale}
								xStart={split ? (visibleSide(half, direction) === 'right' ? 0.5 : 0) : 0}
								xSpan={split ? 0.5 : 1}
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
					<div class="absolute inset-0 flex items-center justify-center opacity-60" role="status">
						{m.reader_page_loading()}
					</div>
				{/if}
			</div>
		{/each}
	</div>
</div>
