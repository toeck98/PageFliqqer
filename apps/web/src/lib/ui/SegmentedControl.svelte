<script lang="ts" generics="T extends string">
	import { RadioGroup } from 'bits-ui';

	interface Props {
		/** Zugänglicher Name der Gruppe. */
		label: string;
		value: T;
		options: readonly { value: T; label: string }[];
		onchange: (value: T) => void;
	}

	let { label, value, options, onchange }: Props = $props();
	const labelId = $props.id();
</script>

<div class="flex flex-col gap-2">
	<span id={labelId} class="text-sm font-medium text-muted-foreground">{label}</span>
	<RadioGroup.Root
		{value}
		onValueChange={(next) => onchange(next as T)}
		aria-labelledby={labelId}
		orientation="horizontal"
		class="inline-flex w-fit rounded-lg border border-border bg-muted p-1"
	>
		{#each options as option (option.value)}
			<RadioGroup.Item
				value={option.value}
				class="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md px-4 text-base font-medium text-foreground data-[state=checked]:bg-card data-[state=checked]:text-primary data-[state=checked]:shadow"
			>
				{option.label}
			</RadioGroup.Item>
		{/each}
	</RadioGroup.Root>
</div>
