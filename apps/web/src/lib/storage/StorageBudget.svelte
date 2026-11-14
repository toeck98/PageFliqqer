<script lang="ts">
	// Speicherbudget (T-611, FR-616): Obergrenze für heruntergeladene Inhalte in GB. Wird sie überschritten,
	// räumt die App selbst auf: zuerst automatisch Geladenes, Gelesenes und Abgeglichenes, das am längsten
	// nicht geöffnet wurde. Angepinntes und Inhalte mit ausstehendem Lesestand bleiben immer.
	import { SETTINGS, readSetting, writeSetting } from '#lib/app/settings.ts';
	import { downloadService } from '#lib/downloads/service.svelte.ts';
	import { formatBytes } from '#lib/downloads/space.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import Button from '#lib/ui/Button.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import { MAX_BUDGET_GB, MIN_BUDGET_GB, budgetBytes } from './budget.ts';

	const repos = getRepos();

	/** Eingabe in GB; leer = unbegrenzt. */
	let input = $state<number | null>(null);
	let saved = $state<number | null>(null);
	let message = $state('');

	const used = liveState(() => repos.downloads.totalBytes(), 0);
	const stored = liveState(
		() => readSetting(repos, SETTINGS.storageBudgetGb),
		null as number | null
	);

	$effect(() => {
		saved = stored.value;
		input = stored.value;
	});

	const limit = $derived(budgetBytes(saved));
	const over = $derived(limit !== null && used.value > limit);
	const fraction = $derived(limit === null || limit === 0 ? 0 : Math.min(1, used.value / limit));

	async function save(): Promise<void> {
		const value = typeof input === 'number' && Number.isFinite(input) && input > 0 ? input : null;
		const clamped = value === null ? null : Math.min(MAX_BUDGET_GB, Math.max(MIN_BUDGET_GB, value));
		await writeSetting(repos, SETTINGS.storageBudgetGb, clamped);
		saved = clamped;
		input = clamped;
		message =
			clamped === null ? m.budget_removed() : m.budget_saved({ size: formatBytes(clamped * 1e9) });
		// Gleich aufräumen und eine angehaltene Warteschlange wieder aufnehmen.
		await downloadService.runMaintenance('settings');
		await downloadService.engine.resumeAll();
	}
</script>

<section class="flex flex-col gap-3" aria-labelledby="budget-heading" data-testid="budget">
	<h2 id="budget-heading" class="text-lg font-semibold">{m.budget_title()}</h2>
	<p class="text-sm text-muted-foreground">{m.budget_intro()}</p>

	<div class="flex flex-wrap items-end gap-2">
		<label class="flex flex-col gap-1">
			<span>{m.budget_limit()}</span>
			<input
				type="number"
				data-testid="budget-input"
				inputmode="decimal"
				min={MIN_BUDGET_GB}
				max={MAX_BUDGET_GB}
				step="0.5"
				placeholder={m.budget_unlimited()}
				class="min-h-touch w-32 rounded-lg border border-border bg-background px-3"
				bind:value={input}
			/>
		</label>
		<span class="pb-3">{m.budget_unit()}</span>
		<Button variant="primary" data-testid="budget-save" onclick={save}>{m.budget_save()}</Button>
	</div>

	<p class="text-sm" data-testid="budget-usage">
		{limit === null
			? m.budget_usage_unlimited({ used: formatBytes(used.value) })
			: m.budget_usage({ used: formatBytes(used.value), limit: formatBytes(limit) })}
	</p>
	{#if limit !== null}
		<div
			role="progressbar"
			aria-label={m.budget_title()}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={Math.round(fraction * 100)}
			class="h-2 max-w-md overflow-hidden rounded-full bg-muted"
		>
			<div
				class="h-full {over ? 'bg-destructive' : 'bg-primary'}"
				style="width: {Math.round(fraction * 100)}%"
			></div>
		</div>
	{/if}
	{#if over}
		<Notice tone="warning" role="alert">{m.budget_over()}</Notice>
	{/if}
	{#if message}
		<p role="status" class="text-sm text-muted-foreground">{message}</p>
	{/if}
</section>
