<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import Placeholder from '#lib/ui/Placeholder.svelte';
</script>

<!-- Der Reader hat bewusst keine Navigationsleiste (Vollbild, ab P2). -->
<main id="main" class="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-6">
	<Placeholder title={m.reader_title()} detail={page.params.id} />
	<a href={resolve('/(app)')}>{m.back()}</a>
</main>
