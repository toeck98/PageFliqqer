<script lang="ts">
	// Einstellungsblatt des Readers (T-206, FR-202, FR-204, FR-205, FR-609): Richtung, Layout, Anpassung,
	// Titelseite einzeln, Tippzonen. Änderungen gelten sofort; der Aufrufer speichert sie je Serie.
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import type { TapZones } from './gestures.ts';
	import {
		BACKGROUNDS,
		MAX_SEPIA,
		MIN_BRIGHTNESS,
		type BackgroundPref,
		type FitMode,
		type LayoutPref,
		type ReaderPrefs
	} from './prefs.ts';
	import type { ReadingDirection } from './spreads.ts';

	interface Props {
		open?: boolean;
		prefs: ReaderPrefs;
		onchange: (changes: Partial<ReaderPrefs>) => void;
		/** "Als Standard für diese Bibliothek übernehmen" (FR-601); fehlt, entfällt der Knopf. */
		onpromote?: () => void;
		/** "Zurücksetzen": die Serie folgt wieder der Bibliothek. */
		onreset?: () => void;
		/** Rückmeldung zur letzten Aktion (z. B. "3 Einstellungen übernommen"). */
		message?: string;
		/** Gilt die Doppelseitenansicht gerade? Nur dann sind Titelseite und Versatz wirksam. */
		doublePages?: boolean;
	}

	let {
		open = $bindable(false),
		prefs,
		onchange,
		onpromote,
		onreset,
		message = '',
		doublePages = true
	}: Props = $props();

	const backgrounds = $derived<{ value: BackgroundPref; label: string }[]>(
		BACKGROUNDS.map((value) => ({
			value,
			label: {
				black: m.reader_bg_black(),
				dark: m.reader_bg_dark(),
				gray: m.reader_bg_gray(),
				paper: m.reader_bg_paper(),
				white: m.reader_bg_white()
			}[value]
		}))
	);

	const directions = $derived<{ value: ReadingDirection; label: string }[]>([
		{ value: 'ltr', label: m.reader_dir_ltr() },
		{ value: 'rtl', label: m.reader_dir_rtl() },
		{ value: 'vertical', label: m.reader_dir_vertical() },
		{ value: 'webtoon', label: m.reader_dir_webtoon() }
	]);
	const layouts = $derived<{ value: LayoutPref; label: string }[]>([
		{ value: 'single', label: m.reader_layout_single() },
		{ value: 'double', label: m.reader_layout_double() },
		{ value: 'auto', label: m.reader_layout_auto() },
		{ value: 'scroll', label: m.reader_layout_scroll() }
	]);
	const fits = $derived<{ value: FitMode; label: string }[]>([
		{ value: 'height', label: m.reader_fit_height() },
		{ value: 'width', label: m.reader_fit_width() },
		{ value: 'contain', label: m.reader_fit_contain() },
		{ value: 'original', label: m.reader_fit_original() }
	]);
	const zones = $derived<{ value: TapZones; label: string }[]>([
		{ value: 'sides', label: m.reader_zones_sides() },
		{ value: 'l-shaped', label: m.reader_zones_l() },
		{ value: 'off', label: m.reader_zones_off() }
	]);
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.reader_settings()}</Dialog.Title>
			<Dialog.Description class="text-sm text-muted-foreground">
				{m.reader_settings_hint()}
			</Dialog.Description>

			<SegmentedControl
				label={m.reader_direction()}
				value={prefs.direction}
				options={directions}
				onchange={(direction) => onchange({ direction })}
			/>
			<SegmentedControl
				label={m.reader_layout()}
				value={prefs.layout}
				options={layouts}
				onchange={(layout) => onchange({ layout })}
			/>
			<SegmentedControl
				label={m.reader_fit()}
				value={prefs.fit}
				options={fits}
				onchange={(fit) => onchange({ fit })}
			/>
			<SegmentedControl
				label={m.reader_zones()}
				value={prefs.tapZones}
				options={zones}
				onchange={(tapZones) => onchange({ tapZones })}
			/>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					class="size-6 accent-primary"
					checked={prefs.coverAlone}
					onchange={(event) => onchange({ coverAlone: event.currentTarget.checked })}
				/>
				<span>{m.reader_cover_alone()}</span>
			</label>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					class="size-6 accent-primary"
					checked={prefs.offset}
					disabled={!doublePages}
					onchange={(event) => onchange({ offset: event.currentTarget.checked })}
				/>
				<span>{m.reader_offset_option()}</span>
			</label>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					class="size-6 accent-primary"
					checked={prefs.splitWide}
					onchange={(event) => onchange({ splitWide: event.currentTarget.checked })}
				/>
				<span>{m.reader_split_wide()}</span>
			</label>

			<label class="flex min-h-touch items-center gap-3">
				<input
					type="checkbox"
					class="size-6 accent-primary"
					checked={prefs.readAhead}
					onchange={(event) => onchange({ readAhead: event.currentTarget.checked })}
				/>
				<span>{m.reader_read_ahead()}</span>
			</label>

			<fieldset class="flex flex-col gap-3 rounded-lg border border-border p-3">
				<legend class="px-1 text-sm font-medium text-muted-foreground">
					{m.reader_display()}
				</legend>
				<label class="flex flex-col gap-1">
					<span>{m.reader_brightness()}</span>
					<input
						type="range"
						data-testid="brightness"
						class="h-touch accent-primary"
						min={MIN_BRIGHTNESS}
						max="1"
						step="0.05"
						value={prefs.brightness}
						oninput={(event) => onchange({ brightness: Number(event.currentTarget.value) })}
					/>
				</label>
				<label class="flex flex-col gap-1">
					<span>{m.reader_sepia()}</span>
					<input
						type="range"
						data-testid="sepia"
						class="h-touch accent-primary"
						min="0"
						max={MAX_SEPIA}
						step="0.05"
						value={prefs.sepia}
						oninput={(event) => onchange({ sepia: Number(event.currentTarget.value) })}
					/>
				</label>
				<SegmentedControl
					label={m.reader_background()}
					value={prefs.background}
					options={backgrounds}
					onchange={(background) => onchange({ background })}
				/>
				<label class="flex min-h-touch items-center gap-3">
					<input
						type="checkbox"
						data-testid="keep-awake"
						class="size-6 accent-primary"
						checked={prefs.keepAwake}
						onchange={(event) => onchange({ keepAwake: event.currentTarget.checked })}
					/>
					<span>{m.reader_keep_awake()}</span>
				</label>
				<p class="text-sm text-muted-foreground">{m.reader_display_hint()}</p>
			</fieldset>

			{#if onpromote || onreset}
				<div class="flex flex-wrap items-center gap-2">
					{#if onpromote}
						<button
							type="button"
							data-testid="promote-library"
							class={buttonClass('secondary')}
							onclick={onpromote}
						>
							{m.reader_promote_library()}
						</button>
					{/if}
					{#if onreset}
						<button type="button" class={buttonClass('ghost')} onclick={onreset}>
							{m.reader_reset_series()}
						</button>
					{/if}
				</div>
				{#if message}
					<p role="status" class="text-sm text-muted-foreground" data-testid="promote-message">
						{message}
					</p>
				{/if}
			{/if}

			<div class="flex justify-end">
				<Dialog.Close class={buttonClass('primary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
