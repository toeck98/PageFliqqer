<script lang="ts">
	import { WindowVirtualizer } from 'virtua/svelte';
	import type { SeriesRecord } from '#lib/storage/schema.ts';
	import SeriesCard from './SeriesCard.svelte';

	interface Props {
		series: readonly SeriesRecord[];
		/** Schlüssel der Serien mit vollständigem Download. */
		downloaded?: ReadonlySet<string>;
	}

	let { series, downloaded = new Set() }: Props = $props();

	/** Mindestbreite einer Karte in px; daraus ergibt sich die Spaltenzahl. */
	const MIN_CARD = 150;
	let width = $state(0);
	const columns = $derived(Math.max(2, Math.floor(width / MIN_CARD)));

	// Virtuelle Liste: nur sichtbare Zeilen sind im DOM (2.000 Serien scrollen flüssig, FR-103).
	const rows = $derived.by(() => {
		const result: SeriesRecord[][] = [];
		for (let i = 0; i < series.length; i += columns) result.push(series.slice(i, i + columns));
		return result;
	});
</script>

<div bind:clientWidth={width}>
	{#if width > 0}
		<WindowVirtualizer data={rows} getKey={(row) => row[0]?.id ?? ''} itemSize={260}>
			{#snippet children(row)}
				<div
					class="grid gap-2 pb-2"
					style="grid-template-columns: repeat({columns}, minmax(0, 1fr))"
				>
					{#each row as item (item.id)}
						<SeriesCard series={item} downloaded={downloaded.has(item.id)} />
					{/each}
				</div>
			{/snippet}
		</WindowVirtualizer>
	{/if}
</div>
