<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { version } from '$app/env';
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { DEFAULT_PREFS, globalScope, parsePrefs, savePrefs } from '#lib/reader/prefs.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { translateService } from '#lib/translate/service.svelte.ts';
	import TranslateSettings from '#lib/translate/TranslateSettings.svelte';
	import {
		DEFAULT_REMINDER_SETTINGS,
		loadReminderSettings,
		saveReminderSettings,
		type ReminderSettings
	} from '#lib/sync/backup.ts';
	import AppearanceSettings from '#lib/ui/AppearanceSettings.svelte';
	import BadgeSettings from '#lib/ui/BadgeSettings.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import LinkButton from '#lib/ui/LinkButton.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	let signOutOpen = $state(false);
	let deleteAllData = $state(false);
	/** Einträge im Ausgangskorb, die beim Löschen verloren gingen (FR-703); 0 = keine Warnung. */
	let pendingOutbox = $state(0);

	let readAheadGlobal = $state(DEFAULT_PREFS.readAhead);
	let reminderSettings = $state<ReminderSettings>({
		minutes: { ...DEFAULT_REMINDER_SETTINGS.minutes },
		chapters: { ...DEFAULT_REMINDER_SETTINGS.chapters }
	});

	onMount(() => {
		const repos = getRepos();
		void repos.readerPrefs.get(globalScope()).then((rec) => {
			const parsed = parsePrefs(rec?.prefs);
			readAheadGlobal = parsed.readAhead ?? DEFAULT_PREFS.readAhead;
		});
		void loadReminderSettings(repos).then((loaded) => {
			reminderSettings = loaded;
		});
	});

	async function updateGlobalReadAhead(next: boolean): Promise<void> {
		readAheadGlobal = next;
		await savePrefs(getRepos(), globalScope(), { readAhead: next });
	}

	async function updateReminders(next: ReminderSettings): Promise<void> {
		reminderSettings = next;
		await saveReminderSettings(getRepos(), next);
	}

	// Warnung neu berechnen, sobald der Dialog öffnet oder die Wahl wechselt.
	$effect(() => {
		if (!signOutOpen) return;
		let current = true;
		void session.plan(deleteAllData).then((plan) => {
			if (current) pendingOutbox = plan.warn ? plan.pendingOutbox : 0;
		});
		return () => {
			current = false;
		};
	});

	async function signOut() {
		await session.signOut(deleteAllData);
		deleteAllData = false;
		await goto(resolve('/setup'));
	}
</script>

<svelte:head>
	<title>{m.settings_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.settings_title()}</h1>

<section class="flex flex-col gap-4" aria-labelledby="appearance-heading">
	<h2 id="appearance-heading" class="text-lg font-semibold">{m.settings_appearance()}</h2>
	<AppearanceSettings />
</section>

