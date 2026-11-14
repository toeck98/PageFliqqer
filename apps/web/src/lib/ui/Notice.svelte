<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		tone?: 'info' | 'warning' | 'error';
		/** 'status' meldet höflich, 'alert' unterbricht (Fehler). */
		role?: 'status' | 'alert';
		children: Snippet;
		actions?: Snippet;
	}

	let { tone = 'info', role = 'status', children, actions }: Props = $props();

	const tones = {
		info: 'bg-accent text-accent-foreground',
		warning: 'bg-warning text-warning-foreground',
		error: 'bg-destructive text-destructive-foreground'
	} as const;
</script>

<div {role} class="flex flex-wrap items-center gap-3 rounded-lg px-4 py-3 {tones[tone]}">
	<div class="min-w-0 flex-1">{@render children()}</div>
	{#if actions}
		<div class="flex flex-wrap gap-2">{@render actions()}</div>
	{/if}
</div>
