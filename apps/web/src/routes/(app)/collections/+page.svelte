<script lang="ts">
	// Sammlungen und Merkliste (T-606, FR-107): Übersicht; jede Liste führt zu ihren Serien.
	import { resolve } from '$app/paths';
	import { syncDeps } from '#lib/library/context.ts';
	import {
		collectionsOverview,
		supportsCollections,
		syncCollections
	} from '#lib/library/collections.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import Notice from '#lib/ui/Notice.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const collections = liveState(() => collectionsOverview(getRepos()), []);
	const supported = supportsCollections(syncDeps());
	const sync = useSync((signal) => {
		const deps = syncDeps();
		return deps && supportsCollections(deps) ? syncCollections(deps, signal) : Promise.resolve();
	});
</script>

<svelte:head>
	<title>{m.nav_collections()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.nav_collections()}</h1>

{#if !supported}
	<Notice tone="info">{m.collections_unsupported()}</Notice>
{:else}
	<SyncStatus {sync} hasLocalData={collections.value.length > 0} />

	<ul class="flex flex-col divide-y divide-border rounded-lg border border-border">
		<li>
			<a
				href={resolve('/(app)/want-to-read')}
				data-testid="want-to-read-link"
				class="flex min-h-touch items-center justify-between gap-3 px-4 py-2 text-foreground no-underline hover:bg-muted"
			>
				<span class="font-medium">{m.want_to_read_title()}</span>
				<span class="text-sm text-muted-foreground">{m.want_to_read_hint()}</span>
			</a>
		</li>
		{#each collections.value as collection (collection.key)}
			<li>
				<a
					href={resolve('/(app)/collections/[id]', { id: collection.key })}
					class="flex min-h-touch items-center justify-between gap-3 px-4 py-2 text-foreground no-underline hover:bg-muted"
				>
					<span class="min-w-0">
						<span class="block font-medium">{collection.title}</span>
						{#if collection.summary}
							<span class="block truncate text-sm text-muted-foreground">
								{collection.summary}
							</span>
						{/if}
					</span>
					<span class="shrink-0 text-sm text-muted-foreground">
						{m.collections_series({ count: collection.itemCount })}
					</span>
				</a>
			</li>
		{/each}
	</ul>

	{#if collections.ready && collections.value.length === 0 && !sync.syncing && !sync.offline && !sync.failed}
		<p class="text-muted-foreground">{m.collections_empty()}</p>
	{/if}
{/if}
