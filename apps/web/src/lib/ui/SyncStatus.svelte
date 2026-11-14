<script lang="ts">
	import type { SyncState } from '#lib/library/sync.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Button from './Button.svelte';
	import Notice from './Notice.svelte';

	interface Props {
		sync: SyncState;
		/** Es gibt schon lokale Daten (Hinweistext passt sich an). */
		hasLocalData?: boolean;
	}

	let { sync, hasLocalData = true }: Props = $props();
</script>

{#if sync.syncing}
	<p role="status" class="text-sm text-muted-foreground">{m.sync_syncing()}</p>
{:else if sync.offline}
	<Notice tone="warning">{hasLocalData ? m.sync_offline_local() : m.sync_offline_empty()}</Notice>
{:else if sync.failed}
	<Notice tone="error" role="alert">
		{m.sync_error()}
		{#snippet actions()}
			<Button variant="secondary" onclick={() => sync.retry()}>{m.retry()}</Button>
		{/snippet}
	</Notice>
{/if}
