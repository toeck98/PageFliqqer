<script lang="ts">
	// Download-Zentrale (T-303, T-304, FR-302 bis FR-304): zeigt alle Einträge der Warteschlange mit
	// Fortschritt, Herkunft und Aktionen (Pausieren, Fortsetzen, Wiederholen, Abbrechen, Löschen), den
	// Vordergrund-Hinweis für iPadOS sowie den Schalter für den Screen Wake Lock.
	import { resolve } from '$app/paths';
	import type { HaltReason } from '#lib/downloads/engine.ts';
	import { downloadService, getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { formatBytes } from '#lib/downloads/space.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import type {
		ChapterRecord,
		DownloadOrigin,
		DownloadRecord,
		SeriesRecord
	} from '#lib/storage/schema.ts';
	import Button from '#lib/ui/Button.svelte';
	import DownloadBadge from '#lib/ui/DownloadBadge.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';

	interface DownloadRow {
		download: DownloadRecord;
		chapter?: ChapterRecord;
		series?: SeriesRecord;
	}

	const rows = liveState<DownloadRow[]>(async () => {
		const repos = getRepos();
		const list = await repos.downloads.list();
		list.sort((a, b) => b.createdAt - a.createdAt);
		const [chapters, seriesList] = await Promise.all([
			repos.chapters.getMany(list.map((d) => d.chapterId)),
			repos.series.getMany([...new Set(list.map((d) => d.seriesId))])
		]);
		const seriesById = new Map(
			seriesList.filter((s): s is SeriesRecord => s !== undefined).map((s) => [s.id, s])
		);
		return list.map((download, index) => ({
			download,
			chapter: chapters[index],
			series: seriesById.get(download.seriesId)
		}));
	}, []);

	const engine = getDownloadEngine();

	function originLabel(origin: DownloadOrigin): string {
		switch (origin) {
			case 'manual':
				return m.dl_origin_manual();
			case 'list':
				return m.dl_origin_list();
			case 'ahead':
				return m.dl_origin_ahead();
			case 'rule':
				return m.dl_origin_rule();
			case 'trip':
				return m.dl_origin_trip();
		}
	}

	function haltLabel(reason: HaltReason): string {
		switch (reason) {
			case 'offline':
				return m.dl_halt_offline();
			case 'foreground':
				return m.dl_halt_foreground();
			case 'user':
				return m.dl_halt_user();
			case 'quota':
				return m.dl_halt_quota();
			case 'auth':
				return m.dl_halt_auth();
		}
	}

	function chapterTitle(row: DownloadRow): string {
		const ch = row.chapter;
		if (ch?.title) return ch.title;
		if (ch?.number) return m.series_chapter({ number: ch.number });
		return row.download.chapterId;
	}

	const wakeLockStatusText = $derived.by(() => {
		if (!downloadService.wakeLockSupported || downloadService.wakeLockState === 'unsupported') {
			return m.dl_wakelock_unsupported();
		}
		return downloadService.wakeLockState === 'active'
			? m.dl_wakelock_active()
			: m.dl_wakelock_inactive();
	});
</script>

<svelte:head>
	<title>{m.downloads_title()} · {m.app_name()}</title>
</svelte:head>

<div class="flex flex-wrap items-center justify-between gap-2">
	<h1 class="text-2xl font-semibold">{m.downloads_title()}</h1>
	{#if rows.value.length > 0}
		<div class="flex flex-wrap gap-2">
			<Button variant="secondary" onclick={() => engine.pauseAll()}>{m.dl_pause_all()}</Button>
			<Button variant="secondary" onclick={() => void engine.resumeAll()}>
				{m.dl_resume_all()}
			</Button>
		</div>
	{/if}
</div>

<Notice tone="info">{m.dl_foreground_hint()}</Notice>

{#each downloadService.status.halts as reason (reason)}
	<Notice tone={reason === 'quota' || reason === 'auth' ? 'error' : 'warning'}>
		{haltLabel(reason)}
	</Notice>
{/each}

<section
	class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
>
	<label class="flex min-h-touch items-center gap-3">
		<input
			type="checkbox"
			class="size-6 accent-primary"
			checked={downloadService.wakeLockEnabled}
			onchange={(event) => void downloadService.setWakeLockEnabled(event.currentTarget.checked)}
		/>
		<span>{m.dl_wakelock_label()}</span>
	</label>
	<span class="text-sm text-muted-foreground">{wakeLockStatusText}</span>
</section>

{#if rows.value.length === 0}
	<p class="text-muted-foreground">{m.dl_queue_empty()}</p>
{:else}
	<ul class="divide-y divide-border rounded-lg border border-border bg-card">
		{#each rows.value as row (row.download.chapterId)}
			{@const d = row.download}
			{@const ratio = d.unitsTotal > 0 ? Math.min(1, d.unitsDone / d.unitsTotal) : 0}
			<li class="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
				<div class="flex min-w-0 flex-1 flex-col gap-1">
					<div class="flex flex-wrap items-center gap-2">
						<a
							href={d.kind === 'epub'
								? resolve('/book/[chapterId]', { chapterId: d.chapterId })
								: resolve('/reader/[id]', { id: d.chapterId })}
							class="font-medium text-foreground no-underline hover:underline"
						>
							{row.series?.name ? `${row.series.name} · ${chapterTitle(row)}` : chapterTitle(row)}
						</a>
						<DownloadBadge download={d} />
						<span class="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">
							{originLabel(d.origin)}
						</span>
					</div>
					<div class="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
						<span>{d.unitsDone} / {d.unitsTotal}</span>
						<span>{formatBytes(d.bytes)}</span>
					</div>
					{#if d.state === 'running' || d.state === 'paused' || d.state === 'queued'}
						<div class="max-w-xs">
							<ProgressBar
								progress={{
									read: d.unitsDone,
									total: d.unitsTotal,
									fraction: ratio,
									state: ratio >= 1 ? 'read' : ratio > 0 ? 'reading' : 'unread'
								}}
							/>
						</div>
					{/if}
				</div>

				<div class="flex flex-wrap gap-1">
					{#if d.state === 'running' || d.state === 'queued'}
						<Button variant="ghost" onclick={() => void engine.pause(d.chapterId)}>
							{m.dl_pause()}
						</Button>
						<Button variant="ghost" onclick={() => void engine.cancel(d.chapterId)}>
							{m.dl_cancel()}
						</Button>
					{:else if d.state === 'paused'}
						<Button variant="secondary" onclick={() => void engine.resume(d.chapterId)}>
							{m.dl_resume()}
						</Button>
						<Button variant="ghost" onclick={() => void engine.cancel(d.chapterId)}>
							{m.dl_cancel()}
						</Button>
					{:else if d.state === 'error'}
						<Button variant="secondary" onclick={() => void engine.retry(d.chapterId)}>
							{m.dl_retry()}
						</Button>
						<Button variant="ghost" onclick={() => void engine.remove(d.chapterId)}>
							{m.dl_remove()}
						</Button>
					{:else if d.state === 'complete'}
						<Button variant="ghost" onclick={() => void engine.remove(d.chapterId)}>
							{m.dl_remove()}
						</Button>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}
