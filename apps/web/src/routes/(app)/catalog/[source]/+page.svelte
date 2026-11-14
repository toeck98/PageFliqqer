<script lang="ts">
	// Katalog einer OPDS-Quelle (T-905, FR-902, FR-903): Navigation entlang der Feeds, Nachladen über rel=next,
	// Cover per fetch mit Zugangsdaten, besuchte Seiten offline aus dem Zwischenspeicher, Suche über OpenSearch.
	// Lange Listen: Einträge außerhalb des Bildschirms rendert der Browser nicht (content-visibility).
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import DownloadButton from '#lib/downloads/DownloadButton.svelte';
	import {
		appendFeed,
		safeFeedUrl,
		type CatalogEntry,
		type CatalogFeed
	} from '#lib/opds/catalog.ts';
	import OpdsCover from '#lib/opds/OpdsCover.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { OfflineError, UnauthorizedError, isAbortError } from '#lib/sources/errors.ts';
	import type { OpdsSource } from '#lib/sources/opds.ts';
	import { unitKeys } from '#lib/sources/opds-pages.ts';
	import { registry } from '#lib/sources/registry.ts';
	import Button from '#lib/ui/Button.svelte';
	import LinkButton from '#lib/ui/LinkButton.svelte';
	import Notice from '#lib/ui/Notice.svelte';

	type Failure = 'offline' | 'unauthorized' | 'failed' | 'search-offline' | 'search-failed';

	const sourceId = $derived(page.params.source ?? '');
	const source = $derived.by<OpdsSource | undefined>(() => {
		if (!registry.has(sourceId)) return undefined;
		const found = registry.get(sourceId);
		return found.kind === 'opds' ? (found as OpdsSource) : undefined;
	});
	const searchParams = $derived(new URLSearchParams(page.url.search));
	const feedUrl = $derived(source ? safeFeedUrl(source.proxyPrefix, searchParams.get('u')) : '');
	const query = $derived((searchParams.get('q') ?? '').trim());

	let feed = $state.raw<CatalogFeed>();
	let status = $state<'loading' | 'ready' | 'error'>('loading');
	let failure = $state<Failure>('failed');
	let fromCache = $state(false);
	let loadingMore = $state(false);
	/** Adresse der OpenSearch-Beschreibung; null: die Quelle bietet keine Suche (FR-903). */
	let searchUrl = $state<string | null>(null);
	let searchText = $state('');
	let sentinel = $state<HTMLElement>();
	let retry = $state(0);

	function failureOf(error: unknown, kind: 'load' | 'search'): Failure {
		if (error instanceof UnauthorizedError) return 'unauthorized';
		if (error instanceof OfflineError) return kind === 'search' ? 'search-offline' : 'offline';
		return kind === 'search' ? 'search-failed' : 'failed';
	}

	// Feed (oder Suchergebnis) laden, sobald sich Quelle, Adresse oder Suchbegriff ändern.
	$effect(() => {
		const current = source;
		const url = feedUrl;
		const text = query;
		void online.browserOnline;
		void page.url.href;
		void retry;
		if (!current) return;
		const controller = new AbortController();
		const { signal } = controller;
		status = 'loading';
		feed = undefined;
		void (async () => {
			try {
				if (text) {
					// Die Suche braucht die Beschreibung aus dem Startkatalog (ohne Netz aus dem Zwischenspeicher).
					const start = await current.catalog.load(current.catalog.start(), { signal });
					searchUrl = start.feed.searchUrl;
					if (!searchUrl) {
						feed = start.feed;
						fromCache = start.fromCache;
						status = 'ready';
						return;
					}
					const result = await current.catalog.search(searchUrl, text, { signal });
					feed = result.feed;
					fromCache = result.fromCache;
				} else {
					const result = await current.catalog.load(url, { signal });
					feed = result.feed;
					fromCache = result.fromCache;
					searchUrl = result.feed.searchUrl ?? searchUrl;
				}
				status = 'ready';
			} catch (error) {
				if (signal.aborted || isAbortError(error)) return;
				failure = failureOf(error, text ? 'search' : 'load');
				status = 'error';
			}
		})();
		return () => controller.abort();
	});

	async function loadMore(): Promise<void> {
		const current = source;
		const base = feed;
		if (!current || !base?.nextUrl || loadingMore) return;
		loadingMore = true;
		try {
			const more = await current.catalog.load(base.nextUrl, { orderBase: base.entries.length });
			// Die Seite wurde inzwischen gewechselt: das Ergebnis gehört nicht mehr hierher.
			if (feed === base) feed = appendFeed(base, more.feed);
		} catch {
			// Fehler beim Nachladen: der Knopf bleibt, ein neuer Versuch ist möglich.
		} finally {
			loadingMore = false;
		}
	}

	// Nachladen, sobald das Listenende in die Nähe kommt.
	$effect(() => {
		const node = sentinel;
		if (!node || typeof IntersectionObserver === 'undefined') return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) void loadMore();
			},
			{ rootMargin: '400px' }
		);
		observer.observe(node);
		return () => observer.disconnect();
	});

	function catalogHref(params: Record<string, string>): string {
		const qs = new URLSearchParams(params).toString();
		return qs
			? resolve(`/(app)/catalog/[source]?${qs}`, { source: sourceId })
			: resolve('/(app)/catalog/[source]', { source: sourceId });
	}

	function submitSearch(event: SubmitEvent): void {
		event.preventDefault();
		const text = searchText.trim();
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- catalogHref ruft resolve() auf
		void goto(catalogHref(text ? { q: text } : {}));
	}

	const unitKeyOf = (entry: CatalogEntry): string | undefined =>
		source && entry.stream && feed
			? unitKeys(source.id, source.flavor, entry.stream, feed.url).key
			: undefined;

	const resumePage = (entry: CatalogEntry): number | null => {
		const lastRead = entry.stream?.lastRead;
		return lastRead === null || lastRead === undefined ? null : lastRead + 1;
	};

	const coverLoader = (entry: CatalogEntry) => {
		const url = entry.coverUrl;
		const current = source;
		return url && current
			? (signal: AbortSignal) => current.catalog.image(url, { signal })
			: undefined;
	};

	const failureText = $derived.by(() => {
		switch (failure) {
			case 'offline':
				return m.catalog_error_offline();
			case 'unauthorized':
				return m.catalog_error_unauthorized();
			case 'search-offline':
				return m.catalog_search_offline();
			case 'search-failed':
				return m.catalog_search_failed();
			default:
				return m.catalog_error();
		}
	});
