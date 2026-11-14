<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import LinkButton from '#lib/ui/LinkButton.svelte';
</script>

<svelte:head>
	<title>{m.not_found_title()} · {m.app_name()}</title>
</svelte:head>

<main id="main" class="mx-auto flex max-w-xl flex-col items-start gap-4 px-4 py-10">
	<h1 class="text-2xl font-semibold">{m.not_found_title()}</h1>
	<p class="text-muted-foreground">{m.not_found_text()}</p>
	<LinkButton href={resolve('/(app)')} variant="primary">{m.go_home()}</LinkButton>
</main>
