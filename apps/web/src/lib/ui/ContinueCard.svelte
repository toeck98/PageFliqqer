<script lang="ts">
	import { resolve } from '$app/paths';
	import type { ContinueEntry } from '#lib/library/queries.ts';
	import { m } from '#lib/paraglide/messages.js';
	import CoverImage from './CoverImage.svelte';
	import ProgressBar from './ProgressBar.svelte';

	interface Props {
		entry: ContinueEntry;
	}

	let { entry }: Props = $props();

	const title = $derived(
		entry.chapter.title ||
			(entry.chapter.number
				? m.series_chapter({ number: entry.chapter.number })
				: m.series_chapter_unnamed())
	);
</script>

<!-- Offline-Variante von "Weiterlesen": ein heruntergeladenes, angefangenes Kapitel; führt direkt in den Reader. -->
<a
	href={entry.series.format === 'epub'
		? resolve('/book/[chapterId]', { chapterId: entry.chapter.id })
		: resolve('/reader/[id]', { id: entry.chapter.id })}
	class="flex min-w-0 flex-col gap-1.5 rounded-lg p-1.5 text-foreground no-underline hover:bg-muted"
>
	<CoverImage cover={{ art: 'series', key: entry.series.id }} alt="" />
	<span class="line-clamp-1 text-sm font-medium">{entry.series.name}</span>
	<span class="line-clamp-1 text-xs text-muted-foreground">{title}</span>
	<ProgressBar progress={entry.progress} />
</a>