</script>

<svelte:head>
	<title>{source?.name ?? m.catalog_title()} · {m.app_name()}</title>
</svelte:head>

{#if !source}
	<h1 class="text-2xl font-semibold">{m.catalog_title()}</h1>
	<Notice tone="warning">{m.catalog_not_found()}</Notice>
	<div>
		<LinkButton href={resolve('/(app)/settings/sources')}>{m.catalog_sources_manage()}</LinkButton>
	</div>
{:else}
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h1 class="text-2xl font-semibold">
			{source.name}{#if feed && feed.title && feed.url !== source.catalog.start()}
				<span class="font-normal text-muted-foreground"> · {feed.title}</span>
			{/if}
		</h1>
		{#if feedUrl !== source.catalog.start() || query}
			<LinkButton href={catalogHref({})} variant="secondary">{m.catalog_back()}</LinkButton>
		{/if}
	</div>

	{#if searchUrl}
		<form class="flex flex-wrap items-end gap-2" role="search" onsubmit={submitSearch}>
			<label class="flex min-w-0 flex-1 flex-col gap-1">
				<span class="text-sm font-medium">{m.catalog_search_label()}</span>
				<input
					type="search"
					name="q"
					value={query}
					oninput={(event) => (searchText = event.currentTarget.value)}
					class="min-h-touch rounded-md border border-border bg-card px-3 text-foreground"
				/>
			</label>
			<Button type="submit" disabled={!online.online}>{m.catalog_search_submit()}</Button>
		</form>
	{/if}

	{#if query}
		<p class="text-muted-foreground">{m.catalog_search_results({ query })}</p>
	{/if}

	{#if fromCache}
		<Notice tone="warning">{m.catalog_cached_notice()}</Notice>
	{/if}

	{#if status === 'loading'}
		<p class="text-muted-foreground" role="status">{m.catalog_loading()}</p>
	{:else if status === 'error'}
		<Notice tone="error" role="alert">
			{failureText}
			{#snippet actions()}
				<Button variant="secondary" onclick={() => retry++}>{m.retry()}</Button>
			{/snippet}
		</Notice>
	{:else if feed}
		{#if feed.entries.length === 0}
			<p class="text-muted-foreground">{m.catalog_empty()}</p>
		{/if}

		<ul class="flex flex-col gap-3">
			{#each feed.entries as entry, index (`${index}:${entry.id}`)}
				{@const key = unitKeyOf(entry)}
				{@const resume = resumePage(entry)}
				<li
					class="flex gap-3 rounded-xl border border-border bg-card p-3"
					data-entry-kind={entry.kind}
				>
					<div class="w-20 shrink-0">
						<OpdsCover
							load={coverLoader(entry)}
							alt={m.catalog_cover_alt({ title: entry.title })}
						/>
					</div>
					<div class="flex min-w-0 flex-1 flex-col gap-1">
						<h2 class="text-base font-semibold">{entry.title}</h2>
						{#if entry.authors.length > 0}
							<p class="text-sm text-muted-foreground">{entry.authors.join(', ')}</p>
						{/if}
						{#if entry.stream}
							<p class="text-sm text-muted-foreground">
								{m.catalog_pages({ count: entry.stream.count })}{#if resume !== null && resume > 0}
									· {m.catalog_resume_page({ page: resume })}{/if}
							</p>
						{/if}
						{#if entry.summary && entry.kind !== 'navigation'}
							<p class="line-clamp-2 text-sm text-muted-foreground">{entry.summary}</p>
						{/if}

						<div class="mt-1 flex flex-wrap items-center gap-2">
							{#if entry.kind === 'navigation' && entry.navUrl}
								<LinkButton href={catalogHref({ u: entry.navUrl })}>{m.catalog_open()}</LinkButton>
							{:else if entry.kind === 'readable' && key}
								<LinkButton href={resolve('/reader/[id]', { id: key })}
									>{m.catalog_read()}</LinkButton
								>
								<DownloadButton kind="chapter" targetKey={key} />
							{:else if entry.unreachable && entry.unreachable !== 'invalid'}
								<span class="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
									{m.catalog_unreachable()}
								</span>
							{:else if entry.kind === 'file-only'}
								<span class="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
									{m.catalog_unreadable()}
								</span>
							{:else}
								<span class="text-sm text-muted-foreground">{m.catalog_info_only()}</span>
							{/if}
						</div>
					</div>
				</li>
			{/each}
		</ul>

		{#if feed.nextUrl}
			<div bind:this={sentinel} class="flex justify-center py-2">
				<Button variant="secondary" disabled={loadingMore || !online.online} onclick={loadMore}>
					{loadingMore ? m.catalog_loading_more() : m.catalog_load_more()}
				</Button>
			</div>
		{/if}
	{/if}
{/if}
