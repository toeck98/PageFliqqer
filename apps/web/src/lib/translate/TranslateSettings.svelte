<script lang="ts">
	// Einstellungen der Übersetzung (T-704, FR-805): Zielsprache, optionale Quellsprache, Anzeigeart, dazu
	// Anbieter, Modell und Tageskontingent laut Dienst und der Hinweis, wohin Seitenbilder gesendet werden (NFR-09).
	import { i18n } from '#lib/app/i18n.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import { DISPLAY_MODES, languageChoices, languageName, type DisplayMode } from './prefs.ts';
	import { translateService } from './service.svelte.ts';

	interface Props {
		/** Wird nach einer Änderung der Sprache aufgerufen (der Reader leert dann den Bestand der Sitzung). */
		onlanguage?: () => void;
	}

	let { onlanguage }: Props = $props();

	const caps = $derived(translateService.capabilities);
	const targets = $derived(
		languageChoices(caps.targetLanguages ?? [], translateService.targetLang)
	);
	const sources = $derived(
		languageChoices(caps.targetLanguages ?? [], translateService.sourceLang || 'ja').filter(
			(code) => code !== ''
		)
	);
	const displayOptions = $derived(
		DISPLAY_MODES.map((value) => ({
			value,
			label: value === 'overlay' ? m.translate_display_overlay() : m.translate_display_list()
		}))
	);

	const selectClass =
		'min-h-touch w-full rounded-lg border border-border bg-background px-3 py-2 text-base text-foreground';
</script>

<div class="flex flex-col gap-4" data-testid="translate-settings">
	<label class="flex flex-col gap-1 text-sm font-medium text-muted-foreground">
		{m.translate_target_lang()}
		<select
			class={selectClass}
			value={translateService.targetLang}
			data-testid="translate-target-lang"
			onchange={(event) => {
				void translateService.setTargetLang(event.currentTarget.value).then(() => onlanguage?.());
			}}
		>
			{#each targets as code (code)}
				<option value={code}>{languageName(code, i18n.locale)}</option>
			{/each}
		</select>
	</label>

	<label class="flex flex-col gap-1 text-sm font-medium text-muted-foreground">
		{m.translate_source_lang()}
		<select
			class={selectClass}
			value={translateService.sourceLang}
			data-testid="translate-source-lang"
			onchange={(event) => {
				void translateService.setSourceLang(event.currentTarget.value).then(() => onlanguage?.());
			}}
		>
			<option value="">{m.translate_source_auto()}</option>
			{#each sources as code (code)}
				<option value={code}>{languageName(code, i18n.locale)}</option>
			{/each}
		</select>
	</label>

	<SegmentedControl
		label={m.translate_display()}
		value={translateService.display}
		options={displayOptions}
		onchange={(value: DisplayMode) => void translateService.setDisplay(value)}
	/>

	<div class="flex flex-col gap-1 text-sm" data-testid="translate-provider-info">
		{#if caps.enabled}
			<p>{m.translate_provider({ provider: caps.provider ?? '–', model: caps.model ?? '–' })}</p>
			{#if typeof caps.remainingToday === 'number' && typeof caps.dailyLimit === 'number'}
				<p data-testid="translate-remaining">
					{m.translate_remaining({ left: caps.remainingToday, limit: caps.dailyLimit })}
				</p>
			{/if}
			<p class="text-muted-foreground" data-testid="translate-privacy">
				{m.translate_privacy({ provider: caps.provider ?? '–', model: caps.model ?? '–' })}
			</p>
		{:else}
			<p class="text-muted-foreground">{m.translate_unavailable()}</p>
		{/if}
	</div>
</div>
