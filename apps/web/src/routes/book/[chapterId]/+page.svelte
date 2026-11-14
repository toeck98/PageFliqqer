<script lang="ts">
	import { page } from '$app/state';
	import EpubViewer from '#lib/epub/EpubViewer.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.reader_title()} · {m.app_name()}</title>
</svelte:head>

<main id="main">
	<EpubViewer chapterKey={page.params.chapterId ?? ''} search={page.url.searchParams} />
</main>
