<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { appUpdate } from '#lib/pwa/update.svelte.ts';
	import './layout.css';

	let { children } = $props();

	onMount(() => {
		void appUpdate.init();
	});
</script>

<header>
	<a href={resolve('/')}>PageFliqqer</a>
	<nav>
		<a href={resolve('/items/[id]', { id: '1' })}>Route 1</a>
		<a href={resolve('/items/[id]', { id: '42' })}>Route 42</a>
		<a href={resolve('/spike/platform')}>T-006</a>
		<a href={resolve('/spike/opfs')}>T-007</a>
	</nav>
</header>

{#if appUpdate.waiting}
	<div class="update" role="status">
		<span>Neue Version verfügbar.</span>
		<button onclick={() => appUpdate.apply()}>Jetzt aktualisieren</button>
	</div>
{/if}

<main>
	{@render children()}
</main>
