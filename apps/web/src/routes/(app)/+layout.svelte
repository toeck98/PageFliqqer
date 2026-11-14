<script lang="ts">
	import { onMount } from 'svelte';
	import { appBadge } from '#lib/app/badge.svelte.ts';
	import { keyExpiry } from '#lib/auth/expiry.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { downloadService } from '#lib/downloads/service.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import BackupReminder from '#lib/sync/BackupReminder.svelte';
	import { syncService } from '#lib/sync/service.svelte.ts';
	import InstallHint from '#lib/ui/InstallHint.svelte';
	import NavBar from '#lib/ui/NavBar.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	let { children } = $props();

	onMount(() => {
		void downloadService.start();
		syncService.start();
	});

	// Zähler am App-Symbol: Zahl der Lesestände, die auf den Abgleich warten (T-612, FR-617).
	$effect(() => {
		void appBadge.update(syncService.status.pending);
	});

	// Ablauf des Auth Keys (FR-102): 14 Tage vorher ein Hinweis. Ein abgelaufener Key führt online zur
	// Einrichtung (Wächter); offline bleibt das Lesen möglich und der Hinweis erscheint hier.
	const expiry = $derived(keyExpiry(session.auth?.keyExpiresAt ?? null, Date.now()));
</script>

<NavBar />
<BackupReminder checkOnMount="app-start" />

<main id="main" class="mx-auto flex max-w-5xl flex-col gap-4 px-3 py-4">
	{#if expiry.state === 'soon'}
		<Notice tone="warning">{m.key_expiring_warning({ days: expiry.daysLeft ?? 0 })}</Notice>
	{:else if expiry.state === 'expired'}
		<Notice tone="error" role="alert">{m.key_expired()}</Notice>
	{/if}
	<InstallHint />
	{@render children()}
</main>
