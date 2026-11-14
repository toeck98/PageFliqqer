<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import ReaderView from '#lib/reader/ReaderView.svelte';
</script>

<svelte:head>
	<title>{m.reader_title()} · {m.app_name()}</title>
</svelte:head>

<!-- Der Reader hat bewusst keine Navigationsleiste (Vollbild, ab P2). -->
<main id="main">
	<ReaderView chapterKey={page.params.id ?? ''} search={page.url.searchParams} />
</main>
