<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { syncReadingListItems, syncReadingLists } from '#lib/library/cache.ts';
	import { syncDeps } from '#lib/library/context.ts';
	import { readingListView } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import CoverImage from '#lib/ui/CoverImage.svelte';
	import DownloadBadge from '#lib/ui/DownloadBadge.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const listKey = $derived(page.params.id ?? '');

	const view = liveState(
		(key) => readingListView(getRepos(), key),
		undefined,
		() => listKey
	);
	const sync = useSync(
		async (signal) => {
			const deps = syncDeps();
			if (!deps) return;
			// Ist die Liste noch nicht gespiegelt (Adresse direkt aufgerufen), zuerst die Listen laden.
			if (!(await deps.repos.readingLists.get(listKey))) await syncReadingLists(deps, signal);
			await syncReadingListItems(deps, listKey, signal);
		},
		() => listKey
	);
</script>

<svelte:head>
	<title>{view.value?.list.title ?? m.nav_lists()} · {m.app_name()}</title>
</svelte:head>

<SyncStatus {sync} hasLocalData={view.value !== undefined} />

{#if view.value}
	{@const data = view.value}
	<header class="flex gap-4">
		<div class="w-28 shrink-0 sm:w-40">
			<CoverImage cover={{ art: 'readinglist', key: data.list.id }} alt="" />
		</div>
		<div class="flex min-w-0 flex-1 flex-col gap-2">
			<a href={resolve('/(app)/lists')} class="text-sm">{m.nav_lists()}</a>
			<h1 class="text-2xl font-semibold">{data.list.title}</h1>
			<p class="text-sm text-muted-foreground">{m.lists_items({ count: data.entries.length })}</p>
			{#if data.list.summary}
				<p class="text-sm">{data.list.summary}</p>
			{/if}
			<div class="max-w-xs"><ProgressBar progress={data.progress} showText /></div>
		</div>
	</header>

	<!-- Einträge in Listenreihenfolge über Serien hinweg (A-38). -->
	<ol class="divide-y divide-border">
		{#each data.entries as entry (entry.order)}
			<li>
				<a
					href={resolve('/reader/[id]', { id: entry.chapterId })}
					class="flex min-h-touch flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-3 py-2 text-foreground no-underline hover:bg-muted"
				>
					<span class="w-8 shrink-0 text-right text-sm text-muted-foreground"
						>{entry.order + 1}</span
					>
					<span class="min-w-0 flex-1">
						<span class="block font-medium">{entry.seriesName}</span>
						{#if entry.title}
							<span class="block text-sm text-muted-foreground">{entry.title}</span>
						{/if}
					</span>
					<span class="w-32"><ProgressBar progress={entry.progress} /></span>
					<DownloadBadge download={entry.download} />
				</a>
			</li>
		{/each}
	</ol>
{:else if view.ready && !sync.syncing}
	<p class="text-muted-foreground">{m.lists_not_available()}</p>
{/if}
