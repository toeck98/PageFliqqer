<script lang="ts">
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { activeSource } from '#lib/library/context.ts';
	import {
		MIN_QUERY_LENGTH,
		SEARCH_DEBOUNCE_MS,
		normalizeQuery,
		searchSeries,
		type SearchResults
	} from '#lib/library/search.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import CoverImage from '#lib/ui/CoverImage.svelte';
	import FormatBadge from '#lib/ui/FormatBadge.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	let input = $state('');
	/** Die entprellte Anfrage; nur sie löst eine Suche aus. */
	let query = $state('');
	let results = $state<SearchResults | undefined>(undefined);
	let searching = $state(false);

	// Entprellung: erst nach einer Pause in der Eingabe wird gesucht (FR-105).
	$effect(() => {
		const value = input;
		const timer = setTimeout(() => (query = normalizeQuery(value)), SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		const q = query;
		const canFetch = online.browserOnline;
		if (q.length < MIN_QUERY_LENGTH) {
			results = undefined;
			searching = false;
			return;
		}
		const controller = new AbortController();
		searching = true;
		searchSeries(
			{
				source: activeSource(),
				repos: getRepos(),
				canFetch,
				report: (ok) => online.report(ok ? 'request-ok' : 'request-failed')
			},
			q,
			controller.signal
		)
			.then((found) => {
				if (controller.signal.aborted) return;
				results = found;
				searching = false;
			})
			.catch(() => {
				if (!controller.signal.aborted) searching = false;
			});
		return () => controller.abort();
	});
</script>

<svelte:head>
	<title>{m.nav_search()} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{m.nav_search()}</h1>

<div role="search" class="flex flex-col gap-2">
	<label for="search-input" class="font-medium">{m.search_label()}</label>
	<input
		id="search-input"
		type="search"
		bind:value={input}
		placeholder={m.search_placeholder()}
		autocomplete="off"
		autocapitalize="off"
		spellcheck="false"
		class="min-h-touch w-full rounded-lg border border-border bg-card px-3 text-base text-foreground"
	/>
</div>

{#if results?.origin === 'local'}
	<Notice tone="info">{m.search_local_hint()}</Notice>
{/if}

{#if searching}
	<p role="status" class="text-sm text-muted-foreground">{m.sync_syncing()}</p>
{:else if results && results.items.length === 0}
	<p role="status" class="text-muted-foreground">{m.search_no_results()}</p>
{/if}

{#if results && results.items.length > 0}
	<ul class="divide-y divide-border">
		{#each results.items as item (item.seriesKey)}
			<li>
				<a
					href={resolve('/(app)/series/[id]', { id: item.seriesKey })}
					class="flex min-h-touch items-center gap-3 px-2 py-2 text-foreground no-underline hover:bg-muted"
				>
					<div class="w-12 shrink-0">
						<CoverImage cover={{ art: 'series', key: item.seriesKey }} alt="" />
					</div>
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-2 font-medium">
							{item.name}
							<FormatBadge format={item.format} />
						</div>
						{#if item.libraryName}
							<div class="text-sm text-muted-foreground">{item.libraryName}</div>
						{/if}
					</div>
				</a>
			</li>
		{/each}
	</ul>
{/if}
