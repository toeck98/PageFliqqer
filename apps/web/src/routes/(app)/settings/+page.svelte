<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { version } from '$app/env';
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import AppearanceSettings from '#lib/ui/AppearanceSettings.svelte';
	import Button from '#lib/ui/Button.svelte';
	import ConfirmDialog from '#lib/ui/ConfirmDialog.svelte';
	import LinkButton from '#lib/ui/LinkButton.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	let signOutOpen = $state(false);
	let deleteAllData = $state(false);
	/** Einträge im Ausgangskorb, die beim Löschen verloren gingen (FR-703); 0 = keine Warnung. */
	let pendingOutbox = $state(0);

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

<section class="flex flex-col gap-3">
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
