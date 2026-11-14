<script lang="ts">
	// Reisemodus (T-610, FR-615): Der Nutzer gibt die Dauer der Reise an, die App schlägt aus "Weiterlesen",
	// den Leselisten und den Download-Regeln vor, was sie herunterlädt, passend zu Lesetempo und freiem
	// Speicher. Einträge lassen sich ab- und hinzuwählen. Mit einem Tipp wird alles vorbereitet; danach
	// läuft der Flug-Check automatisch.
	import { SvelteSet } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { getDownloadEngine } from '#lib/downloads/service.svelte.ts';
	import { formatBytes, freeStorageBytes } from '#lib/downloads/space.ts';
	import {
		MAX_TRIP_HOURS,
		MIN_TRIP_HOURS,
		chaptersToDownload,
		clampHours,
		planTrip,
		summarizeTrip,
		type TripItem,
		type TripPlan,
		type TripSkip
	} from '#lib/downloads/trip-plan.ts';
	import {
		loadTripCandidates,
		loadTripEnvironment,
		refreshForTrip,
		type TripEnvironment,
		type TripSourceDeps
	} from '#lib/downloads/trip-sources.ts';
	import { activeSource, syncDeps } from '#lib/library/context.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import { liveState } from '#lib/storage/live.svelte.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import Button from '#lib/ui/Button.svelte';
	import Notice from '#lib/ui/Notice.svelte';
	import ProgressBar from '#lib/ui/ProgressBar.svelte';

	const repos = getRepos();
	const PRESETS = [2, 4, 8, 12];

	let hours = $state(4);
	let plan = $state.raw<TripPlan>();
	let env = $state.raw<TripEnvironment>();
	const selected = new SvelteSet<ContentKey>();
	let loading = $state(false);
	let preparing = $state(false);
	let failure = $state(false);
	/** Kapitel, die für die Reise geladen werden (Fortschrittsanzeige). */
	let tripKeys = $state<ContentKey[]>([]);

	const downloads = liveState(() => repos.downloads.list(), []);

	const summary = $derived(
		plan && env
			? summarizeTrip(plan.items, selected, {
					hours,
					pagesPerHour: env.pagesPerHour,
					freeBytes: env.freeBytes,
					budgetRemainingBytes: env.budgetRemainingBytes
				})
			: undefined
	);

	function sourceDeps(): TripSourceDeps {
		const sync = syncDeps();
		return { repos, sync, isOnline: () => online.online, freeBytes: () => freeStorageBytes() };
	}

	async function suggest(): Promise<void> {
		loading = true;
		failure = false;
		try {
			const deps = sourceDeps();
			await refreshForTrip(deps);
			const source = activeSource();
			const [candidates, environment] = await Promise.all([
				loadTripCandidates(deps, {
					refineSize:
						source && online.online ? (key) => source.estimateSize('chapter', key) : undefined
				}),
				loadTripEnvironment(deps)
			]);
			env = environment;
			plan = planTrip({
				hours: clampHours(hours),
				pagesPerHour: environment.pagesPerHour,
				candidates,
				freeBytes: environment.freeBytes,
				budgetRemainingBytes: environment.budgetRemainingBytes
			});
			selected.clear();
			for (const item of plan.items) if (item.selected) selected.add(item.chapterKey);
		} catch {
			failure = true;
		} finally {
			loading = false;
		}
	}

	function toggle(key: ContentKey, on: boolean): void {
		if (on) selected.add(key);
		else selected.delete(key);
	}

	const skipText = (skip: TripSkip | undefined): string =>
		skip === 'space'
			? m.trip_skip_space()
			: skip === 'budget'
				? m.trip_skip_budget()
				: skip === 'enough'
					? m.trip_skip_enough()
					: '';

	const itemTitle = (item: TripItem): string =>
		item.title ||
		(item.number ? m.series_chapter({ number: item.number }) : m.series_chapter_unnamed());

	// ---- Vorbereiten --------------------------------------------------------------------------

	/** Reiht alles Gewählte mit Herkunft 'trip' ein; danach beobachtet die Seite den Fortschritt. */
	async function prepare(): Promise<void> {
		if (!plan) return;
		const keys = chaptersToDownload(plan.items, selected);
		preparing = true;
		tripKeys = keys;
		if (keys.length > 0) {
			await getDownloadEngine().enqueueMany(keys, { origin: 'trip' });
		}
	}

	const tripRecords = $derived(
		tripKeys.map((key) => downloads.value.find((d) => d.chapterId === key))
	);
	const tripDone = $derived(tripRecords.filter((record) => record?.state === 'complete').length);
	const tripFailed = $derived(tripRecords.filter((record) => record?.state === 'error').length);
	const tripFraction = $derived(tripKeys.length === 0 ? 1 : tripDone / tripKeys.length);
	const tripFinished = $derived(
		preparing && downloads.ready && tripDone + tripFailed >= tripKeys.length
	);

	// Nach dem Herunterladen läuft der Flug-Check automatisch (FR-615).
	let navigated = false;
	$effect(() => {
		if (tripFinished && !navigated) {
			navigated = true;
			void goto(resolve('/(app)/flight-check'));
		}
	});

	const hoursText = (value: number) =>
		new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
</script>

<svelte:head>
	<title>{m.trip_title()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.trip_title()}</h1>
<p class="text-muted-foreground">{m.trip_intro()}</p>

