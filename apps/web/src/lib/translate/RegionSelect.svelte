<script lang="ts">
	// Bereich markieren (T-704, FR-808): Ein Rechteck aufziehen, an den Ecken anpassen, absenden oder abbrechen.
	// Die Fläche liegt über einer Seite im selben Transform-Container; Zeigerpositionen werden über das
	// Bildschirmrechteck der Fläche (enthält Zoom und Verschiebung) in Anteile der Seite umgerechnet.
	// Die Fläche nimmt Zeigerereignisse selbst an und gibt sie nicht an die Gestenschicht weiter.
	import { m } from '#lib/paraglide/messages.js';
	import { clamp, moveCorner, rectFromPoints, type Corner } from './blocks.ts';
	import type { Bbox, PagePoint } from './types.ts';

	interface Props {
		rect?: Bbox;
		/** Aktuelle Zoomstufe des Containers; hält die Griffe auf dem Bildschirm gleich groß. */
		scale?: number;
		/** Bei geteilter Breitseite: Anteil der Seitenbreite, bei dem der sichtbare Teil beginnt, und seine Breite. */
		xStart?: number;
		xSpan?: number;
		onchange: (rect: Bbox | undefined) => void;
	}

	let { rect, scale = 1, xStart = 0, xSpan = 1, onchange }: Props = $props();

	const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
	/** Mindestgröße eines Griffs auf dem Bildschirm (Touch-Ziel, NFR-10). */
	const HANDLE_PX = 44;

	let surface = $state<HTMLDivElement>();
	let anchor: PagePoint | undefined;
	let dragging: { pointer: number; corner: Corner | undefined } | undefined;

	function pointOf(event: PointerEvent): PagePoint | undefined {
		if (!surface) return undefined;
		const box = surface.getBoundingClientRect();
		if (box.width <= 0 || box.height <= 0) return undefined;
		const nx = clamp((event.clientX - box.left) / box.width, 0, 1);
		const ny = clamp((event.clientY - box.top) / box.height, 0, 1);
		return { x: clamp(xStart + nx * xSpan, 0, 1), y: ny };
	}

	function startNew(event: PointerEvent): void {
		event.stopPropagation();
		const point = pointOf(event);
		if (!point) return;
		anchor = point;
		dragging = { pointer: event.pointerId, corner: undefined };
		surface?.setPointerCapture(event.pointerId);
		onchange(undefined);
	}

	function startCorner(event: PointerEvent, corner: Corner): void {
		event.stopPropagation();
		dragging = { pointer: event.pointerId, corner };
		surface?.setPointerCapture(event.pointerId);
	}

	function move(event: PointerEvent): void {
		event.stopPropagation();
		if (!dragging || dragging.pointer !== event.pointerId) return;
		const point = pointOf(event);
		if (!point) return;
		if (dragging.corner && rect) onchange(moveCorner(rect, dragging.corner, point));
		else if (anchor) onchange(rectFromPoints(anchor, point));
	}

	function end(event: PointerEvent): void {
		event.stopPropagation();
		if (dragging?.pointer === event.pointerId) dragging = undefined;
	}

	/** Anteil der Seite → Prozent der sichtbaren Fläche (bei geteilter Breitseite verschoben). */
	const left = (x: number): string => `${(((x - xStart) / xSpan) * 100).toFixed(3)}%`;
	const wide = (w: number): string => `${((w / xSpan) * 100).toFixed(3)}%`;
	const percent = (value: number): string => `${(value * 100).toFixed(3)}%`;
</script>

<div
	bind:this={surface}
	class="absolute inset-0 z-10 cursor-crosshair touch-none bg-black/10"
	role="application"
	aria-label={m.translate_region_label()}
	data-testid="region-select"
	onpointerdown={startNew}
	onpointermove={move}
	onpointerup={end}
	onpointercancel={end}
>
	{#if rect}
		<div
			class="pointer-events-none absolute border-2 border-dashed border-sky-500 bg-sky-500/20"
			data-testid="region-rect"
			style:left={left(rect.x)}
			style:top={percent(rect.y)}
			style:width={wide(rect.w)}
			style:height={percent(rect.h)}
		></div>
		{#each CORNERS as corner (corner)}
			{@const x = corner === 'nw' || corner === 'sw' ? rect.x : rect.x + rect.w}
			{@const y = corner === 'nw' || corner === 'ne' ? rect.y : rect.y + rect.h}
			<div
				class="absolute -translate-x-1/2 -translate-y-1/2 touch-none"
				role="presentation"
				data-testid="region-handle-{corner}"
				style:left={left(x)}
				style:top={percent(y)}
				style:width="{HANDLE_PX / scale}px"
				style:height="{HANDLE_PX / scale}px"
				onpointerdown={(event) => startCorner(event, corner)}
			>
				<span
					class="absolute top-1/2 left-1/2 size-1/3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-sky-500"
				></span>
			</div>
		{/each}
	{/if}
</div>
