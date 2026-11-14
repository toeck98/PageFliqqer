<script lang="ts">
	// Namensliste der Serie bearbeiten (T-709, FR-809): feste Übersetzungen für Figuren, Orte und Begriffe.
	// Ein Begriff aus einer angezeigten Übersetzung kommt mit zwei Tipps in die Liste: Block antippen (füllt
	// Original und Übersetzung vor, beides bleibt änderbar), dann "Hinzufügen".
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from '#lib/ui/button.ts';
	import { MAX_TERM_LENGTH, addEntry, removeEntry } from './glossary.ts';
	import type { Block, GlossaryEntry } from './types.ts';

	interface Props {
		open?: boolean;
		/** Name der Serie und Zielsprache (Anzeigename) für die Überschrift. */
		seriesName: string;
		language: string;
		entries: readonly GlossaryEntry[];
		/** Übersetzte Blöcke der sichtbaren Seite(n) zum Übernehmen. */
		candidates: readonly Block[];
		/** Vorbelegung von außen (z. B. aus der Liste): wird beim Öffnen in die Felder übernommen. */
		draft?: GlossaryEntry;
		onchange: (entries: GlossaryEntry[]) => void;
	}

	let {
		open = $bindable(false),
		seriesName,
		language,
		entries,
		candidates,
		draft,
		onchange
	}: Props = $props();

	let source = $state('');
	let target = $state('');
	let problem = $state<'empty' | 'full' | ''>('');

	// Öffnen mit Vorbelegung: Felder füllen.
	$effect(() => {
		if (open && draft) {
			source = draft.source;
			target = draft.target;
			problem = '';
		}
	});

	function pick(block: Block): void {
		source = block.original;
		target = block.translated;
		problem = '';
	}

	function add(): void {
		const result = addEntry(entries, { source, target });
		if (!result.ok) {
			problem = result.reason;
			return;
		}
		problem = '';
		onchange(result.entries);
		source = '';
		target = '';
	}

	const inputClass =
		'min-h-touch w-full rounded-lg border border-border bg-background px-3 py-2 text-base text-foreground';
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.translate_glossary_title()}</Dialog.Title>
			<Dialog.Description class="text-sm text-muted-foreground">
				{m.translate_glossary_hint({ series: seriesName, language })}
			</Dialog.Description>

			{#if candidates.length > 0}
				<section class="flex flex-col gap-2" aria-label={m.translate_glossary_from_page()}>
					<h3 class="text-sm font-medium text-muted-foreground">
						{m.translate_glossary_from_page()}
					</h3>
					<ul class="flex flex-col gap-1">
						{#each candidates as block (block.id)}
							<li>
								<button
									type="button"
									class="{buttonClass('ghost')} h-auto w-full flex-col items-start gap-0 text-left"
									data-testid="glossary-candidate"
									onclick={() => pick(block)}
								>
									<span class="text-sm text-muted-foreground">{block.original}</span>
									<span>{block.translated}</span>
								</button>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			<form
				class="flex flex-col gap-2"
				onsubmit={(event) => {
					event.preventDefault();
					add();
				}}
			>
				<label class="flex flex-col gap-1 text-sm font-medium">
					{m.translate_glossary_source()}
					<input
						class={inputClass}
						type="text"
						maxlength={MAX_TERM_LENGTH}
						bind:value={source}
						data-testid="glossary-source"
					/>
				</label>
				<label class="flex flex-col gap-1 text-sm font-medium">
					{m.translate_glossary_target()}
					<input
						class={inputClass}
						type="text"
						maxlength={MAX_TERM_LENGTH}
						bind:value={target}
						data-testid="glossary-target"
					/>
				</label>
				{#if problem}
					<p role="alert" class="text-sm text-destructive">
						{problem === 'full' ? m.translate_glossary_full() : m.translate_glossary_incomplete()}
					</p>
				{/if}
				<button type="submit" class={buttonClass('primary')} data-testid="glossary-add">
					{m.translate_glossary_add()}
				</button>
			</form>

			{#if entries.length === 0}
				<p class="text-muted-foreground" data-testid="glossary-empty">
					{m.translate_glossary_empty()}
				</p>
			{:else}
				<ul class="flex flex-col divide-y divide-border" data-testid="glossary-entries">
					{#each entries as entry (entry.source)}
						<li class="flex items-center gap-2 py-1">
							<span class="min-w-0 flex-1 break-words">
								{entry.source} → <strong>{entry.target}</strong>
							</span>
							<button
								type="button"
								class={buttonClass('secondary')}
								aria-label={m.translate_glossary_remove_entry({ term: entry.source })}
								onclick={() => onchange(removeEntry(entries, entry.source))}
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