{#if !online.online}
	<Notice tone="warning">{m.trip_offline()}</Notice>
{/if}

<section aria-labelledby="trip-duration" class="flex flex-col gap-3">
	<h2 id="trip-duration" class="text-lg font-semibold">{m.trip_duration()}</h2>
	<div class="flex flex-wrap items-center gap-2">
		{#each PRESETS as preset (preset)}
			<Button
				variant={hours === preset ? 'primary' : 'secondary'}
				aria-pressed={hours === preset}
				onclick={() => (hours = preset)}
			>
				{m.trip_hours({ hours: preset })}
			</Button>
		{/each}
		<label class="flex items-center gap-2">
			<span class="sr-only">{m.trip_duration()}</span>
			<input
				type="number"
				data-testid="trip-hours"
				inputmode="decimal"
				min={MIN_TRIP_HOURS}
				max={MAX_TRIP_HOURS}
				step="0.5"
				class="min-h-touch w-24 rounded-lg border border-border bg-background px-3"
				bind:value={hours}
			/>
			<span>{m.trip_hours_unit()}</span>
		</label>
	</div>
	<div>
		<Button variant="primary" disabled={loading || preparing} onclick={suggest}>
			{loading ? m.loading() : m.trip_suggest()}
		</Button>
	</div>
</section>

{#if failure}
	<Notice tone="error" role="alert">{m.trip_failed()}</Notice>
{/if}

{#if plan && env && summary}
	<section aria-labelledby="trip-plan" class="flex flex-col gap-3">
		<h2 id="trip-plan" class="text-lg font-semibold">{m.trip_plan()}</h2>
		<p class="text-sm text-muted-foreground" data-testid="trip-pace">
			{env.paceMeasured
				? m.trip_pace_measured({ pages: env.pagesPerHour })
				: m.trip_pace_default({ pages: env.pagesPerHour })}
		</p>

		{#if plan.items.length === 0}
			<p class="text-muted-foreground" data-testid="trip-empty">{m.trip_empty()}</p>
		{:else}
			<ul class="flex flex-col divide-y divide-border rounded-lg border border-border">
				{#each plan.items as item (item.chapterKey)}
					<li>
						<label class="flex min-h-touch items-center gap-3 px-3 py-2">
							<input
								type="checkbox"
								data-testid="trip-item"
								class="size-6 shrink-0 accent-primary"
								checked={selected.has(item.chapterKey)}
								disabled={preparing}
								onchange={(event) => toggle(item.chapterKey, event.currentTarget.checked)}
							/>
							<span class="min-w-0 flex-1">
								<span class="block font-medium">{itemTitle(item)}</span>
								<span class="block truncate text-sm text-muted-foreground">
									{item.seriesName}
									· {m.series_pages({ count: item.unreadPages })}
								</span>
								{#if !selected.has(item.chapterKey) && item.skipped}
									<span class="block text-sm text-muted-foreground">{skipText(item.skipped)}</span>
								{/if}
							</span>
							<span class="shrink-0 text-right text-sm">
								{#if item.local}
									<span class="rounded-full bg-accent px-2 py-0.5 text-accent-foreground">
										{m.trip_local()}
									</span>
								{:else}
									{formatBytes(item.estimatedBytes)}
								{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
		{/if}

		<div
			class="flex flex-col gap-1 rounded-lg border border-border bg-card p-4"
			data-testid="trip-summary"
		>
			<p>
				{m.trip_summary({
					chapters: summary.chapters,
					hours: hoursText(summary.hours),
					size: formatBytes(summary.bytes)
				})}
			</p>
			<p class="text-sm text-muted-foreground">
				{summary.availableBytes === null
					? m.trip_space_unknown()
					: m.trip_space({
							size: formatBytes(summary.bytes),
							available: formatBytes(summary.availableBytes)
						})}
			</p>
			{#if !summary.fits}
				<p role="alert" class="text-sm font-medium text-destructive">
					{m.trip_too_big({ size: formatBytes(summary.shortBy) })}
				</p>
			{/if}
			{#if !summary.coversTrip && summary.chapters > 0}
				<p class="text-sm text-muted-foreground">{m.trip_short({ hours: hoursText(hours) })}</p>
			{/if}
		</div>

		<div class="flex flex-wrap items-center gap-2">
			<Button
				variant="primary"
				data-testid="trip-prepare"
				disabled={preparing || !online.online || summary.chapters === 0 || !summary.fits}
				onclick={prepare}
			>
				{m.trip_prepare()}
			</Button>
		</div>

		{#if preparing}
			<div class="flex flex-col gap-2" role="status" data-testid="trip-progress">
				<ProgressBar
					progress={{
						read: tripDone,
						total: tripKeys.length,
						fraction: tripFraction,
						state: tripFinished ? 'read' : 'reading'
					}}
					showText
				/>
				<p class="text-sm text-muted-foreground">
					{tripFinished
						? m.trip_done()
						: m.trip_progress({ done: tripDone, total: tripKeys.length })}
				</p>
				{#if tripFailed > 0}
					<p class="text-sm text-destructive">{m.trip_failed_count({ count: tripFailed })}</p>
				{/if}
			</div>
		{/if}
	</section>
{/if}

<p class="text-sm">
	<a href={resolve('/(app)/flight-check')}>{m.settings_flight_check_link()}</a>
</p>
