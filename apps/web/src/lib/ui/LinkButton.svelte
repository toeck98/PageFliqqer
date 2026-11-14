<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import { buttonClass, type ButtonVariant } from './button.ts';

	// href kommt fertig aufgelöst vom Aufrufer (resolve() aus $app/paths).
	interface Props extends HTMLAnchorAttributes {
		variant?: ButtonVariant;
		href: string;
		children: Snippet;
	}

	let { variant = 'secondary', class: className = '', href, children, ...rest }: Props = $props();
</script>

<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- href ist schon aufgelöst -->
<a {href} class={[buttonClass(variant), className]} {...rest}>
	{@render children()}
</a>
