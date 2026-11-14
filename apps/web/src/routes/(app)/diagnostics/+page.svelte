<script lang="ts">
	// Diagnose (T-605, FR-702): Version, Service Worker, Speicher, Kontingent, Kavita-Version, Gerätedaten,
	// die letzten Protokolleinträge und Export als JSON-Datei über die Teilen-Funktion. Der Auth Key
	// steht in keiner Angabe und nie im Export (NFR-04).
	import { onMount } from 'svelte';
	import { version } from '$app/env';
	import { resolve } from '$app/paths';
	import {
		collectDiagnostics,
		downloadFile,
		isStandalone,
		shareJsonFile,
		type ShareResult
	} from '#lib/app/diagnostics.ts';
	import {
		appLogger,
		buildDiagnosticsExport,
		serializeExport,
		type DiagnosticsInfo
	} from '#lib/app/log.ts';
	import { online } from '#lib/app/online.svelte.ts';
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { formatBytes } from '#lib/downloads/space.ts';
	import { getStorageClient } from '#lib/storage/client.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import type { LogLevel } from '#lib/storage/schema.ts';
	import Button from '#lib/ui/Button.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	const repos = getRepos();
	const LOG_SHOWN = 200;
	const LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug'];

	let info = $state<DiagnosticsInfo>();
	let level = $state<LogLevel | 'all'>('all');
	let result = $state<ShareResult | null>(null);
	let busy = $state(false);

	const entries = liveState(() => repos.log.recent(LOG_SHOWN), []);
	const shown = $derived(
		level === 'all' ? entries.value : entries.value.filter((entry) => entry.level === level)
	);

	async function refresh(): Promise<void> {
		info = await collectDiagnostics(
			{ repos, storage: getStorageClient() },
			{
				appVersion: version,
				serviceWorker: {
					controlled: appUpdate.controlled,
					updateWaiting: appUpdate.waiting,
					cache: appUpdate.activeCache
				},
				online: online.online,
				nav: navigator as never,
				viewport: { width: window.innerWidth, height: window.innerHeight },
				standalone: isStandalone(navigator as never, window.matchMedia?.bind(window))
			}
		);
	}

	onMount(() => {
		void refresh();
	});

	async function exportLog(): Promise<void> {
		busy = true;
		result = null;
		try {
			await refresh();
			if (!info) return;
			const secrets = await repos.auth
				.key()
				.then((key) => (key ? [key] : []))
				.catch(() => []);
			const data = buildDiagnosticsExport({
				info,
				entries: await repos.log.recent(2000),
				secrets,
				now: Date.now()
			});
			const stamp = new Date().toISOString().slice(0, 10);
			result = await shareJsonFile(
				{ nav: navigator, download: downloadFile },
				`pagefliqqer-diagnose-${stamp}.json`,
				serializeExport(data, secrets)
			);
			void appLogger(repos).info('app', 'diagnostics-export', { result });
		} finally {
			busy = false;
		}
	}

	async function clearLog(): Promise<void> {
		await repos.log.clear();
	}

	const yesNo = (value: boolean | null) =>
		value === null ? '–' : value ? m.diag_yes() : m.diag_no();
	const bytes = (value: number | null) => (value === null ? '–' : formatBytes(value));
	const time = (ts: number) => new Date(ts).toLocaleString();
</script>

<svelte:head>
	<title>{m.diagnostics_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.diagnostics_title()}</h1>

