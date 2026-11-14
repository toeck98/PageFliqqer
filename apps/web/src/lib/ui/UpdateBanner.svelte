<script lang="ts">
	import { appUpdate } from '#lib/app/update.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './Button.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import Notice from './Notice.svelte';

	let confirmOpen = $state(false);

	async function onApply() {
		// Ein Update unterbricht keinen laufenden Download ohne Rückfrage (FR-701).
		if ((await appUpdate.decide()) === 'apply') appUpdate.apply();
		else confirmOpen = true;
	}
</script>

{#if appUpdate.available}
	<Notice tone="info">
		{m.update_available()}
		{#snippet actions()}
			<Button onclick={onApply}>{m.update_apply()}</Button>
		{/snippet}
	</Notice>
{/if}

<ConfirmDialog
	bind:open={confirmOpen}
	title={m.update_apply()}
	description={m.update_confirm_downloads()}
	confirmLabel={m.update_apply()}
	onconfirm={() => appUpdate.apply()}
/>
