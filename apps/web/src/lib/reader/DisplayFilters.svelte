<script lang="ts">
	// Anzeigefilter als CSS-Ebene über den Seiten (T-604, FR-606): Abdunkeln und Sepia. Die Ebenen nehmen
	// keine Eingaben an und berühren die Seitenbilder nicht, damit das Blättern unverändert schnell bleibt.
	import { SEPIA_COLOR, overlayFor } from './display-filters.ts';

	interface Props {
		/** 1 = unverändert, darunter dunkler. */
		brightness: number;
		/** 0 = aus. */
		sepia: number;
	}

	let { brightness, sepia }: Props = $props();

	const overlay = $derived(overlayFor(brightness, sepia));
</script>

{#if overlay.sepiaOpacity > 0}
	<div
		data-testid="filter-sepia"
		aria-hidden="true"
		class="pointer-events-none absolute inset-0 z-[5] mix-blend-multiply"
		style:background-color={SEPIA_COLOR}
		style:opacity={overlay.sepiaOpacity}
	></div>
{/if}
{#if overlay.dimOpacity > 0}
	<div
		data-testid="filter-dim"
		aria-hidden="true"
		class="pointer-events-none absolute inset-0 z-[6] bg-black"
		style:opacity={overlay.dimOpacity}
	></div>
{/if}
