<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { syncLibrarySeries, type SeriesSyncProgress } from '#lib/library/cache.ts';
	import { syncDeps } from '#lib/library/context.ts';
	import { downloadedSeriesIds, seriesForLibrary } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import SeriesGrid from '#lib/ui/SeriesGrid.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const libraryKey = $derived(page.params.id ?? '');

	// Offline ist der Filter "nur heruntergeladen" automatisch aktiv (FR-106).
	let downloadedChoice = $state(false);
	const downloadedOnly = $derived(!online.online || downloadedChoice);

	const library = liveState(
		(key) => getRepos().libraries.get(key),
		undefined,
		() => libraryKey
	);
	const series = liveState(
		(d) => seriesForLibrary(getRepos(), d.key, { downloadedOnly: d.only }),
		[],
		() => ({ key: libraryKey, only: downloadedOnly })
	);
	const downloaded = liveState(() => downloadedSeriesIds(getRepos()), new Set<string>());

	let progress = $state<SeriesSyncProgress | undefined>(undefined);
	const sync = useSync(
		(signal) => {
			const deps = syncDeps();
			progress = undefined;
			return deps
				? syncLibrarySeries(deps, libraryKey, { signal, onProgress: (p) => (progress = p) })
				: Promise.resolve();
		},
		() => libraryKey
	);
</script>

<svelte:head>
	<title>{library.value?.name ?? m.library_title()} · {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-center justify-between gap-3">
	<div>
		<a href={resolve('/(app)/library')} class="text-sm">{m.nav_library()}</a>
		<h1 class="text-2xl font-semibold">{library.value?.name ?? m.library_title()}</h1>
	</div>
	<label class="flex min-h-touch items-center gap-3">
		<input
			type="checkbox"
			class="size-6"
			checked={downloadedOnly}
			disabled={!online.online}
			onchange={(event) => (downloadedChoice = event.currentTarget.checked)}
		/>
		<span>{m.library_filter_downloaded()}</span>
	</label>
</div>

<SyncStatus {sync} hasLocalData={series.value.length > 0} />
{#if sync.syncing && progress}
	<p class="text-sm text-muted-foreground" role="status">
		{m.library_loading_series({ loaded: progress.loaded, total: progress.total })}
	</p>
{/if}

{#if series.ready && series.value.length === 0 && !sync.syncing}
	<p class="text-muted-foreground">
		{downloadedOnly ? m.library_no_downloads() : m.library_no_series()}
	</p>
{/if}

<SeriesGrid series={series.value} downloaded={downloaded.value} />
