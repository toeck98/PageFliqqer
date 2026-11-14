<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { syncSeriesDetail } from '#lib/library/cache.ts';
	import { syncDeps } from '#lib/library/context.ts';
	import {
		seriesDetailView,
		type ChapterView,
		type SeriesDetailView
	} from '#lib/library/queries.ts';
	import { continueChapter } from '#lib/sync/progress.ts';
	import { buttonClass } from '#lib/ui/button.ts';
	import { useSync } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import CoverImage from '#lib/ui/CoverImage.svelte';
	import DownloadButton from '#lib/downloads/DownloadButton.svelte';
	import RuleSheet from '#lib/downloads/RuleSheet.svelte';
	import MarkReadMenu from '#lib/library/MarkReadMenu.svelte';
	import DownloadBadge from '#lib/ui/DownloadBadge.svelte';
	import FormatBadge from '#lib/ui/FormatBadge.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';
	import SyncStatus from '#lib/ui/SyncStatus.svelte';

	const seriesKey = $derived(page.params.id ?? '');

	const detail = liveState(
		(key) => seriesDetailView(getRepos(), key),
		undefined,
		() => seriesKey
	);
	const sync = useSync(
		(signal) => {
			const deps = syncDeps();
			return deps ? syncSeriesDetail(deps, seriesKey, signal) : Promise.resolve();
		},
		() => seriesKey
	);

	/** "Weiterlesen": Kapitel laut Quelle (A-21), ohne Netz das erste offene heruntergeladene; sonst das erste. */
	let opening = $state(false);
	async function continueReading(view: SeriesDetailView): Promise<void> {
		opening = true;
		try {
			const deps = syncDeps();
			const found = deps
				? await continueChapter(
						{
							source: deps.source,
							repos: getRepos(),
							isOnline: () => online.online,
							now: deps.now
						},
						seriesKey
					).catch(() => null)
				: null;
			const first = view.volumes.flatMap((v) => v.chapters)[0] ?? view.looseChapters[0];
			const target = found ?? first?.id;
			if (target) {
				await goto(
					view.series.format === 'epub'
						? resolve('/book/[chapterId]', { chapterId: target })
						: resolve('/reader/[id]', { id: target })
				);
			}
		} finally {
			opening = false;
		}
	}

	const chapterTitle = (chapter: ChapterView) =>
		chapter.title ||
		(chapter.number ? m.series_chapter({ number: chapter.number }) : m.series_chapter_unnamed());
</script>

<svelte:head>
	<title>{detail.value?.series.name ?? m.series_title()} · {m.app_name()}</title>
</svelte:head>

<SyncStatus {sync} hasLocalData={detail.value !== undefined} />

{#if detail.value}
	{@const view = detail.value}
	<header class="flex gap-4">
		<div class="w-28 shrink-0 sm:w-40">
			<CoverImage cover={{ art: 'series', key: view.series.id }} alt="" />
		</div>
		<div class="flex min-w-0 flex-1 flex-col gap-2">
			<h1 class="text-2xl font-semibold">{view.series.name}</h1>
			<p class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
				{m.series_pages({ count: view.series.pages })}
				<FormatBadge format={view.series.format} />
			</p>
			<div class="max-w-xs"><ProgressBar progress={view.progress} showText /></div>
			<div class="flex flex-wrap gap-2">
				<button
					type="button"
					class="{buttonClass('primary')} w-fit"
					disabled={opening}
					onclick={() => continueReading(view)}
				>
					{m.series_continue()}
				</button>
				<DownloadButton
					kind="series"
					targetKey={view.series.id}
					chapterKeys={[
						...view.volumes.flatMap((v) => v.chapters.map((c) => c.id)),
						...view.looseChapters.map((c) => c.id)
					]}
				/>
				<RuleSheet seriesId={view.series.id} />
				<MarkReadMenu
					scope="series"
					targetKey={view.series.id}
					seriesKey={view.series.id}
					name={view.series.name}
				/>
			</div>
		</div>
	</header>

	{#snippet chapterRow(chapter: ChapterView)}
		<li class="flex min-h-touch flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1">
			<a
				href={view.series.format === 'epub'
					? resolve('/book/[chapterId]', { chapterId: chapter.id })
					: resolve('/reader/[id]', { id: chapter.id })}
				class="flex min-h-touch min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 rounded-lg px-2 py-1 text-foreground no-underline hover:bg-muted"
			>
				<span class="min-w-0 flex-1 font-medium">{chapterTitle(chapter)}</span>
				<span class="text-sm text-muted-foreground">{m.series_pages({ count: chapter.pages })}</span
				>
				<span class="w-32"><ProgressBar progress={chapter.progress} /></span>
				<DownloadBadge download={chapter.download} />
			</a>
			{#if !chapter.download || chapter.download.state === 'error'}
				<DownloadButton kind="chapter" targetKey={chapter.id} variant="ghost" />
			{/if}
			<MarkReadMenu
				scope="chapter"
				targetKey={chapter.id}
				seriesKey={view.series.id}
				name={chapterTitle(chapter)}
			/>
		</li>
	{/snippet}

	{#each view.volumes as volume (volume.id)}
		<section aria-labelledby="volume-{volume.id}" class="flex flex-col gap-1">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 id="volume-{volume.id}" class="flex items-baseline gap-3 text-lg font-semibold">
					{volume.number === null
						? volume.name || m.series_volume_special()
						: m.series_volume({ number: volume.number })}
					<span class="w-32 text-base font-normal"><ProgressBar progress={volume.progress} /></span>
				</h2>
				<div class="flex items-center gap-1">
					<DownloadButton
						kind="volume"
						targetKey={volume.id}
						chapterKeys={volume.chapters.map((c) => c.id)}
						variant="secondary"
					/>
					<MarkReadMenu
						scope="volume"
						targetKey={volume.id}
						seriesKey={view.series.id}
						name={volume.number === null
							? volume.name || m.series_volume_special()
							: m.series_volume({ number: volume.number })}
					/>
				</div>
			</div>
			<ul class="divide-y divide-border">
				{#each volume.chapters as chapter (chapter.id)}
					{@render chapterRow(chapter)}
				{/each}
			</ul>
		</section>
	{/each}

	{#if view.looseChapters.length > 0}
		<section aria-labelledby="loose-chapters" class="flex flex-col gap-1">
			<h2 id="loose-chapters" class="text-lg font-semibold">{m.series_chapters()}</h2>
			<ul class="divide-y divide-border">
				{#each view.looseChapters as chapter (chapter.id)}
					{@render chapterRow(chapter)}
				{/each}
			</ul>
		</section>
	{/if}
{:else if detail.ready && !sync.syncing}
	<p class="text-muted-foreground">{m.series_not_available()}</p>
{/if}
