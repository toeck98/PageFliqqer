<script lang="ts">
	import { resolve } from '$app/paths';
	import { syncDeps } from '#lib/library/context.ts';
	import { readingListsOverview } from '#lib/library/queries.ts';
	import { supportsReadingLists, syncAllReadingLists } from '#lib/library/reading-lists.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import CoverImage from '#lib/ui/CoverImage.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const lists = liveState(() => readingListsOverview(getRepos()), []);
	const supported = supportsReadingLists(syncDeps());
	const sync = useSync((signal) => {
		const deps = syncDeps();
		return deps ? syncAllReadingLists(deps, signal) : Promise.resolve();
	});
</script>

<svelte:head>
	<title>{m.nav_lists()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.nav_lists()}</h1>

{#if !supported}
	<Notice tone="info">{m.lists_unsupported()}</Notice>
{:else}
	<SyncStatus {sync} hasLocalData={lists.value.length > 0} />

	{#if lists.ready && lists.value.length === 0 && !sync.syncing && !sync.offline && !sync.failed}
		<p class="text-muted-foreground">{m.lists_empty()}</p>
	{/if}

	<ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
		{#each lists.value as list (list.id)}
			<li>
				<a
					href={resolve('/(app)/lists/[id]', { id: list.id })}
					class="flex min-w-0 flex-col gap-1.5 rounded-lg p-1.5 text-foreground no-underline hover:bg-muted"
				>
					<CoverImage cover={{ art: 'readinglist', key: list.id }} alt="" />
					<span class="line-clamp-2 text-sm font-medium">{list.title}</span>
					<span class="text-xs text-muted-foreground">
						{m.lists_items({ count: list.itemCount })}
					</span>
				</a>
			</li>
		{/each}
	</ul>
{/if}
