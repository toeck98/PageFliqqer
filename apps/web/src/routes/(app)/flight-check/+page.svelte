<script lang="ts">
	// Flug-Check (T-310, FR-307): prüft vor der Reise alle fünf Punkte für zuverlässiges Offline-Lesen:
	//  1. App-Shell im Cache (Service Worker aktiv)
	//  2. Dauerhafter Speicher (navigator.storage.persisted)
	//  3. Downloads vollständig & unversehrt (Integritätsprüfung + keine offenen Einträge in der Schlange)
	//  4. Outbox leer (alle Lesestände abgeglichen)
	//  5. Auth Key gültig und nicht abgelaufen
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { keyExpiry } from '#lib/auth/expiry.ts';
	import { session } from '#lib/auth/session.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getStorageClient } from '#lib/storage/client.ts';
	import { checkIntegrity } from '#lib/storage/integrity.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { summarizeOutbox } from '#lib/sync/outbox.ts';
	import Button from '#lib/ui/Button.svelte';

	type CheckLevel = 'pass' | 'warn' | 'fail';

	interface CheckItem {
		id: string;
		title: string;
		level: CheckLevel;
		detail: string;
	}

	let running = $state(false);
	let checks = $state<CheckItem[]>([]);

	function levelBadge(level: CheckLevel): { label: string; cls: string } {
		switch (level) {
			case 'pass':
				return { label: m.flight_pass(), cls: 'bg-accent text-accent-foreground' };
			case 'warn':
				return { label: m.flight_warn(), cls: 'bg-warning text-warning-foreground' };
			case 'fail':
				return { label: m.flight_fail(), cls: 'bg-destructive text-destructive-foreground' };
		}
	}

	async function runChecks(): Promise<void> {
		running = true;
		try {
			const repos = getRepos();

			// 1. Service Worker
			const swActive =
				typeof navigator !== 'undefined' &&
				'serviceWorker' in navigator &&
				navigator.serviceWorker.controller !== null;

			// 2. Persistent Storage
			let isPersisted = false;
			if (typeof navigator !== 'undefined' && typeof navigator.storage?.persisted === 'function') {
				try {
					isPersisted = await navigator.storage.persisted();
				} catch {
					isPersisted = false;
				}
			}

			// 3. Downloads & Integrität
			const [integrity, allDownloads, outboxSummary] = await Promise.all([
				checkIntegrity(
					{ repos, storage: getStorageClient() },
					{ mark: false, removeOrphans: false }
				),
				repos.downloads.list(),
				summarizeOutbox(repos)
			]);
			const queuedOrRunning = allDownloads.filter(
				(d) => d.state === 'queued' || d.state === 'running' || d.state === 'paused'
			).length;
			const errored = allDownloads.filter((d) => d.state === 'error').length;
			const incompleteCount = integrity.incomplete.length + errored;
			const downloadsOk = incompleteCount === 0 && queuedOrRunning === 0;

			// 4. Outbox
			const outboxOk = outboxSummary.total === 0;

			// 5. Auth Key
			const expiry = keyExpiry(session.auth?.keyExpiresAt ?? null, Date.now());
			const hasAuth = Boolean(session.auth && !session.rejected);
			const keyLevel: CheckLevel =
				!hasAuth || expiry.state === 'expired' ? 'fail' : expiry.state === 'soon' ? 'warn' : 'pass';
			const keyDetail =
				!hasAuth || expiry.state === 'expired'
					? m.flight_key_fail()
					: expiry.state === 'soon'
						? m.flight_key_warn({ days: expiry.daysLeft ?? 0 })
						: m.flight_key_ok();

			checks = [
				{
					id: 'sw',
					title: m.flight_sw_title(),
					level: swActive ? 'pass' : 'fail',
					detail: swActive ? m.flight_sw_ok() : m.flight_sw_fail()
				},
				{
					id: 'persist',
					title: m.flight_persist_title(),
					level: isPersisted ? 'pass' : 'warn',
					detail: isPersisted ? m.flight_persist_ok() : m.flight_persist_warn()
				},
				{
					id: 'downloads',
					title: m.flight_downloads_title(),
					level: downloadsOk ? 'pass' : 'fail',
					detail: downloadsOk
						? m.flight_downloads_ok({ count: integrity.checked })
						: m.flight_downloads_fail({ incomplete: incompleteCount, queued: queuedOrRunning })
				},
				{
					id: 'outbox',
					title: m.flight_outbox_title(),
					level: outboxOk ? 'pass' : 'warn',
					detail: outboxOk
						? m.flight_outbox_ok()
						: m.flight_outbox_warn({ count: outboxSummary.total })
				},
				{
					id: 'key',
					title: m.flight_key_title(),
					level: keyLevel,
					detail: keyDetail
				}
			];
		} finally {
			running = false;
		}
	}

	onMount(() => {
		void runChecks();
	});
</script>

<svelte:head>
	<title>{m.flight_title()} · {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">{m.flight_title()}</h1>
	<Button variant="secondary" disabled={running} onclick={() => void runChecks()}>
		{m.flight_run()}
	</Button>
</div>

<p class="text-muted-foreground">{m.flight_intro()}</p>

<ol class="flex flex-col gap-3">
	{#each checks as item (item.id)}
		{@const badge = levelBadge(item.level)}
		<li class="flex flex-col gap-1 rounded-lg border border-border bg-card p-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="font-semibold">{item.title}</h2>
				<span class="rounded-full px-2.5 py-0.5 text-xs font-medium {badge.cls}">
					{badge.label}
				</span>
			</div>
			<p class="text-sm text-muted-foreground">{item.detail}</p>
		</li>
	{/each}
</ol>

<div class="flex flex-wrap gap-2">
	<a href={resolve('/(app)/settings/storage')} class="text-sm">{m.settings_storage_link()}</a>
	<span class="text-sm text-muted-foreground">·</span>
	<a href={resolve('/(app)/downloads')} class="text-sm">{m.nav_downloads()}</a>
</div>
