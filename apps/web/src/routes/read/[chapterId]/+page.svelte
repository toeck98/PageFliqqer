<script lang="ts">
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import ReaderView from '#lib/reader/ReaderView.svelte';
</script>

<svelte:head>
	<title>{m.reader_title()} · {m.app_name()}</title>
</svelte:head>

<!-- Dieselbe Reader-Ansicht wie unter /reader/[id]; die Adresse /read/[chapterId] nennt T-204. -->
<main id="main">
	<ReaderView chapterKey={page.params.chapterId ?? ''} search={page.url.searchParams} />
</main>
