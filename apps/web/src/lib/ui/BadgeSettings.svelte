<script lang="ts">
	// Einstellung "Zähler am App-Symbol" (T-612, FR-617): erklärt, wofür die Mitteilungs-Erlaubnis gebraucht
	// wird, und fragt sie erst auf Knopfdruck an. Ohne Unterstützung des Geräts erscheint nur ein Hinweis.
	import { onMount } from 'svelte';
	import { appBadge } from '#lib/app/badge.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './Button.svelte';
	import Notice from './Notice.svelte';

	onMount(() => {
		void appBadge.load();
	});
</script>

<section class="flex flex-col gap-3" aria-labelledby="badge-heading" data-testid="badge-settings">
	<h2 id="badge-heading" class="text-lg font-semibold">{m.badge_title()}</h2>
	<p class="text-sm text-muted-foreground">{m.badge_explain()}</p>

	{#if appBadge.state === 'unsupported'}
		<Notice tone="info">{m.badge_unsupported()}</Notice>
	{:else}
		<div class="flex flex-wrap items-center gap-2">
			{#if appBadge.state === 'on'}
				<span role="status" class="text-muted-foreground">{m.badge_on()}</span>
				<Button variant="secondary" onclick={() => appBadge.disable()}>{m.badge_disable()}</Button>
			{:else}
				<Button variant="secondary" data-testid="badge-enable" onclick={() => appBadge.enable()}>
					{m.badge_enable()}
				</Button>
			{/if}
		</div>
		{#if appBadge.state === 'denied'}
			<Notice tone="warning">{m.badge_denied()}</Notice>
		{/if}
	{/if}
</section>
