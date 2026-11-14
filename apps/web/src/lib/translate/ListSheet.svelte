<script lang="ts">
	// Listenansicht der Übersetzung (T-704, FR-804): Original und Übersetzung in Lesereihenfolge als Blatt von
	// unten. Das Blatt ist nicht modal und bleibt niedrig, damit die Seite sichtbar bleibt. Es ist auch der
	// Rückfall, wenn Positionen fehlen oder unzuverlässig sind. Esc schließt es über den Reader (ReaderView).
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';
	import type { Block } from './types.ts';

	interface Props {
		open?: boolean;
		/** Blöcke der sichtbaren Seiten in Lesereihenfolge, je Seite (nullbasiert). */
		groups: readonly { page: number; blocks: readonly Block[] }[];
		/** Einen Begriff aus diesem Block in die Namensliste übernehmen (T-709); fehlt, entfällt der Knopf. */
		onglossary?: (block: Block) => void;
	}

	let { open = $bindable(false), groups, onglossary }: Props = $props();
	const heading = $props.id();
</script>

{#if open}
	<section
		aria-labelledby={heading}
		data-testid="translate-list"
		class="fixed inset-x-0 bottom-0 z-30 mx-auto flex max-h-[40dvh] w-full max-w-2xl flex-col rounded-t-xl border border-border bg-card text-foreground shadow-xl"
	>
		<header class="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
			<h2 id={heading} class="text-base font-semibold">{m.translate_list_title()}</h2>
			<button type="button" class={buttonClass('ghost')} onclick={() => (open = false)}>
				{m.close()}
			</button>
		</header>
		<div class="overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
			{#if groups.length === 0}
				<p class="py-4 text-muted-foreground" data-testid="translate-list-empty">
					{m.translate_list_empty()}
				</p>
			{:else}
				{#each groups as group (group.page)}
					<h3 class="pt-3 text-sm font-medium text-muted-foreground">
						{m.translate_list_page({ page: group.page + 1 })}
					</h3>
					<ol class="flex flex-col divide-y divide-border">
						{#each group.blocks as block (block.id)}
							<li class="flex items-start gap-2 py-2" data-testid="translate-list-item">
								<div class="min-w-0 flex-1">
									<p class="text-sm break-words text-muted-foreground">{block.original}</p>
									<p class="font-medium break-words">{block.translated}</p>
								</div>
								{#if onglossary}
									<button
										type="button"
										class={buttonClass('secondary')}
										onclick={() => onglossary(block)}
									>
										{m.translate_glossary_take()}
									</button>
								{/if}
							</li>
						{/each}
					</ol>
				{/each}
			{/if}
		</div>
	</section>
{/if}