{#if translateService.capabilities.enabled}
	<section class="flex flex-col gap-4" aria-labelledby="translate-heading">
		<h2 id="translate-heading" class="text-lg font-semibold">{m.translate_settings_heading()}</h2>
		<TranslateSettings />
	</section>
{/if}

<section class="flex flex-col gap-3" aria-labelledby="connection-heading">
	<h2 id="connection-heading" class="text-lg font-semibold">{m.settings_connection()}</h2>
	{#if session.auth}
		<p>{m.settings_connected_as({ username: session.auth.username ?? '–' })}</p>
		<p class="text-muted-foreground">
			{m.settings_server_version({ version: session.auth.kavitaVersion ?? '–' })}
		</p>
		<!-- Der Auth Key selbst wird nirgends angezeigt (FR-101). -->
	{/if}
	<p class="text-muted-foreground">{m.settings_app_version({ version })}</p>
	<div class="flex flex-wrap gap-2">
		<LinkButton href={resolve('/setup')}>{m.setup_title()}</LinkButton>
		<Button variant="destructive" onclick={() => (signOutOpen = true)}>{m.signout_title()}</Button>
	</div>
</section>

<section class="flex flex-col gap-3" aria-labelledby="update-heading">
	<h2 id="update-heading" class="text-lg font-semibold">{m.update_check()}</h2>
	<div class="flex flex-wrap items-center gap-3">
		<Button variant="secondary" onclick={() => appUpdate.check()}>{m.update_check()}</Button>
		{#if appUpdate.upToDate}
			<span role="status" class="text-muted-foreground">{m.update_none()}</span>
		{/if}
	</div>
</section>

<section class="flex flex-col gap-3" aria-labelledby="offline-heading">
	<h2 id="offline-heading" class="text-lg font-semibold">{m.settings_offline_heading()}</h2>
	<div class="flex flex-wrap gap-2">
		<LinkButton href={resolve('/(app)/settings/storage')} variant="secondary">
			{m.settings_storage_link()}
		</LinkButton>
		<LinkButton href={resolve('/(app)/flight-check')} variant="secondary">
			{m.settings_flight_check_link()}
		</LinkButton>
		<LinkButton href={resolve('/(app)/trip')} variant="secondary">
			{m.trip_title()}
		</LinkButton>
		<LinkButton href={resolve('/(app)/settings/sources')} variant="secondary">
			{m.settings_sources_link()}
		</LinkButton>
	</div>

	<label class="flex min-h-touch items-center gap-3">
		<input
			type="checkbox"
			class="size-6 accent-primary"
			checked={readAheadGlobal}
			onchange={(event) => void updateGlobalReadAhead(event.currentTarget.checked)}
		/>
		<span>{m.settings_read_ahead_global()}</span>
	</label>

	<div class="flex flex-wrap items-center gap-3">
		<label class="flex min-h-touch items-center gap-3">
			<input
				type="checkbox"
				class="size-6 accent-primary"
				checked={reminderSettings.minutes.enabled}
				onchange={(event) =>
					void updateReminders({
						...reminderSettings,
						minutes: { ...reminderSettings.minutes, enabled: event.currentTarget.checked }
					})}
			/>
			<span>{m.settings_backup_minutes_enable()}</span>
		</label>
		<label class="flex items-center gap-2 text-sm">
			<span>{m.settings_backup_minutes_label()}:</span>
			<input
				type="number"
				min="1"
				class="w-20 rounded border border-border bg-card px-2 py-1 text-foreground"
				value={reminderSettings.minutes.threshold}
				onchange={(event) => {
					const val = Math.max(1, Math.floor(Number(event.currentTarget.value) || 60));
					void updateReminders({
						...reminderSettings,
						minutes: { ...reminderSettings.minutes, threshold: val }
					});
				}}
			/>
		</label>
	</div>

	<div class="flex flex-wrap items-center gap-3">
		<label class="flex min-h-touch items-center gap-3">
			<input
				type="checkbox"
				class="size-6 accent-primary"
				checked={reminderSettings.chapters.enabled}
				onchange={(event) =>
					void updateReminders({
						...reminderSettings,
						chapters: { ...reminderSettings.chapters, enabled: event.currentTarget.checked }
					})}
			/>
			<span>{m.settings_backup_chapters_enable()}</span>
		</label>
		<label class="flex items-center gap-2 text-sm">
			<span>{m.settings_backup_chapters_label()}:</span>
			<input
				type="number"
				min="1"
				class="w-20 rounded border border-border bg-card px-2 py-1 text-foreground"
				value={reminderSettings.chapters.threshold}
				onchange={(event) => {
					const val = Math.max(1, Math.floor(Number(event.currentTarget.value) || 3));
					void updateReminders({
						...reminderSettings,
						chapters: { ...reminderSettings.chapters, threshold: val }
					});
				}}
			/>
		</label>
	</div>
</section>

<BadgeSettings />

<section class="flex flex-wrap gap-2">
	<LinkButton href={resolve('/(app)/diagnostics')} class="w-fit">{m.nav_diagnostics()}</LinkButton>
</section>

<ConfirmDialog
	bind:open={signOutOpen}
	title={m.signout_title()}
	description={m.signout_text()}
	confirmLabel={m.signout_confirm()}
	destructive
	onconfirm={signOut}
>
	<div class="flex flex-col gap-3">
		<label class="flex min-h-touch items-center gap-3">
			<input type="checkbox" bind:checked={deleteAllData} class="size-6" />
			<span>{deleteAllData ? m.signout_delete_data() : m.signout_keep_data()}</span>
		</label>
		{#if pendingOutbox > 0}
			<Notice tone="warning" role="alert"
				>{m.signout_outbox_warning({ count: pendingOutbox })}</Notice
			>
		{/if}
	</div>
</ConfirmDialog>
