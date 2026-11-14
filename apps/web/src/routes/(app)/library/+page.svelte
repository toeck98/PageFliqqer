<script lang="ts">
	import { resolve } from '$app/paths';
	import { syncLibraries } from '#lib/library/cache.ts';
	import { syncDeps } from '#lib/library/context.ts';
	import { librariesView } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import type { LibraryKind } from '#lib/sources/types.ts';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const libraries = liveState(() => librariesView(getRepos()), []);
	const sync = useSync((signal) => {
		const deps = syncDeps();
		return deps ? syncLibraries(deps, signal) : Promise.resolve();
	});

	const kindLabels: Record<LibraryKind, () => string> = {
		manga: () => m.library_kind_manga(),
		comic: () => m.library_kind_comic(),
		book: () => m.library_kind_book(),
		image: () => m.library_kind_image(),
		lightNovel: () => m.library_kind_light_novel(),
		comicVine: () => m.library_kind_comic(),
		other: () => m.library_kind_other()
	};
</script>

<svelte:head>
	<title>{m.library_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.library_title()}</h1>

<SyncStatus {sync} hasLocalData={libraries.value.length > 0} />

{#if libraries.ready && libraries.value.length === 0 && !sync.syncing && !sync.offline && !sync.failed}
	<p class="text-muted-foreground">{m.library_empty()}</p>
{/if}

<ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
	{#each libraries.value as library (library.id)}
		<li>
			<a
				href={resolve('/(app)/library/[id]', { id: library.id })}
				class="flex min-h-touch flex-col gap-1 rounded-xl border border-border bg-card p-4 text-foreground no-underline hover:bg-muted"
			>
				<span class="text-lg font-semibold">{library.name}</span>
				<span class="text-sm text-muted-foreground">
					{kindLabels[library.type]()}{#if library.seriesCount > 0}
						· {m.library_series_count({ count: library.seriesCount })}{/if}
				</span>
				{#if library.downloadedSeriesCount > 0}
					<span class="text-sm text-muted-foreground">
						{m.library_downloaded_count({ count: library.downloadedSeriesCount })}
					</span>
				{/if}
			</a>
		</li>
	{/each}
</ul>
