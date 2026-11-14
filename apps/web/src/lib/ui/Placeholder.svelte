<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';

	interface Props {
		title: string;
		/** Zusätzliche Angabe, z. B. die Kennung aus der Adresse. */
		detail?: string;
	}

	let { title, detail }: Props = $props();
</script>

<svelte:head>
	<title>{title} · {m.app_name()}</title>
</svelte:head>

<h1 class="text-2xl font-semibold">{title}</h1>
{#if detail}
	<p class="font-mono text-sm text-muted-foreground">{detail}</p>
{/if}
<p class="text-muted-foreground">{m.placeholder_later()}</p>
