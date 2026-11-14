<script lang="ts">
	// Speicherverwaltung & Integritätsprüfung (T-308, T-309, FR-306, FR-313): zeigt Kontingent, freien
	// Speicher und Persistent-Storage-Status, prüft und repariert OPFS/IDB-Dateien und erlaubt das Löschen
	// einzelner Kapitel oder ganzer Serien.
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { formatBytes, readStorageSpace, type StorageSpace } from '#lib/downloads/space.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getStorageClient } from '#lib/storage/client.ts';
	import { checkAndRepair, checkIntegrity, type IntegrityReport } from '#lib/storage/integrity.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import type { ChapterRecord, DownloadRecord, SeriesRecord } from '#lib/storage/schema.ts';
	import StorageBudget from '#lib/storage/StorageBudget.svelte';
	import Button from '#lib/ui/Button.svelte';
	import DownloadBadge from '#lib/ui/DownloadBadge.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	interface SeriesGroup {
		seriesId: string;
		seriesName: string;
		bytes: number;
		items: { download: DownloadRecord; title: string }[];
	}

	let space = $state<StorageSpace | null>(null);
	let persisted = $state<boolean | null>(null);
	let checking = $state(false);
	let report = $state<IntegrityReport | null>(null);

	const engine = getDownloadEngine();

	const groups = liveState<SeriesGroup[]>(async () => {
		const repos = getRepos();
		const downloads = await repos.downloads.list();
		if (downloads.length === 0) return [];
		const [chapters, seriesList] = await Promise.all([
			repos.chapters.getMany(downloads.map((d) => d.chapterId)),
			repos.series.getMany([...new Set(downloads.map((d) => d.seriesId))])
		]);
		const seriesById = new Map(
			seriesList.filter((s): s is SeriesRecord => s !== undefined).map((s) => [s.id, s])
		);
		const chapterById = new Map(
			chapters.filter((c): c is ChapterRecord => c !== undefined).map((c) => [c.id, c])
		);

		const bySeries: Record<string, SeriesGroup> = {};
		for (const d of downloads) {
			let group = bySeries[d.seriesId];
			if (!group) {
				group = {
					seriesId: d.seriesId,
					seriesName: seriesById.get(d.seriesId)?.name ?? d.seriesId,
					bytes: 0,
					items: []
				};
				bySeries[d.seriesId] = group;
			}
			const ch = chapterById.get(d.chapterId);
			const title =
				ch?.title || (ch?.number ? m.series_chapter({ number: ch.number }) : d.chapterId);
			group.bytes += d.bytes;
			group.items.push({ download: d, title });
		}
		return Object.values(bySeries).sort((a, b) => b.bytes - a.bytes);
	}, []);

	const totalDownloadBytes = $derived(groups.value.reduce((sum, g) => sum + g.bytes, 0));

	async function refreshStorageInfo(): Promise<void> {
		space = await readStorageSpace();
		if (typeof navigator !== 'undefined' && typeof navigator.storage?.persisted === 'function') {
			try {
				persisted = await navigator.storage.persisted();
			} catch {
				persisted = null;
			}
		}
	}

	onMount(() => {
		void refreshStorageInfo();
	});

	async function requestPersist(): Promise<void> {
		if (typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function') {
			try {
				persisted = await navigator.storage.persist();
			} catch {
				// ignorieren
			}
		}
	}

	async function runIntegrityCheck(): Promise<void> {
		checking = true;
		try {
			report = await checkIntegrity({ repos: getRepos(), storage: getStorageClient() });
			await refreshStorageInfo();
		} finally {
			checking = false;
		}
	}

	async function runIntegrityRepair(): Promise<void> {
		checking = true;
		try {
			report = await checkAndRepair({ repos: getRepos(), storage: getStorageClient() }, engine);
			await refreshStorageInfo();
		} finally {
			checking = false;
		}
	}

	async function deleteChapter(chapterId: string): Promise<void> {
		await engine.remove(chapterId);
		await refreshStorageInfo();
	}

	async function deleteSeries(group: SeriesGroup): Promise<void> {
		for (const item of group.items) {
			await engine.remove(item.download.chapterId);
		}
		await refreshStorageInfo();
	}
