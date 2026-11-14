<script lang="ts">
	// Kontextmenü zum Markieren als gelesen oder ungelesen (T-606, FR-611) für Kapitel, Band und Serie.
	// Die Markierung wirkt sofort lokal und geht über die Outbox an die Quelle, auch ohne Netz (mark-read.ts).
	import { DropdownMenu } from 'bits-ui';
	import { online } from '#lib/app/online.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { ContentKey } from '#lib/sources/keys.ts';
	import type { MarkReadScope } from '#lib/sources/types.ts';
	import { getRepos } from '#lib/storage/repos/index.ts';
	import { syncService } from '#lib/sync/service.svelte.ts';
	import { buttonClass } from '#lib/ui/button.ts';
	import { markRead } from './mark-read.ts';

	interface Props {
		scope: MarkReadScope;
		/** Schlüssel des Kapitels, Bandes oder der Serie, je nach `scope`. */
		targetKey: ContentKey;
		seriesKey: ContentKey;
		/** Name des Ziels für den zugänglichen Namen des Knopfes ("Kapitel 3"). */
		name: string;
	}

	let { scope, targetKey, seriesKey, name }: Props = $props();

	let status = $state('');

	async function apply(read: boolean): Promise<void> {
		await markRead(getRepos(), { scope, key: targetKey, seriesKey, read });
		status = read ? m.markread_done_read({ name }) : m.markread_done_unread({ name });
		// Online gleich senden, sonst beim nächsten Abgleich.
		if (online.online) void syncService.syncNow();
	}

	const itemClass =
		'flex min-h-touch cursor-pointer items-center rounded-md px-3 text-base outline-none select-none data-[highlighted]:bg-muted';
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger
		class="{buttonClass('ghost')} px-3"
		aria-label={m.markread_menu({ name })}
		data-testid="markread-menu"
	>
		<span aria-hidden="true">⋯</span>
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal>
		<DropdownMenu.Content
			align="end"
			sideOffset={4}
			class="z-50 min-w-56 rounded-lg border border-border bg-card p-1 text-foreground shadow-lg"
		>
			<DropdownMenu.Item class={itemClass} onSelect={() => apply(true)} data-testid="mark-read">
				{m.markread_read()}
			</DropdownMenu.Item>
			<DropdownMenu.Item class={itemClass} onSelect={() => apply(false)} data-testid="mark-unread">
				{m.markread_unread()}
			</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>
<span role="status" class="sr-only">{status}</span>
