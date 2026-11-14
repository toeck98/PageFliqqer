<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { buttonClass } from './button.ts';

	interface Props {
		open?: boolean;
		title: string;
		description?: string;
		confirmLabel: string;
		cancelLabel?: string;
		destructive?: boolean;
		onconfirm: () => void | Promise<void>;
		/** Zusätzlicher Inhalt unter der Beschreibung (z. B. Auswahlfelder). */
		children?: Snippet;
	}

	let {
		open = $bindable(false),
		title,
		description,
		confirmLabel,
		cancelLabel = m.cancel(),
		destructive = false,
		onconfirm,
		children
	}: Props = $props();
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Portal>
		<AlertDialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<AlertDialog.Content
			class="fixed top-1/2 left-1/2 z-50 w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-5 text-foreground shadow-xl"
		>
			<AlertDialog.Title class="text-lg font-semibold">{title}</AlertDialog.Title>
			{#if description}
				<AlertDialog.Description class="mt-2 text-muted-foreground">
					{description}
				</AlertDialog.Description>
			{/if}
			{#if children}
				<div class="mt-3">{@render children()}</div>
			{/if}
			<div class="mt-5 flex flex-wrap justify-end gap-2">
				<AlertDialog.Cancel class={buttonClass('secondary')}>{cancelLabel}</AlertDialog.Cancel>
				<AlertDialog.Action
					class={buttonClass(destructive ? 'destructive' : 'primary')}
					onclick={() => onconfirm()}
				>
					{confirmLabel}
				</AlertDialog.Action>
			</div>
		</AlertDialog.Content>
	</AlertDialog.Portal>
</AlertDialog.Root>
