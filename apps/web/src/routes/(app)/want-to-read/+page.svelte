<script lang="ts">
	// Merkliste "Want to read" (T-606, FR-107): die Serien, die in Kavita vorgemerkt sind.
	import { resolve } from '$app/paths';
	import { syncDeps } from '#lib/library/context.ts';
	import { supportsCollections, syncWantToRead, wantToReadView } from '#lib/library/collections.ts';
	import { downloadedSeriesIds } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import SeriesGrid from '#lib/ui/SeriesGrid.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const view = liveState(() => wantToReadView(getRepos()), { loaded: false, series: [] });
	const downloaded = liveState(() => downloadedSeriesIds(getRepos()), new Set<string>());
	const sync = useSync((signal) => {
		const deps = syncDeps();
		return deps && supportsCollections(deps) ? syncWantToRead(deps, signal) : Promise.resolve();
	});
</script>

<svelte:head>
	<title>{m.want_to_read_title()} · {m.app_name()}</title>
</svelte:head>

<a href={resolve('/(app)/collections')} class="text-sm">{m.nav_collections()}</a>
<h1 class="text-2xl font-semibold">{m.want_to_read_title()}</h1>

<SyncStatus {sync} hasLocalData={view.value.loaded} />

{#if view.value.series.length > 0}
	<SeriesGrid series={view.value.series} downloaded={downloaded.value} />
{:else if view.value.loaded && !sync.syncing}
	<p class="text-muted-foreground">{m.want_to_read_empty()}</p>
{:else if view.ready && !view.value.loaded && !sync.syncing}
	<p class="text-muted-foreground">{m.collections_not_available()}</p>
{/if}
