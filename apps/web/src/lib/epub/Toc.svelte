<script lang="ts">
	// Inhaltsverzeichnis-Blatt für EPUBs (T-505, FR-502).
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import type { BookTocItem } from '#lib/sources/types.ts';
	import { buttonClass } from '#lib/ui/button.ts';

	interface FlatTocItem {
		item: BookTocItem;
		depth: number;
	}

	interface Props {
		open?: boolean;
		items: BookTocItem[];
		currentPage: number;
		onselect: (page: number, fragment: string | null) => void;
	}

	let { open = $bindable(false), items, currentPage, onselect }: Props = $props();

	function flatten(list: BookTocItem[], depth = 0): FlatTocItem[] {
		const out: FlatTocItem[] = [];
		for (const item of list) {
			out.push({ item, depth });
			if (item.children.length > 0) {
				out.push(...flatten(item.children, depth + 1));
			}
		}
		return out;
	}

	const flatItems = $derived(flatten(items));

	function pick(item: BookTocItem) {
		open = false;
		onselect(item.page, item.part);
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[80dvh] w-full max-w-2xl flex-col gap-3 rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<div class="flex items-center justify-between gap-2">
				<Dialog.Title class="text-lg font-semibold">{m.epub_toc_title()}</Dialog.Title>
				<Dialog.Close class={buttonClass('secondary')}>{m.close()}</Dialog.Close>
			</div>

			{#if flatItems.length === 0}
				<p class="py-4 text-sm text-muted-foreground">{m.epub_toc_empty()}</p>
			{:else}
				<nav aria-label={m.epub_toc_title()} class="overflow-y-auto">
					<ul class="flex flex-col gap-1">
						{#each flatItems as entry, i (`${entry.item.page}:${entry.item.part ?? ''}:${i}`)}
							{@const active = entry.item.page === currentPage}
							<li style:padding-left={`${Math.min(entry.depth, 4) * 1}rem`}>
								<button
									type="button"
									class="{buttonClass(
										active ? 'primary' : 'ghost'
									)} w-full justify-between text-left"
									onclick={() => pick(entry.item)}
								>
									<span class="truncate">{entry.item.title}</span>
									<span class="shrink-0 text-xs tabular-nums opacity-75">
										{entry.item.page + 1}
									</span>
								</button>
							</li>
						{/each}
					</ul>
				</nav>
			{/if}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
