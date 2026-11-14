<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { online } from '#lib/app/online.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SyncIndicator from '#lib/sync/SyncIndicator.svelte';

	type NavRoute =
		| '/(app)'
		| '/(app)/library'
		| '/(app)/lists'
		| '/(app)/collections'
		| '/(app)/search'
		| '/(app)/downloads'
		| '/(app)/settings';

	const items: { route: NavRoute; match: (path: string) => boolean; label: () => string }[] = [
		{ route: '/(app)', match: (p) => p === '/', label: () => m.nav_home() },
		{
			route: '/(app)/library',
			match: (p) => p.startsWith('/library') || p.startsWith('/series'),
			label: () => m.nav_library()
		},
		{ route: '/(app)/lists', match: (p) => p.startsWith('/lists'), label: () => m.nav_lists() },
		{
			route: '/(app)/collections',
			match: (p) => p.startsWith('/collections') || p.startsWith('/want-to-read'),
			label: () => m.nav_collections()
		},
		{ route: '/(app)/search', match: (p) => p.startsWith('/search'), label: () => m.nav_search() },
		{
			route: '/(app)/downloads',
			match: (p) => p.startsWith('/downloads'),
			label: () => m.nav_downloads()
		},
		{
			route: '/(app)/settings',
			match: (p) =>
				p.startsWith('/settings') ||
				p.startsWith('/diagnostics') ||
				p.startsWith('/flight-check') ||
				p.startsWith('/trip'),
			label: () => m.nav_settings()
		}
	];
</script>

<header class="border-b border-border bg-card">
	<div class="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
		<a href={resolve('/(app)')} class="px-1 text-lg font-semibold text-foreground no-underline">
			{m.app_name()}
		</a>
		<nav aria-label={m.nav_main_label()} class="flex flex-1 flex-wrap gap-1">
			{#each items as item (item.route)}
				<a
					href={resolve(item.route)}
					aria-current={item.match(page.url.pathname) ? 'page' : undefined}
					class="inline-flex min-h-touch items-center rounded-lg px-3 text-base font-medium text-foreground no-underline hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
				>
					{item.label()}
				</a>
			{/each}
		</nav>
		<SyncIndicator />
		{#if !online.online}
			<span
				class="rounded-full bg-warning px-3 py-1 text-sm font-medium text-warning-foreground"
				role="status"
			>
				{m.offline_badge()}
			</span>
		{/if}
	</div>
</header>
