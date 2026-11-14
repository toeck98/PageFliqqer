<script lang="ts">
	// Liste der Lesezeichen des Kapitels im Reader-Menü (T-603, FR-605): Sprung zur Seite und Entfernen.
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';
	import { displayPage } from './bookmarks.ts';

	interface Props {
		open?: boolean;
		/** Seiten mit Lesezeichen, nullbasiert, aufsteigend. */
		pages: readonly number[];
		onjump: (page: number) => void;
		onremove: (page: number) => void;
	}

	let { open = $bindable(false), pages, onjump, onremove }: Props = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[70dvh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.bookmark_title()}</Dialog.Title>
			<Dialog.Description class="text-sm text-muted-foreground">
				{m.bookmark_hint()}
			</Dialog.Description>

			{#if pages.length === 0}
				<p class="text-muted-foreground" data-testid="bookmark-empty">{m.bookmark_empty()}</p>
			{:else}
				<ul class="flex flex-col divide-y divide-border" data-testid="bookmark-items">
					{#each pages as page (page)}
						<li class="flex items-center gap-2 py-1">
							<button
								type="button"
								class="{buttonClass('ghost')} flex-1 justify-start"
								onclick={() => {
									onjump(page);
									open = false;
								}}
							>
								{m.bookmark_page({ page: displayPage(page) })}
							</button>
							<button
								type="button"
								class={buttonClass('secondary')}
								aria-label={m.bookmark_remove_page({ page: displayPage(page) })}
								onclick={() => onremove(page)}
							>
								{m.bookmark_remove()}
							</button>
						</li>
					{/each}
				</ul>
			{/if}

			<div class="flex justify-end">
				<Dialog.Close class={buttonClass('primary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
