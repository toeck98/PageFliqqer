<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import type { DownloadRecord } from '#lib/storage/schema.ts';

	interface Props {
		download: DownloadRecord | undefined;
	}

	let { download }: Props = $props();

	const label = $derived.by(() => {
		if (!download) return '';
		switch (download.state) {
			case 'complete':
				return m.download_complete();
			case 'queued':
				return m.download_queued();
			case 'running':
				return m.download_running({ done: download.unitsDone, total: download.unitsTotal });
			case 'paused':
				return m.download_paused();
			case 'error':
				return m.download_error();
		}
	});

	const tone = $derived(
		download?.state === 'complete'
			? 'bg-accent text-accent-foreground'
			: download?.state === 'error'
				? 'bg-destructive text-destructive-foreground'
				: 'bg-warning text-warning-foreground'
	);
</script>

{#if download}
	<span class="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium {tone}">
		{label}
	</span>
{/if}
