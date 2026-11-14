<script lang="ts">
	import { i18n } from '#lib/app/i18n.svelte.ts';
	import { theme } from '#lib/app/theme.svelte.ts';
	import type { ThemeMode } from '#lib/app/theme.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { Locale } from '#lib/paraglide/runtime.js';
	import SegmentedControl from './SegmentedControl.svelte';

	const themeOptions = $derived([
		{ value: 'system', label: m.theme_system() },
		{ value: 'light', label: m.theme_light() },
		{ value: 'dark', label: m.theme_dark() }
	] satisfies { value: ThemeMode; label: string }[]);

	const languageOptions = $derived([
		{ value: 'de', label: m.language_de() },
		{ value: 'en', label: m.language_en() }
	] satisfies { value: Locale; label: string }[]);
</script>

<div class="flex flex-col gap-5">
	<SegmentedControl
		label={m.theme_label()}
		value={theme.mode}
		options={themeOptions}
		onchange={(mode) => theme.set(mode)}
	/>
	<SegmentedControl
		label={m.language_label()}
		value={i18n.locale}
		options={languageOptions}
		onchange={(locale) => i18n.set(locale)}
	/>
</div>
