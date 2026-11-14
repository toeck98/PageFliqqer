<script lang="ts">
	// Seitenregler mit Vorschaubild (T-603, FR-604): Beim Ziehen erscheint über dem Regler ein Vorschaubild
	// der Zielseite, online von der Quelle (A-18), offline aus der gespeicherten Seite. Gesprungen wird erst
	// beim Loslassen. Lesezeichen erscheinen als Markierungen auf der Leiste.
	import { m } from '#lib/paraglide/messages.js';
	import type { Thumbnail, ThumbnailLoader } from './thumbnails.ts';

	interface Props {
		/** Angezeigte Seite, nullbasiert. */
		page: number;
		pageCount: number;
		/** Rechts nach links: der Regler läuft von rechts nach links. */
		rtl: boolean;
		/** Vorschaubilder; ohne Lader gibt es nur die Seitenzahl. */
		thumbnails?: ThumbnailLoader;
		/** Seiten mit Lesezeichen (nullbasiert). */
		bookmarks?: readonly number[];
		/** Seite, auf die gerade gezogen wird (nullbasiert), sonst null; für die Anzeige der Seitenzahl. */
		dragging?: number | null;
		onseek: (page: number) => void;
	}

	let {
		page,
		pageCount,
		rtl,
		thumbnails,
		bookmarks = [],
		dragging = $bindable(null),
		onseek
	}: Props = $props();

	/** Wartezeit nach der letzten Bewegung, bevor ein Vorschaubild angefragt wird. */
	const PREVIEW_DELAY_MS = 60;

	let preview = $state<Thumbnail | null>(null);
	let previewPage = $state<number | null>(null);

	const shown = $derived((dragging ?? page) + 1);
	const span = $derived(Math.max(1, pageCount - 1));
	/** Lage 0 bis 1 entlang der Leiste (bei rechts nach links gespiegelt). */
	const fractionOf = (p: number) => (rtl ? 1 - p / span : p / span);
	/** Das Vorschaubild bleibt innerhalb der Leiste. */
	const previewLeft = $derived(Math.min(0.9, Math.max(0.1, fractionOf(dragging ?? page))) * 100);

	$effect(() => {
		const target = dragging;
		const loader = thumbnails;
		if (target === null || !loader) {
			preview = null;
			previewPage = null;
			return;
		}
		previewPage = target;
		const controller = new AbortController();
		const timer = setTimeout(() => {
			void loader.get(target, controller.signal).then((thumb) => {
				if (!controller.signal.aborted) preview = thumb;
			});
		}, PREVIEW_DELAY_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});
</script>

<div class="relative flex min-w-0 flex-1 items-center">
	{#if dragging !== null}
		<div
			data-testid="scrubber-preview"
			class="pointer-events-none absolute bottom-full mb-2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-lg bg-black/90 p-1 text-sm text-white shadow-lg"
			style:left="{previewLeft}%"
		>
			{#if preview}
				<img
					src={preview.url}
					alt=""
					data-source={preview.source}
					class="max-h-40 max-w-32 rounded bg-white/10 object-contain"
				/>
			{:else if thumbnails}
				<div class="h-24 w-16 rounded bg-white/10" aria-hidden="true"></div>
			{/if}
			<span class="tabular-nums">{previewPage === null ? '' : previewPage + 1}</span>
		</div>
	{/if}

	<input
		type="range"
		data-testid="scrubber"
		class="h-touch min-w-0 flex-1 accent-white"
		dir={rtl ? 'rtl' : 'ltr'}
		min="1"
		max={Math.max(1, pageCount)}
		step="1"
		value={shown}
		disabled={pageCount <= 1}
		aria-label={m.reader_page_slider()}
		aria-valuetext={m.reader_page_of({ page: shown, total: pageCount })}
		oninput={(event) => (dragging = Number(event.currentTarget.value) - 1)}
		onchange={(event) => {
			dragging = null;
			onseek(Number(event.currentTarget.value) - 1);
		}}
	/>

	{#each bookmarks as marked (marked)}
		<span
			data-testid="scrubber-bookmark"
			aria-hidden="true"
			class="pointer-events-none absolute bottom-1 size-2 -translate-x-1/2 rounded-full bg-amber-300"
			style:left="{fractionOf(marked) * 100}%"
		></span>
	{/each}
</div>
