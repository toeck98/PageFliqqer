<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { chapterProgress } from '#lib/library/progress.ts';
	import type { SeriesRecord } from '#lib/storage/schema.ts';
	import CoverImage from './CoverImage.svelte';
	import FormatBadge from './FormatBadge.svelte';
	import ProgressBar from './ProgressBar.svelte';

	interface Props {
		series: SeriesRecord;
		/** Heruntergeladen (mindestens ein Kapitel vollständig). */
		downloaded?: boolean;
	}

	let { series, downloaded = false }: Props = $props();

	const progress = $derived(chapterProgress(series.pages, series.pagesRead));
</script>

<a
	href={resolve('/(app)/series/[id]', { id: series.id })}
	class="flex min-w-0 flex-col gap-1.5 rounded-lg p-1.5 text-foreground no-underline hover:bg-muted"
>
	<div class="relative">
		<CoverImage cover={{ art: 'series', key: series.id }} alt="" />
		<FormatBadge format={series.format} class="absolute top-1.5 left-1.5 shadow-sm" />
		{#if downloaded}
			<span
				class="absolute top-1.5 right-1.5 rounded-full bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground"
			>
				{m.download_complete()}
			</span>
		{/if}
	</div>
	<span class="line-clamp-2 text-sm font-medium">{series.name}</span>
	{#if progress.total > 0}
		<ProgressBar {progress} />
	{/if}
</a>
