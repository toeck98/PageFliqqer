<script lang="ts">
	// Übersetzungsmenü des Readers (T-704, FR-804, FR-807, FR-808, FR-809): ganze Seite, Bereich markieren,
	// Liste, Namensliste, Felder ein/aus, Original/Übersetzung gesamt, Einstellungen und die Seiten, die
	// übersetzt vorliegen (T-705).
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';
	import TranslateSettings from './TranslateSettings.svelte';
	import type { TranslatedPages } from './store.ts';

	interface Props {
		open?: boolean;
		/** Im Doppelseitenmodus zwei Seiten: ändert nur die Beschriftung. */
		doublePages: boolean;
		overlayHidden: boolean;
		allOriginal: boolean;
		busy: boolean;
		/** Übersetzte Seiten des Kapitels; undefined, solange sie geladen werden. */
		translated?: TranslatedPages;
		onpage: () => void;
		onregion: () => void;
		onlist: () => void;
		onglossary: () => void;
		ontoggleoverlay: () => void;
		ontoggleoriginal: () => void;
		onlanguage: () => void;
	}

	let {
		open = $bindable(false),
		doublePages,
		overlayHidden,
		allOriginal,
		busy,
		translated,
		onpage,
		onregion,
		onlist,
		onglossary,
		ontoggleoverlay,
		ontoggleoriginal,
		onlanguage
	}: Props = $props();

	/** Führt eine Aktion aus und schließt das Blatt, damit die Seite frei ist. */
	function run(action: () => void): void {
		open = false;
		action();
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			onInteractOutside={(e) => e.preventDefault()}
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.translate_menu_title()}</Dialog.Title>
			<Dialog.Description class="sr-only">{m.translate_menu_hint()}</Dialog.Description>

			<div class="flex flex-col gap-2">
				<button
					type="button"
					class={buttonClass('primary')}
					disabled={busy}
					data-testid="translate-page"
					onclick={() => run(onpage)}
				>
					{doublePages ? m.translate_page_double() : m.translate_page()}
				</button>
				<button
					type="button"
					class={buttonClass('secondary')}
					data-testid="translate-region"
					onclick={() => run(onregion)}
				>
					{m.translate_region()}
				</button>
				<button
					type="button"
					class={buttonClass('secondary')}
					data-testid="translate-show-list"
					onclick={() => run(onlist)}
				>
					{m.translate_show_list()}
				</button>
				<button
					type="button"
					class={buttonClass('secondary')}
					data-testid="translate-open-glossary"
					onclick={() => run(onglossary)}
				>
					{m.translate_glossary_open()}
				</button>
			</div>

			<div class="flex flex-col gap-2">
				<button
					type="button"
					class={buttonClass('ghost')}
					aria-pressed={!overlayHidden}
					data-testid="translate-toggle-overlay"
					onclick={ontoggleoverlay}
				>
					{overlayHidden ? m.translate_fields_show() : m.translate_fields_hide()}
				</button>
				<button
					type="button"
					class={buttonClass('ghost')}
					aria-pressed={allOriginal}
					data-testid="translate-toggle-original"
					onclick={ontoggleoriginal}
				>
					{allOriginal ? m.translate_show_translation() : m.translate_show_original()}
				</button>
			</div>

			{#if translated}
				<p class="text-sm text-muted-foreground" data-testid="translate-done-pages">
					{translated.pages.length === 0
						? m.translate_done_none()
						: m.translate_done_pages({ pages: translated.pages.map((p) => p + 1).join(', ') })}
				</p>
			{/if}

			<TranslateSettings {onlanguage} />

			<div class="flex justify-end">
				<Dialog.Close class={buttonClass('primary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
