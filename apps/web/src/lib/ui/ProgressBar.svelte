<script lang="ts">
	import type { ChapterProgress } from '#lib/library/progress.ts';
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		progress: ChapterProgress;
		/** Auch als Text anzeigen ("12 / 40"). */
		showText?: boolean;
	}

	let { progress, showText = false }: Props = $props();

	const stateText = $derived(
		progress.state === 'read'
			? m.progress_read()
			: progress.state === 'reading'
				? m.progress_label({ read: progress.read, total: progress.total })
				: m.progress_unread()
	);
</script>

<div class="flex items-center gap-2">
	<div
		role="progressbar"
		aria-label={stateText}
		aria-valuemin={0}
		aria-valuemax={progress.total}
		aria-valuenow={progress.read}
		class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
	>
		<div class="h-full bg-primary" style="width: {Math.round(progress.fraction * 100)}%"></div>
	</div>
	{#if showText}
		<span class="shrink-0 text-xs text-muted-foreground">{stateText}</span>
	{/if}
</div>
