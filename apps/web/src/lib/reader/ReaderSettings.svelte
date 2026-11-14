<script lang="ts">
	// Einstellungsblatt des Readers (T-206, FR-202, FR-204, FR-205, FR-609): Richtung, Layout, Anpassung,
	// Titelseite einzeln, Tippzonen. Änderungen gelten sofort; der Aufrufer speichert sie je Serie.
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import type { TapZones } from './gestures.ts';
	import type { FitMode, LayoutPref, ReaderPrefs } from './prefs.ts';
	import type { ReadingDirection } from './spreads.ts';

	interface Props {
		open?: boolean;
		prefs: ReaderPrefs;
		onchange: (changes: Partial<ReaderPrefs>) => void;
	}

	let { open = $bindable(false), prefs, onchange }: Props = $props();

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
					checked={prefs.readAhead}
					onchange={(event) => onchange({ readAhead: event.currentTarget.checked })}
				/>
				<span>{m.reader_read_ahead()}</span>
			</label>

			<div class="flex justify-end">
				<Dialog.Close class={buttonClass('primary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
