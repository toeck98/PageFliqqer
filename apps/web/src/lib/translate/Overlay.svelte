<script lang="ts">
	// Übersetzungs-Overlay einer Seite (T-704, FR-802): Felder über den Sprechblasen im selben Transform-Container
	// wie die Seite, damit sie Zoom und Verschieben folgen. Die Felder nehmen keine Zeigerereignisse an: Tippen
	// ordnet die Gestenschicht über die Geometrie zu (Umschalten Original/Übersetzung), Wischen blättert weiter.
	import { m } from '#lib/paraglide/messages.js';
	import { fitFontSize } from './blocks.ts';
	import type { PendingMark } from './session.svelte.ts';
	import type { Block } from './types.ts';

	interface Props {
		blocks: readonly Block[];
		/** Darstellungsgröße des Bildes in Pixeln (vor Zoom), für die Schriftgröße. */
		width: number;
		height: number;
		/** Zeigt dieses Feld gerade das Original? */
		showsOriginal: (id: string) => boolean;
		/** Laufende Anfragen auf dieser Seite (Ladezustand an der angetippten Stelle). */
		pending?: readonly PendingMark[];
	}

	let { blocks, width, height, showsOriginal, pending = [] }: Props = $props();

	const percent = (value: number): string => `${(value * 100).toFixed(3)}%`;
</script>

<div class="pointer-events-none absolute inset-0" data-testid="translate-overlay">
	{#each blocks as block (block.id)}
		{@const original = showsOriginal(block.id)}
		{@const text = original ? block.original : block.translated}
		<div
			class="absolute flex items-center justify-center overflow-hidden rounded-sm border text-center leading-tight break-words shadow-sm {original
				? 'border-amber-600 bg-amber-100/95 text-black italic'
				: 'border-black/20 bg-white/95 text-black'}"
			data-testid="translation-field"
			data-block-id={block.id}
			data-showing={original ? 'original' : 'translated'}
			style:left={percent(block.bbox.x)}
			style:top={percent(block.bbox.y)}
			style:width={percent(block.bbox.w)}
			style:height={percent(block.bbox.h)}
			style:font-size="{fitFontSize(
				{ width: block.bbox.w * width, height: block.bbox.h * height },
				text
			)}px"
		>
			<span class="max-h-full">{text}</span>
		</div>
	{/each}

	{#each pending as mark (mark.id)}
		{#if mark.region}
			<div
				class="absolute flex items-center justify-center rounded-sm border-2 border-dashed border-sky-500 bg-sky-500/15"
				style:left={percent(mark.region.x)}
				style:top={percent(mark.region.y)}
				style:width={percent(mark.region.w)}
				style:height={percent(mark.region.h)}
			>
				<span
					role="status"
					class="rounded bg-black/70 px-2 py-1 text-xs text-white"
					data-testid="translate-pending"
				>
					{m.translate_loading()}
				</span>
			</div>
		{:else if mark.point}
			<div
				class="absolute -translate-x-1/2 -translate-y-1/2"
				style:left={percent(mark.point.x)}
				style:top={percent(mark.point.y)}
			>
				<span
					role="status"
					aria-label={m.translate_loading()}
					data-testid="translate-pending"
					class="block size-8 animate-spin rounded-full border-4 border-white/80 border-t-sky-500 bg-black/30 motion-reduce:animate-none"
				></span>
			</div>
		{/if}
	{/each}
</div>
