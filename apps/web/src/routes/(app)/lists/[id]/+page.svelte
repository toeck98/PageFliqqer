<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import DownloadButton from '#lib/downloads/DownloadButton.svelte';
	import RuleSheet from '#lib/downloads/RuleSheet.svelte';
	import {
		deleteReadingListDownload,
		isListDownloaded,
		type ReadingListDeps
	} from '#lib/downloads/reading-list.ts';
	import { getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { freeStorageBytes } from '#lib/downloads/space.ts';
	import { syncReadingListItems, syncReadingLists } from '#lib/library/cache.ts';
	import { activeSource, syncDeps } from '#lib/library/context.ts';
	import MarkReadMenu from '#lib/library/MarkReadMenu.svelte';
	import { readingListView } from '#lib/library/queries.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { readerParams } from '#lib/reader/context.ts';
	import { registry } from '#lib/sources/registry.ts';
	import Button from '#lib/ui/Button.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import CoverImage from '#lib/ui/CoverImage.svelte';
	import DownloadBadge from '#lib/ui/DownloadBadge.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const listKey = $derived(page.params.id ?? '');

	/** Lesekontext "Leseliste" (FR-110): Weiterblättern im Reader folgt der Listenreihenfolge. */
	const readerQuery = $derived(readerParams({ kind: 'list', readingListKey: listKey }));

	const view = liveState(
		(key) => readingListView(getRepos(), key),
		undefined,
		() => listKey
	);
	const listDownloaded = liveState(
		(key) => isListDownloaded(getRepos(), key),
		false,
		() => listKey
	);

	function listDeps(): ReadingListDeps {
		return {
			repos: getRepos(),
			engine: getDownloadEngine(),
			sourceFor: (key) => {
				try {
					return registry.forKey(key);
				} catch {
					return activeSource();
				}
			},
			isOnline: () => online.online,
			freeBytes: () => freeStorageBytes(),
			now: () => Date.now()
		};
	}

	async function removeListDownloads(): Promise<void> {
		await deleteReadingListDownload(listDeps(), listKey);
	}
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
			<div class="flex flex-wrap gap-2">
				<!-- "Weiterlesen" springt zum ersten nicht fertig gelesenen Eintrag, sonst zum ersten (FR-110). -->
				{#if data.entries.length > 0}
					{@const next = data.entries.find((e) => e.progress.state !== 'read') ?? data.entries[0]}
					{#if next}
						<a
							href={resolve(`/reader/[id]?${readerQuery}`, { id: next.chapterId })}
							class="{buttonClass('primary')} w-fit"
						>
							{m.lists_continue()}
						</a>
					{/if}
				{/if}
				<DownloadButton kind="readingList" targetKey={data.list.id} />
				<RuleSheet readingListId={data.list.id} />
				{#if listDownloaded.value}
					<Button variant="secondary" onclick={removeListDownloads}>
						{m.dl_list_delete()}
					</Button>
				{/if}
			</div>
		</div>
	</header>

	<!-- Einträge in Listenreihenfolge über Serien hinweg (A-38). -->
	<ol class="divide-y divide-border">
		{#each data.entries as entry (entry.order)}
			<li class="flex min-h-touch flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1">
				<a
					href={resolve(`/reader/[id]?${readerQuery}`, { id: entry.chapterId })}
					class="flex min-h-touch min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-2 py-1 text-foreground no-underline hover:bg-muted"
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
				<DownloadButton
					kind="readingList"
					targetKey={data.list.id}
					fromChapterKey={entry.chapterId}
					variant="ghost"
				/>
				<MarkReadMenu
					scope="chapter"
					targetKey={entry.chapterId}
					seriesKey={entry.seriesId}
					name={entry.title || entry.seriesName}
				/>
			</li>
		{/each}
	</ol>
{:else if view.ready && !sync.syncing}
	<p class="text-muted-foreground">{m.lists_not_available()}</p>
{/if}
