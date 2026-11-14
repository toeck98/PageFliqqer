<script lang="ts">
	// Sync-Anzeige in der Kopfzeile (T-307, T-314, FR-310, FR-315): zeigt den aktuellen Abgleichzustand
	// (aktuell, ausstehend, synchronisiert, offline, Fehler) und öffnet beim Tippen ein Blatt mit „Jetzt
	// abgleichen“, Sicherung (Export/Import) und den letzten Einträgen des Sync-Protokolls.
	import { Dialog } from 'bits-ui';
	import { online } from '#lib/app/online.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import Button from '#lib/ui/Button.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import Notice from '#lib/ui/Notice.svelte';
	import { exportBackupToUser } from './backup-io.ts';
	import { mergeBackup, parseBackup } from './backup.ts';
	import { syncService } from './service.svelte.ts';

	let open = $state(false);
	let feedback = $state('');
	let feedbackError = $state(false);
	let fileInput = $state<HTMLInputElement>();

	const logs = liveState(() => getRepos().log.recentByArea('sync', 20), []);

	const badgeText = $derived.by(() => {
		const s = syncService.status;
		switch (s.state) {
			case 'running':
				return m.sync_state_running();
			case 'error':
				return m.sync_state_error({ count: s.failing || s.pending });
			case 'offline':
				return s.pending > 0 ? m.sync_state_offline({ count: s.pending }) : m.offline_badge();
			case 'pending':
				return m.sync_state_pending({ count: s.pending });
			case 'idle':
				return m.sync_state_idle();
		}
	});

	const badgeTone = $derived.by(() => {
		const s = syncService.status;
		if (s.state === 'error') return 'bg-destructive text-destructive-foreground';
		if (s.state === 'offline' || s.state === 'pending') return 'bg-warning text-warning-foreground';
		return 'bg-muted text-foreground';
	});

	async function handleExport(): Promise<void> {
		feedback = '';
		feedbackError = false;
		await exportBackupToUser(getRepos(), Date.now());
		feedback = m.backup_export_done();
	}

	async function handleImportChange(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		feedback = '';
		feedbackError = false;
		const text = await file.text();
		const parsed = parseBackup(text);
		if (!parsed.ok) {
			feedbackError = true;
			feedback = m.backup_import_invalid();
			return;
		}
		const repos = getRepos();
		const summary = await mergeBackup(repos, parsed.file, Date.now());
		await syncService.engine.refresh();
		if (online.online) void syncService.syncNow();
		feedback = m.backup_import_done({ applied: summary.applied, skipped: summary.skipped });
	}
</script>

<button
	type="button"
	aria-label={`${m.sync_indicator_label()}: ${badgeText}`}
	class="inline-flex min-h-touch items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium {badgeTone}"
	onclick={() => {
		feedback = '';
		open = true;
	}}
>
	<span>{badgeText}</span>
</button>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<div class="flex items-center justify-between gap-2">
				<Dialog.Title class="text-lg font-semibold">{m.sync_sheet_title()}</Dialog.Title>
				<Button
					variant="primary"
					disabled={!online.online || syncService.status.state === 'running'}
					onclick={() => void syncService.syncNow()}
				>
					{m.sync_now()}
				</Button>
			</div>

			{#if syncService.clockSkewed}
				<Notice tone="warning">{m.sync_clock_skew()}</Notice>
			{/if}

			<section class="flex flex-col gap-2 border-t border-border pt-3">
				<h3 class="font-semibold">{m.backup_heading()}</h3>
				<div class="flex flex-wrap gap-2">
					<Button variant="secondary" onclick={() => void handleExport()}>
						{m.backup_export()}
					</Button>
					<Button variant="secondary" onclick={() => fileInput?.click()}>
						{m.backup_import()}
					</Button>
					<input
						bind:this={fileInput}
						type="file"
						accept="application/json,.json"
						class="sr-only"
						onchange={(event) => void handleImportChange(event)}
					/>
				</div>
				{#if feedback}
					<Notice tone={feedbackError ? 'error' : 'info'}>{feedback}</Notice>
				{/if}
			</section>

			<section class="flex flex-col gap-2 border-t border-border pt-3">
				<h3 class="font-semibold">{m.sync_log_heading()}</h3>
				{#if logs.value.length === 0}
					<p class="text-sm text-muted-foreground">{m.sync_log_empty()}</p>
				{:else}
					<ul class="max-h-48 divide-y divide-border overflow-y-auto text-sm">
						{#each logs.value as entry (entry.id ?? entry.ts)}
							<li class="flex flex-wrap justify-between gap-2 py-1.5">
								<span>{entry.message}</span>
								<span class="text-xs text-muted-foreground">
									{new Date(entry.ts).toLocaleTimeString()}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
			</section>

			<div class="flex justify-end">
				<Dialog.Close class={buttonClass('secondary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
