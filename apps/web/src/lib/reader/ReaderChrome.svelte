<script lang="ts">
	// Einblendbare Kopf- und Fußleiste des Readers (T-206, T-603, FR-206, FR-604, FR-605, FR-609): Titel, Zurück,
	// Position in der Leseliste, Seitenregler mit Vorschaubild, Lesezeichen, Kapitelnavigation, Versatz-Umschalter,
	// Einstellungen.
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';
	import Scrubber from './Scrubber.svelte';
	import type { ThumbnailLoader } from './thumbnails.ts';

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
		/** Vorschaubilder für den Regler (T-603). */
		thumbnails?: ThumbnailLoader;
		/** Seiten mit Lesezeichen; leer, wenn die Quelle keine Lesezeichen kennt. */
		bookmarks?: readonly number[];
		/** Bietet die Quelle Lesezeichen an? Sonst entfallen die Knöpfe. */
		canBookmark?: boolean;
		/** Hat die aktuelle Seite ein Lesezeichen? */
		bookmarked?: boolean;
		/** Der Übersetzungsdienst ist erreichbar und aktiviert: nur dann erscheinen die Knöpfe (FR-801). */
		canTranslate?: boolean;
		/** Übersetzungsmodus an? */
		translateMode?: boolean;
		ontoggletranslate?: () => void;
		ontranslatemenu?: () => void;
		onseek: (page: number) => void;
		onprevchapter: () => void;
		onnextchapter: () => void;
		ontoggleoffset: () => void;
		onsettings: () => void;
		ontogglebookmark?: () => void;
		onbookmarks?: () => void;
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
		thumbnails,
		bookmarks = [],
		canBookmark = false,
		bookmarked = false,
		canTranslate = false,
		translateMode = false,
		ontoggletranslate,
		ontranslatemenu,
		onseek,
		onprevchapter,
		onnextchapter,
		ontoggleoffset,
		onsettings,
		ontogglebookmark,
		onbookmarks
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
			{#if canBookmark}
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					aria-pressed={bookmarked}
					data-testid="bookmark-toggle"
					onclick={ontogglebookmark}
				>
					{bookmarked ? m.bookmark_remove() : m.bookmark_add()}
				</button>
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					data-testid="bookmark-list"
					onclick={onbookmarks}
				>
					{m.bookmark_list({ count: bookmarks.length })}
				</button>
			{/if}
			{#if canTranslate}
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					aria-pressed={translateMode}
					data-testid="translate-toggle"
					onclick={ontoggletranslate}
				>
					{m.translate_button()}
				</button>
				<button
					type="button"
					class="{buttonClass('ghost')} text-white"
					data-testid="translate-menu"
					onclick={ontranslatemenu}
				>
					{m.translate_menu_button()}
				</button>
			{/if}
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
			<Scrubber {page} {pageCount} {rtl} {thumbnails} {bookmarks} bind:dragging {onseek} />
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
