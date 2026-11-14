<script lang="ts">
	// Leiste, solange der Übersetzungsmodus oder die Bereichsmarkierung aktiv ist (T-704, FR-801, FR-808).
	// Im Modus gehört das Tippen der Übersetzung; Menü und Reader-Leisten sind dann nicht erreichbar,
	// deshalb stehen die wichtigsten Knöpfe hier. Oberhalb der Seite, außerhalb der Gestenfläche.
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';

	interface Props {
		/** 'mode': Übersetzungsmodus; 'region': Bereich wird markiert. */
		state: 'mode' | 'region';
		busy: boolean;
		/** Nur für 'region': ist ein brauchbares Rechteck markiert? */
		canConfirm?: boolean;
		overlayHidden?: boolean;
		/** Nur für 'mode' */
		onexit?: () => void;
		onmenu?: () => void;
		ontoggleoverlay?: () => void;
		/** Nur für 'region' */
		onconfirm?: () => void;
		oncancel?: () => void;
	}

	let {
		state,
		busy,
		canConfirm = false,
		overlayHidden = false,
		onexit,
		onmenu,
		ontoggleoverlay,
		onconfirm,
		oncancel
	}: Props = $props();

	const barClass =
		'pointer-events-auto absolute inset-x-0 top-0 z-20 mx-auto flex w-fit max-w-[96vw] flex-wrap items-center justify-center gap-2 rounded-b-xl bg-black/80 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-white backdrop-blur';
</script>

{#if state === 'region'}
	<div
		class={barClass}
		role="toolbar"
		aria-label={m.translate_region_label()}
		data-testid="region-bar"
	>
		<span class="px-1 text-sm">{m.translate_region_hint()}</span>
		<button
			type="button"
			class={buttonClass('primary')}
			disabled={!canConfirm}
			data-testid="region-confirm"
			onclick={onconfirm}
		>
			{m.translate_region_confirm()}
		</button>
		<button
			type="button"
			class="{buttonClass('ghost')} text-white"
			data-testid="region-cancel"
			onclick={oncancel}
		>
			{m.cancel()}
		</button>
	</div>
{:else}
	<div
		class={barClass}
		role="toolbar"
		aria-label={m.translate_mode_label()}
		data-testid="translate-bar"
	>
		<span class="px-1 text-sm" role="status">
			{busy ? m.translate_loading() : m.translate_mode_hint()}
		</span>
		<button
			type="button"
			class="{buttonClass('ghost')} text-white"
			aria-pressed={!overlayHidden}
			data-testid="translate-bar-overlay"
			onclick={ontoggleoverlay}
		>
			{overlayHidden ? m.translate_fields_show() : m.translate_fields_hide()}
		</button>
		<button
			type="button"
			class="{buttonClass('ghost')} text-white"
			data-testid="translate-bar-menu"
			onclick={onmenu}
		>
			{m.translate_menu_button()}
		</button>
		<button
			type="button"
			class={buttonClass('primary')}
			data-testid="translate-bar-exit"
			onclick={onexit}
		>
			{m.translate_mode_exit()}
		</button>
	</div>
{/if}
