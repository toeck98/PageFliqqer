<script lang="ts">
	// Typografie- und Layout-Einstellungen für den EPUB-Reader (T-504, FR-503, FR-504).
	import { Dialog } from 'bits-ui';
	import { m } from '#lib/paraglide/messages.js';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import { buttonClass } from '#lib/ui/button.ts';
	import {
		MAX_FONT_SIZE,
		MAX_LINE_HEIGHT,
		MIN_FONT_SIZE,
		MIN_LINE_HEIGHT,
		type EpubAlign,
		type EpubFontFamily,
		type EpubLayout,
		type EpubMargin,
		type EpubPrefs,
		type EpubTheme
	} from './prefs.ts';

	interface Props {
		open?: boolean;
		prefs: EpubPrefs;
		onchange: (changes: Partial<EpubPrefs>) => void;
	}

	let { open = $bindable(false), prefs, onchange }: Props = $props();

	const layouts = $derived<{ value: EpubLayout; label: string }[]>([
		{ value: 'paged', label: m.epub_layout_paged() },
		{ value: 'scroll', label: m.epub_layout_scroll() }
	]);
	const themes = $derived<{ value: EpubTheme; label: string }[]>([
		{ value: 'light', label: m.epub_theme_light() },
		{ value: 'sepia', label: m.epub_theme_sepia() },
		{ value: 'dark', label: m.epub_theme_dark() }
	]);
	const fonts = $derived<{ value: EpubFontFamily; label: string }[]>([
		{ value: 'serif', label: m.epub_font_serif() },
		{ value: 'sans', label: m.epub_font_sans() },
		{ value: 'book', label: m.epub_font_book() }
	]);
	const margins = $derived<{ value: EpubMargin; label: string }[]>([
		{ value: 'narrow', label: m.epub_margin_narrow() },
		{ value: 'medium', label: m.epub_margin_medium() },
		{ value: 'wide', label: m.epub_margin_wide() }
	]);
	const aligns = $derived<{ value: EpubAlign; label: string }[]>([
		{ value: 'left', label: m.epub_align_left() },
		{ value: 'justify', label: m.epub_align_justify() }
	]);
</script>

<Dialog.Root bind:open>
	<Dialog.Portal>
		<Dialog.Overlay class="fixed inset-0 z-40 bg-black/50" />
		<Dialog.Content
			class="fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[85dvh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-t-xl border border-border bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-xl"
		>
			<Dialog.Title class="text-lg font-semibold">{m.epub_settings_title()}</Dialog.Title>

			<SegmentedControl
				label={m.epub_layout()}
				value={prefs.layout}
				options={layouts}
				onchange={(layout) => onchange({ layout })}
			/>
			<SegmentedControl
				label={m.epub_theme()}
				value={prefs.theme}
				options={themes}
				onchange={(theme) => onchange({ theme })}
			/>
			<SegmentedControl
				label={m.epub_font_family()}
				value={prefs.fontFamily}
				options={fonts}
				onchange={(fontFamily) => onchange({ fontFamily })}
			/>

			<div class="flex flex-col gap-1.5">
				<div class="flex items-center justify-between text-sm font-medium">
					<label for="epub-font-size">{m.epub_font_size()}</label>
					<span class="tabular-nums text-muted-foreground">{prefs.fontSize} px</span>
				</div>
				<input
					id="epub-font-size"
					type="range"
					class="h-touch w-full accent-primary"
					min={MIN_FONT_SIZE}
					max={MAX_FONT_SIZE}
					step="1"
					value={prefs.fontSize}
					oninput={(event) => onchange({ fontSize: Number(event.currentTarget.value) })}
				/>
			</div>

			<div class="flex flex-col gap-1.5">
				<div class="flex items-center justify-between text-sm font-medium">
					<label for="epub-line-height">{m.epub_line_height()}</label>
					<span class="tabular-nums text-muted-foreground">{prefs.lineHeight.toFixed(1)}</span>
				</div>
				<input
					id="epub-line-height"
					type="range"
					class="h-touch w-full accent-primary"
					min={MIN_LINE_HEIGHT}
					max={MAX_LINE_HEIGHT}
					step="0.1"
					value={prefs.lineHeight}
					oninput={(event) => onchange({ lineHeight: Number(event.currentTarget.value) })}
				/>
			</div>

			<SegmentedControl
				label={m.epub_margin()}
				value={prefs.margin}
				options={margins}
				onchange={(margin) => onchange({ margin })}
			/>
			<SegmentedControl
				label={m.epub_align()}
				value={prefs.align}
				options={aligns}
				onchange={(align) => onchange({ align })}
			/>

			<div class="flex justify-end pt-1">
				<Dialog.Close class={buttonClass('secondary')}>{m.close()}</Dialog.Close>
			</div>
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>