{#if info}
	<section aria-labelledby="diag-system" class="flex flex-col gap-2">
		<h2 id="diag-system" class="text-lg font-semibold">{m.diag_system()}</h2>
		<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
			<dt class="text-muted-foreground">{m.diag_app_version()}</dt>
			<dd><code>{info.appVersion}</code></dd>
			<dt class="text-muted-foreground">{m.diag_service_worker()}</dt>
			<dd>
				{info.serviceWorker.controlled ? m.diag_active() : m.diag_inactive()}{info.serviceWorker
					.updateWaiting
					? ` (${m.diag_update_waiting()})`
					: ''}
			</dd>
			<dt class="text-muted-foreground">{m.diag_cache()}</dt>
			<dd><code>{info.serviceWorker.cache ?? '–'}</code></dd>
			<dt class="text-muted-foreground">{m.diag_network()}</dt>
			<dd>{info.online ? m.diag_online() : m.diag_offline()}</dd>
			<dt class="text-muted-foreground">{m.diag_kavita_version()}</dt>
			<dd><code>{info.kavitaVersion ?? '–'}</code></dd>
			<dt class="text-muted-foreground">{m.diag_outbox()}</dt>
			<dd>{m.diag_outbox_value({ pending: info.outbox.pending, failing: info.outbox.failing })}</dd>
		</dl>
	</section>

	<section aria-labelledby="diag-storage" class="flex flex-col gap-2">
		<h2 id="diag-storage" class="text-lg font-semibold">{m.diag_storage()}</h2>
		<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
			<dt class="text-muted-foreground">{m.diag_storage_backend()}</dt>
			<dd><code>{info.storage.backend ?? '–'}</code></dd>
			<dt class="text-muted-foreground">{m.diag_storage_persisted()}</dt>
			<dd>{yesNo(info.storage.persisted)}</dd>
			<dt class="text-muted-foreground">{m.diag_storage_usage()}</dt>
			<dd>{bytes(info.storage.usageBytes)}</dd>
			<dt class="text-muted-foreground">{m.diag_storage_quota()}</dt>
			<dd>{bytes(info.storage.quotaBytes)}</dd>
			<dt class="text-muted-foreground">{m.diag_storage_downloads()}</dt>
			<dd>
				{m.diag_storage_downloads_value({
					count: info.storage.downloads,
					size: formatBytes(info.storage.downloadedBytes)
				})}
			</dd>
		</dl>
	</section>

	<section aria-labelledby="diag-device" class="flex flex-col gap-2">
		<h2 id="diag-device" class="text-lg font-semibold">{m.diag_device()}</h2>
		<dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
			<dt class="text-muted-foreground">{m.diag_device_agent()}</dt>
			<dd class="break-all"><code>{info.device.userAgent}</code></dd>
			<dt class="text-muted-foreground">{m.diag_device_language()}</dt>
			<dd>{info.device.language}</dd>
			<dt class="text-muted-foreground">{m.diag_device_standalone()}</dt>
			<dd>{yesNo(info.device.standalone)}</dd>
			<dt class="text-muted-foreground">{m.diag_device_touch()}</dt>
			<dd>{info.device.touchPoints}</dd>
			<dt class="text-muted-foreground">{m.diag_device_viewport()}</dt>
			<dd>{info.device.viewport}</dd>
		</dl>
	</section>
{/if}

<section aria-labelledby="diag-log" class="flex flex-col gap-3">
	<h2 id="diag-log" class="text-lg font-semibold">{m.diag_log()}</h2>
	<div class="flex flex-wrap items-center gap-2">
		<label class="flex items-center gap-2">
			<span>{m.diag_log_level()}</span>
			<select class="min-h-touch rounded-lg border border-border bg-card px-3" bind:value={level}>
				<option value="all">{m.diag_log_level_all()}</option>
				{#each LEVELS as option (option)}
					<option value={option}>{option}</option>
				{/each}
			</select>
		</label>
		<Button variant="primary" disabled={busy} onclick={exportLog}>{m.diag_export()}</Button>
		<Button variant="secondary" onclick={clearLog}>{m.diag_log_clear()}</Button>
	</div>

	{#if result === 'shared' || result === 'downloaded'}
		<Notice tone="info" role="status">
			{result === 'shared' ? m.diag_export_shared() : m.diag_export_downloaded()}
		</Notice>
	{:else if result === 'failed'}
		<Notice tone="error" role="alert">{m.diag_export_failed()}</Notice>
	{/if}
	<p class="text-sm text-muted-foreground">{m.diag_export_hint()}</p>

	{#if shown.length === 0}
		<p class="text-muted-foreground">{m.diag_log_empty()}</p>
	{:else}
		<div class="overflow-x-auto">
			<table class="w-full border-collapse text-left text-sm" data-testid="log-table">
				<caption class="sr-only">{m.diag_log()}</caption>
				<thead>
					<tr class="border-b border-border">
						<th scope="col" class="py-2 pr-3">{m.diag_log_time()}</th>
						<th scope="col" class="py-2 pr-3">{m.diag_log_level()}</th>
						<th scope="col" class="py-2 pr-3">{m.diag_log_area()}</th>
						<th scope="col" class="py-2">{m.diag_log_message()}</th>
					</tr>
				</thead>
				<tbody>
					{#each shown as entry (entry.id)}
						<tr class="border-b border-border align-top">
							<td class="py-1 pr-3 whitespace-nowrap">{time(entry.ts)}</td>
							<td class="py-1 pr-3">{entry.level}</td>
							<td class="py-1 pr-3">{entry.area}</td>
							<td class="py-1 break-all">
								{entry.message}
								{#if entry.context}
									<code class="block text-muted-foreground">{JSON.stringify(entry.context)}</code>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</section>

<h2 class="text-lg font-semibold">{m.diag_spikes()}</h2>
<ul class="list-disc pl-6">
	<li><a href={resolve('/spike/platform')}>T-006</a></li>
	<li><a href={resolve('/spike/opfs')}>T-007</a></li>
</ul>
