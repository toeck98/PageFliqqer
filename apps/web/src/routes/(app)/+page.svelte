<script lang="ts">
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { mirrorSeries } from '#lib/library/cache.ts';
	import { activeSource, syncDeps } from '#lib/library/context.ts';
	import {
		HOME_ON_DECK_KEY,
		HOME_RECENT_KEY,
		continueOffline,
		downloadedSeries,
		downloadedSeriesIds,
		seriesByKeys
	} from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import ContinueCard from '#lib/ui/ContinueCard.svelte';
	import LinkButton from '#lib/ui/LinkButton.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import SeriesCard from '#lib/ui/SeriesCard.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const PAGE = { pageNumber: 1, pageSize: 20 };

	const keysOf = async (key: string) => (await getRepos().settings.get<string[]>(key)) ?? [];

	// Zuletzt gezeigte Listen aus dem Spiegel: erscheinen sofort, die Aktualisierung folgt (stale-while-revalidate).
	const onDeck = liveState(
		async () => seriesByKeys(getRepos(), await keysOf(HOME_ON_DECK_KEY)),
		[]
	);
	const recent = liveState(async () => seriesByKeys(getRepos(), await keysOf(HOME_RECENT_KEY)), []);
	const downloaded = liveState(() => downloadedSeries(getRepos()), []);
	const downloadedIds = liveState(() => downloadedSeriesIds(getRepos()), new Set<string>());
	const continueLocal = liveState(() => continueOffline(getRepos()), []);

	const sync = useSync(async (signal) => {
		const deps = syncDeps();
		const source = activeSource();
		if (!deps || !source) return;
		const [deck, added] = await Promise.all([
			source.onDeck({ ...PAGE, signal }),
			source.recentlyAdded({ ...PAGE, signal })
		]);
		await mirrorSeries(deps, [...deck.items, ...added.items]);
		await deps.repos.settings.set(
			HOME_ON_DECK_KEY,
			deck.items.map((s) => s.key)
		);
		await deps.repos.settings.set(
			HOME_RECENT_KEY,
			added.items.map((s) => s.key)
		);
	});

	// Offline zeigt die Startseite ausschließlich heruntergeladene Inhalte und den letzten Lesestand (FR-104).
	const showRemote = $derived(online.online);
	const empty = $derived(
		continueLocal.value.length === 0 &&
			downloaded.value.length === 0 &&
			(!showRemote || (onDeck.value.length === 0 && recent.value.length === 0))
	);
</script>

<svelte:head>
	<title>{m.home_title()} · {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">{m.home_title()}</h1>
	<LinkButton href={resolve('/(app)/flight-check')} variant="secondary">
		{m.settings_flight_check_link()}
	</LinkButton>
</div>

{#if !showRemote}
	<Notice tone="warning">{m.home_offline_hint()}</Notice>
{:else}
	<SyncStatus {sync} hasLocalData={onDeck.value.length + recent.value.length > 0} />
{/if}

{#if showRemote && onDeck.value.length > 0}
	<section aria-labelledby="home-continue" class="flex flex-col gap-2">
		<h2 id="home-continue" class="text-lg font-semibold">{m.home_continue()}</h2>
		<div class="flex gap-2 overflow-x-auto pb-2">
			{#each onDeck.value as series (series.id)}
				<div class="w-36 shrink-0">
					<SeriesCard {series} downloaded={downloadedIds.value.has(series.id)} />
				</div>
			{/each}
		</div>
	</section>
{/if}

{#if (!showRemote || onDeck.value.length === 0) && continueLocal.value.length > 0}
	<section aria-labelledby="home-continue-local" class="flex flex-col gap-2">
		<h2 id="home-continue-local" class="text-lg font-semibold">{m.home_continue()}</h2>
		<div class="flex gap-2 overflow-x-auto pb-2">
			{#each continueLocal.value as entry (entry.chapter.id)}
				<div class="w-36 shrink-0"><ContinueCard {entry} /></div>
			{/each}
		</div>
	</section>
{/if}

{#if showRemote && recent.value.length > 0}
	<section aria-labelledby="home-recent" class="flex flex-col gap-2">
		<h2 id="home-recent" class="text-lg font-semibold">{m.home_recent()}</h2>
		<div class="flex gap-2 overflow-x-auto pb-2">
			{#each recent.value as series (series.id)}
				<div class="w-36 shrink-0">
					<SeriesCard {series} downloaded={downloadedIds.value.has(series.id)} />
				</div>
			{/each}
		</div>
	</section>
{/if}

{#if downloaded.value.length > 0}
	<section aria-labelledby="home-downloaded" class="flex flex-col gap-2">
		<h2 id="home-downloaded" class="text-lg font-semibold">{m.home_downloaded()}</h2>
		<div class="flex gap-2 overflow-x-auto pb-2">
			{#each downloaded.value as series (series.id)}
				<div class="w-36 shrink-0"><SeriesCard {series} downloaded /></div>
			{/each}
		</div>
	</section>
{/if}

{#if empty && !sync.syncing}
	<p class="text-muted-foreground">{showRemote ? m.home_empty() : m.home_empty_offline()}</p>
{/if}
