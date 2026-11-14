<script lang="ts">
	// Download-Regel einer Serie oder Leseliste (T-602, FR-602, FR-603): "Die nächsten N ungelesenen Kapitel
	// bereithalten" und "Gelesenes automatisch löschen". Gespeichert in der Tabelle downloadRules; ausgewertet
	// nach jedem Abgleich und beim Start (maintenance.ts). Ein Blatt, das auf der Seriendetailseite und bei
	// Leselisten eingebunden wird.
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import type { DownloadRuleRecord } from '#lib/storage/schema.ts';
	import { buttonClass } from '#lib/ui/button.ts';
	import { MAX_KEEP_NEXT, DEFAULT_KEEP_NEXT, clampKeepNext } from './rules.ts';
	import { downloadService } from './service.svelte.ts';

	interface Props {
		/** Genau eines von beiden. */
		seriesId?: ContentKey;
		readingListId?: ContentKey;
		variant?: 'secondary' | 'ghost';
	}

	let { seriesId, readingListId, variant = 'secondary' }: Props = $props();

	const repos = getRepos();

	const rules = liveState(
		(scope: { seriesId?: ContentKey; readingListId?: ContentKey }) =>
			scope.seriesId
				? repos.downloadRules.forSeries(scope.seriesId)
				: scope.readingListId
					? repos.downloadRules.forReadingList(scope.readingListId)
					: Promise.resolve([] as DownloadRuleRecord[]),
		[] as DownloadRuleRecord[],
		() => ({ seriesId, readingListId })
	);
	const rule = $derived(rules.value[0]);

	let open = $state(false);
	let enabled = $state(true);
	let keep = $state(DEFAULT_KEEP_NEXT);
	let deleteAfterRead = $state(false);

	// Beim Öffnen die gespeicherten Werte übernehmen.
	$effect(() => {
		if (!open) return;
		enabled = rule?.enabled ?? true;
		keep = rule?.keepNextUnread ?? DEFAULT_KEEP_NEXT;
		deleteAfterRead = rule?.deleteAfterRead ?? false;
	});

	const summary = $derived(
		rule && rule.enabled
			? m.rule_summary({ count: clampKeepNext(rule.keepNextUnread) })
			: m.rule_none()
	);

	async function save(): Promise<void> {
		const values = { keepNextUnread: clampKeepNext(keep), deleteAfterRead, enabled };
		if (rule?.id !== undefined) {
			await repos.downloadRules.update(rule.id, values);
		} else {
			await repos.downloadRules.add({ seriesId, readingListId, ...values });
		}
		open = false;
		// Gleich auswerten, damit die Regel sofort wirkt (nur online, sonst beim nächsten Abgleich).
		void downloadService.runMaintenance('settings');
	}

	async function remove(): Promise<void> {
		if (rule?.id !== undefined) await repos.downloadRules.remove(rule.id);
		open = false;
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Trigger class={buttonClass(variant)} data-testid="rule-open">
		{m.rule_open()}
		<span class="text-sm text-muted-foreground">{summary}</span>
	</Dialog.Trigger>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.rule_title()}</Dialog.Title>
			<Dialog.Description class="text-sm text-muted-foreground">
				{seriesId ? m.rule_hint_series() : m.rule_hint_list()}
			</Dialog.Description>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					data-testid="rule-enabled"
					class="size-6 accent-primary"
					bind:checked={enabled}
				/>
				<span>{m.rule_enabled()}</span>
			</label>

			<label class="flex flex-col gap-1">
				<span>{m.rule_keep()}</span>
				<input
					type="number"
					data-testid="rule-keep"
					inputmode="numeric"
					min="0"
					max={MAX_KEEP_NEXT}
					step="1"
					class="min-h-touch w-28 rounded-lg border border-border bg-background px-3"
					bind:value={keep}
					disabled={!enabled}
				/>
				<span class="text-sm text-muted-foreground">
					{m.rule_keep_hint({ max: MAX_KEEP_NEXT })}
				</span>
			</label>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					data-testid="rule-delete"
					class="size-6 accent-primary"
					bind:checked={deleteAfterRead}
					disabled={!enabled}
				/>
				<span>{m.rule_delete_after_read()}</span>
			</label>
			<p class="text-sm text-muted-foreground">{m.rule_delete_hint()}</p>

			<div class="flex flex-wrap justify-end gap-2">
				{#if rule}
					<button type="button" class={buttonClass('ghost')} onclick={remove}>
						{m.rule_remove()}
					</button>
				{/if}
				<Dialog.Close class={buttonClass('secondary')}>{m.cancel()}</Dialog.Close>
				<button type="button" data-testid="rule-save" class={buttonClass('primary')} onclick={save}>
					{m.rule_save()}
				</button>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
