<script lang="ts">
	// Eine Sammlung (T-606, FR-107): ihre Serien; jede führt zur Serienseite.
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { syncDeps } from '#lib/library/context.ts';
	import {
		collectionSeriesView,
		collectionTitle,
		supportsCollections,
		syncCollectionSeries
	} from '#lib/library/collections.ts';
	import { downloadedSeriesIds } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import SeriesGrid from '#lib/ui/SeriesGrid.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const collectionKey = $derived(page.params.id ?? '');

	const view = liveState(
		(key) => collectionSeriesView(getRepos(), key),
		{ loaded: false, series: [] },
		() => collectionKey
	);
	const title = liveState(
		(key) => collectionTitle(getRepos(), key),
		undefined as string | undefined,
		() => collectionKey
	);
	const downloaded = liveState(() => downloadedSeriesIds(getRepos()), new Set<string>());
	const sync = useSync(
		(signal) => {
			const deps = syncDeps();
			return deps && supportsCollections(deps)
				? syncCollectionSeries(deps, collectionKey, signal)
				: Promise.resolve();
		},
		() => collectionKey
	);
</script>

<svelte:head>
	<title>{title.value ?? m.nav_collections()} · {m.app_name()}</title>
</svelte:head>

<a href={resolve('/(app)/collections')} class="text-sm">{m.nav_collections()}</a>
<h1 class="text-2xl font-semibold">{title.value ?? m.nav_collections()}</h1>

<SyncStatus {sync} hasLocalData={view.value.loaded} />

{#if view.value.series.length > 0}
	<SeriesGrid series={view.value.series} downloaded={downloaded.value} />
{:else if view.value.loaded && !sync.syncing}
	<p class="text-muted-foreground">{m.collections_series_empty()}</p>
{:else if view.ready && !view.value.loaded && !sync.syncing}
	<p class="text-muted-foreground">{m.collections_not_available()}</p>
{/if}