</script>

<svelte:head>
	<title>{m.storage_title()} · {m.app_name()}</title>
</svelte:head>

<div class="flex items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">{m.storage_title()}</h1>
	<a href={resolve('/(app)/settings')} class="text-sm">{m.back()}</a>
</div>

<section class="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
	<p class="font-medium">
		{#if space}
			{m.storage_usage_summary({
				used: formatBytes(Math.max(space.usage, totalDownloadBytes)),
				quota: formatBytes(space.quota),
				free: formatBytes(space.free)
			})}
		{:else}
			{m.storage_usage_unknown({ used: formatBytes(totalDownloadBytes) })}
		{/if}
	</p>

	<div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
		<div>
			<span class="font-medium">{m.storage_persisted_label()}: </span>
			<span class="text-muted-foreground">
				{persisted ? m.storage_persisted_yes() : m.storage_persisted_no()}
			</span>
		</div>
		{#if !persisted}
			<Button variant="secondary" onclick={() => void requestPersist()}>
				{m.storage_persisted_request()}
			</Button>
		{/if}
	</div>
</section>

<div class="rounded-lg border border-border bg-card p-4">
	<StorageBudget />
</div>

<section
	aria-labelledby="integrity-heading"
	class="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
>
	<h2 id="integrity-heading" class="text-lg font-semibold">{m.storage_integrity_heading()}</h2>
	<div class="flex flex-wrap gap-2">
		<Button variant="secondary" disabled={checking} onclick={() => void runIntegrityCheck()}>
			{m.storage_integrity_check()}
		</Button>
		<Button variant="secondary" disabled={checking} onclick={() => void runIntegrityRepair()}>
			{m.storage_integrity_repair()}
		</Button>
	</div>
	{#if report}
		{#if report.incomplete.length === 0}
			<Notice tone="info">{m.storage_integrity_ok({ checked: report.checked })}</Notice>
		{:else}
			<Notice tone="warning">
				{m.storage_integrity_incomplete({
					count: report.incomplete.length,
					checked: report.checked
				})}
			</Notice>
		{/if}
	{/if}
</section>

<section aria-labelledby="by-series-heading" class="flex flex-col gap-3">
	<h2 id="by-series-heading" class="text-lg font-semibold">{m.storage_by_series()}</h2>
	{#if groups.value.length === 0}
		<p class="text-muted-foreground">{m.storage_empty()}</p>
	{:else}
		<div class="flex flex-col gap-3">
			{#each groups.value as group (group.seriesId)}
				<div class="rounded-lg border border-border bg-card p-4">
					<div class="flex flex-wrap items-center justify-between gap-2 pb-2">
						<div>
							<a
								href={resolve('/(app)/series/[id]', { id: group.seriesId })}
								class="font-semibold text-foreground no-underline hover:underline"
							>
								{group.seriesName}
							</a>
							<span class="ml-2 text-sm text-muted-foreground">{formatBytes(group.bytes)}</span>
						</div>
						<Button variant="destructive" onclick={() => void deleteSeries(group)}>
							{m.storage_delete_series()}
						</Button>
					</div>
					<ul class="divide-y divide-border border-t border-border pt-2">
						{#each group.items as item (item.download.chapterId)}
							<li class="flex flex-wrap items-center justify-between gap-2 py-1.5">
								<div class="flex flex-wrap items-center gap-2">
									<span>{item.title}</span>
									<DownloadBadge download={item.download} />
									<span class="text-xs text-muted-foreground">
										{formatBytes(item.download.bytes)}
									</span>
								</div>
								<Button variant="ghost" onclick={() => void deleteChapter(item.download.chapterId)}>
									{m.storage_delete_chapter()}
								</Button>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</div>
	{/if}
</section>
