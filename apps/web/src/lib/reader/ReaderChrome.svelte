<script lang="ts">
	// Einblendbare Kopf- und Fußleiste des Readers (T-206, FR-206, FR-609): Titel, Zurück, Position in der
	// Leseliste, Seitenregler mit Seitenzahl, Kapitelnavigation, Versatz-Umschalter, Einstellungen.
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';

	interface Props {
		visible: boolean;
		title: string;
		/** Serienname oder Listenname unter dem Titel. */
		subtitle?: string;
		/** Zurück-Link (der Aufrufer baut ihn mit resolve()). */
		back: Snippet;
		/** "Eintrag n von m", nur bei Leselisten. */
		listPosition?: { index: number; total: number } | null;
		/** Angezeigte Seite, nullbasiert. */
		page: number;
		pageCount: number;
		/** Rechts nach links: der Regler läuft von rechts nach links. */
		rtl: boolean;
		hasPrevChapter: boolean;
		hasNextChapter: boolean;
		/** Versatz-Umschalter nur in der Doppelansicht. */
		showOffset: boolean;
		offset: boolean;
		onseek: (page: number) => void;
		onprevchapter: () => void;
		onnextchapter: () => void;
		ontoggleoffset: () => void;
		onsettings: () => void;
	}

	let {
		visible,
		title,
		subtitle,
		back,
		listPosition = null,
		page,
		pageCount,
		rtl,
		hasPrevChapter,
		hasNextChapter,
		showOffset,
		offset,
		onseek,
		onprevchapter,
		onnextchapter,
		ontoggleoffset,
		onsettings
	}: Props = $props();

	/** Während des Ziehens zeigt nur die Anzeige den Wert; gesprungen wird beim Loslassen. */
	let dragging = $state<number | null>(null);
	const shown = $derived((dragging ?? page) + 1);
	const barClass =
		'pointer-events-auto absolute inset-x-0 z-10 flex flex-col gap-2 bg-black/80 px-3 text-white backdrop-blur';
</script>

{#if visible}
	<header class="{barClass} top-0 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
		<div class="flex items-center gap-3">
			<div class="shrink-0 [&_a]:inline-flex [&_a]:min-h-touch [&_a]:items-center [&_a]:text-white">
				{@render back()}
			</div>
			<div class="min-w-0 flex-1 text-center">
				<h1 class="truncate text-base font-semibold">{title}</h1>
				{#if subtitle}
					<p class="truncate text-sm text-white/70">{subtitle}</p>
				{/if}
				{#if listPosition}
					<p class="text-sm text-white/70">
						{m.reader_list_position({ index: listPosition.index, total: listPosition.total })}
					</p>
				{/if}
			</div>
			<button type="button" class="{buttonClass('ghost')} text-white" onclick={onsettings}>
				{m.reader_settings()}
			</button>
		</div>
	</header>

	<footer class="{barClass} bottom-0 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
		<div class="flex items-center gap-3">
			<span class="w-24 shrink-0 text-sm tabular-nums" aria-live="polite">
				{m.reader_page_of({ page: shown, total: pageCount })}
			</span>
			<input
				type="range"
				class="h-touch min-w-0 flex-1 accent-white"
				dir={rtl ? 'rtl' : 'ltr'}
				min="1"
				max={Math.max(1, pageCount)}
				step="1"
				value={shown}
				disabled={pageCount <= 1}
				aria-label={m.reader_page_slider()}
				oninput={(event) => (dragging = Number(event.currentTarget.value) - 1)}
				onchange={(event) => {
					dragging = null;
					onseek(Number(event.currentTarget.value) - 1);
				}}
			/>
		</div>
		<div class="flex items-center justify-between gap-2">
			<button
				type="button"
				class="{buttonClass('ghost')} text-white"
				disabled={!hasPrevChapter}
				onclick={onprevchapter}
			>
				{m.reader_prev_chapter()}
			</button>
			{#if showOffset}
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					aria-pressed={offset}
					onclick={ontoggleoffset}
				>
					{m.reader_offset()}
				</button>
			{/if}
			<button
				type="button"
				class="{buttonClass('ghost')} text-white"
				disabled={!hasNextChapter}
				onclick={onnextchapter}
			>
				{m.reader_next_chapter()}
			</button>
		</div>
	</footer>
{/if}
