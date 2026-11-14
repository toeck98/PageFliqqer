<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import { buttonClass, type ButtonVariant } from './button.ts';

	interface Props extends HTMLButtonAttributes {
		variant?: ButtonVariant;
		children: Snippet;
	}

	let { variant = 'primary', class: className = '', children, ...rest }: Props = $props();
</script>

<button type="button" class={[buttonClass(variant), className]} {...rest}>
	{@render children()}
</button>
