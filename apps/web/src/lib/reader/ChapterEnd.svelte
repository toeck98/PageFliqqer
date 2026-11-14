<script lang="ts">
	// Zwischenseite am Kapitelende (T-604, FR-608): zeigt das nächste Kapitel (in einer Leseliste den
	// nächsten Eintrag), ob es lesbar ist, einen Download-Knopf und "Weiterlesen". Weiterwischen öffnet das
	// nächste Kapitel, Zurückwischen kehrt zur letzten Seite zurück.
	import { m } from '#lib/paraglide/messages.js';
	import DownloadButton from '#lib/downloads/DownloadButton.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import { endSwipe, endView } from './chapter-end.ts';
	import type { Neighbor } from './context.ts';
	import type { ReadingDirection } from './spreads.ts';

	interface Props {
		next: Neighbor | undefined;
		/** Titel des nächsten Kapitels (leer, wenn unbekannt). */
		nextTitle: string;
		/** Serienname des nächsten Kapitels, nützlich in Leselisten, die Serien mischen. */
		nextSeries: string;
		/** Ist das nächste Kapitel vollständig auf dem Gerät? */
		downloaded: boolean;
		online: boolean;
		/** Der Reader wurde aus einer Leseliste geöffnet. */
		isList: boolean;
		direction: ReadingDirection;
		onopen: () => void;
		/** Zurück zur letzten Seite. */
		onclose: () => void;
		/** Zur Serie oder Leseliste. */
		onleave: () => void;
	}

	let {
		next,
		nextTitle,
		nextSeries,
		downloaded,
		online,
		isList,
		direction,
		onopen,
		onclose,
		onleave
	}: Props = $props();

	const view = $derived(endView(next, downloaded, online));
	const nextKey = $derived(next && 'chapterKey' in next ? next.chapterKey : undefined);

	let start: { x: number; y: number } | null = null;

	function onpointerdown(event: PointerEvent): void {
		start = { x: event.clientX, y: event.clientY };
	}

	function onpointerup(event: PointerEvent): void {
		if (!start) return;
		const swipe = endSwipe(event.clientX - start.x, event.clientY - start.y, direction);
		start = null;
		if (swipe === 'next' && view.canOpen) onopen();
		else if (swipe === 'prev') onclose();
	}

	let primary = $state<HTMLElement>();
	$effect(() => {
		primary?.focus();
	});
</script>

<div
	role="dialog"
	tabindex="-1"
	aria-modal="true"
	aria-labelledby="chapter-end-title"
	data-testid="chapter-end"
	class="absolute inset-0 z-30 flex touch-pan-y items-center justify-center bg-black/90 p-6 text-white"
	{onpointerdown}
	{onpointerup}
	onpointercancel={() => (start = null)}
>
	<div class="flex w-full max-w-md flex-col items-center gap-4 text-center">
		<h2 id="chapter-end-title" class="text-xl font-semibold">{m.chapter_end_title()}</h2>

		{#if view.availability === 'none'}
			<p>{isList ? m.chapter_end_last_in_list() : m.chapter_end_last()}</p>
		{:else if view.availability === 'unknown'}
			<p>{m.reader_notice_unknown()}</p>
		{:else}
			<div class="flex flex-col gap-1">
				<p class="text-sm text-white/70">
					{isList ? m.chapter_end_next_in_list() : m.chapter_end_next()}
				</p>
				<p class="text-lg font-medium" data-testid="chapter-end-next">
					{nextTitle || m.series_chapter_unnamed()}
				</p>
				{#if nextSeries}
					<p class="text-sm text-white/70">{nextSeries}</p>
				{/if}
			</div>
			<p
				data-testid="chapter-end-availability"
				class="rounded-full px-3 py-1 text-sm font-medium {view.availability === 'available'
					? 'bg-white text-black'
					: 'bg-warning text-warning-foreground'}"
			>
				{#if view.availability === 'available'}
					{downloaded ? m.chapter_end_downloaded() : m.chapter_end_online()}
				{:else}
					{m.chapter_end_unavailable()}
				{/if}
			</p>
		{/if}

		<div class="flex flex-wrap items-center justify-center gap-2">
			{#if view.canOpen}
				<button
					bind:this={primary}
					type="button"
					class="{buttonClass('primary')} !bg-white !text-black"
					onclick={onopen}
				>
					{m.chapter_end_continue()}
				</button>
			{/if}
			{#if view.canDownload && nextKey}
				<DownloadButton
					kind="chapter"
					targetKey={nextKey}
					variant="secondary"
					class="!text-black"
				/>
			{/if}
		</div>

		<div class="flex flex-wrap justify-center gap-2">
			<button type="button" class="{buttonClass('ghost')} text-white" onclick={onclose}>
				{m.chapter_end_back()}
			</button>
			<button type="button" class="{buttonClass('ghost')} text-white" onclick={onleave}>
				{isList ? m.reader_back_list() : m.reader_back_series()}
			</button>
		</div>
		<p class="text-sm text-white/60">{m.chapter_end_swipe_hint()}</p>
	</div>
</div>
