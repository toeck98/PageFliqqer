// Typografie- und Layout-Einstellungen des EPUB-Readers (T-504, FR-503, FR-504).
//
// Gespeichert in der Tabelle `settings` unter 'epub.prefs', damit Änderungen sofort wirken und über
// Neustarts hinweg erhalten bleiben.

import type { Repos } from '#lib/storage/repos/index.ts';

export type EpubFontFamily = 'serif' | 'sans' | 'book';
export type EpubMargin = 'narrow' | 'medium' | 'wide';
export type EpubAlign = 'left' | 'justify';
export type EpubTheme = 'light' | 'sepia' | 'dark';
export type EpubLayout = 'paged' | 'scroll';

export interface EpubPrefs {
	fontSize: number;
	fontFamily: EpubFontFamily;
	lineHeight: number;
	margin: EpubMargin;
	align: EpubAlign;
	theme: EpubTheme;
	layout: EpubLayout;
}

export const EPUB_PREFS_KEY = 'epub.prefs';
export const MIN_FONT_SIZE = 14;
export const MAX_FONT_SIZE = 28;
export const MIN_LINE_HEIGHT = 1.3;
export const MAX_LINE_HEIGHT = 2.0;

export const DEFAULT_EPUB_PREFS: EpubPrefs = {
	fontSize: 18,
	fontFamily: 'serif',
	lineHeight: 1.6,
	margin: 'medium',
	align: 'left',
	theme: 'light',
	layout: 'paged'
};

export const EPUB_FONT_FAMILIES: readonly EpubFontFamily[] = ['serif', 'sans', 'book'];
export const EPUB_MARGINS: readonly EpubMargin[] = ['narrow', 'medium', 'wide'];
export const EPUB_ALIGNS: readonly EpubAlign[] = ['left', 'justify'];
export const EPUB_THEMES: readonly EpubTheme[] = ['light', 'sepia', 'dark'];
export const EPUB_LAYOUTS: readonly EpubLayout[] = ['paged', 'scroll'];

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
	typeof value === 'string' && (allowed as readonly string[]).includes(value)
		? (value as T)
		: undefined;

const clamp = (value: number, min: number, max: number): number =>
	Math.min(max, Math.max(min, value));

export function parseEpubPrefs(raw: unknown): Partial<EpubPrefs> {
	if (!raw || typeof raw !== 'object') return {};
	const data = raw as Record<string, unknown>;
	const out: Partial<EpubPrefs> = {};
	if (typeof data.fontSize === 'number' && Number.isFinite(data.fontSize)) {
		out.fontSize = Math.round(clamp(data.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE));
	}
	if (typeof data.lineHeight === 'number' && Number.isFinite(data.lineHeight)) {
		out.lineHeight = Math.round(clamp(data.lineHeight, MIN_LINE_HEIGHT, MAX_LINE_HEIGHT) * 10) / 10;
	}
	const fontFamily = oneOf(EPUB_FONT_FAMILIES, data.fontFamily);
	if (fontFamily) out.fontFamily = fontFamily;
	const margin = oneOf(EPUB_MARGINS, data.margin);
	if (margin) out.margin = margin;
	const align = oneOf(EPUB_ALIGNS, data.align);
	if (align) out.align = align;
	const theme = oneOf(EPUB_THEMES, data.theme);
	if (theme) out.theme = theme;
	const layout = oneOf(EPUB_LAYOUTS, data.layout);
	if (layout) out.layout = layout;
	return out;
}

export async function loadEpubPrefs(repos: Pick<Repos, 'settings'>): Promise<EpubPrefs> {
	const stored = await repos.settings.get<unknown>(EPUB_PREFS_KEY);
	return { ...DEFAULT_EPUB_PREFS, ...parseEpubPrefs(stored) };
}

export async function saveEpubPrefs(
	repos: Pick<Repos, 'settings'>,
	prefs: EpubPrefs
): Promise<void> {
	// Flache Kopie, damit Svelte-5-$state-Proxys beim IndexedDB-Structured-Clone keinen DataCloneError werfen.
	await repos.settings.set(EPUB_PREFS_KEY, { ...prefs });
}

const FONT_STACKS: Record<EpubFontFamily, string> = {
	serif: 'Georgia, "Iowan Old Style", "Times New Roman", serif',
	sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
	book: 'inherit'
};

const MARGINS: Record<EpubMargin, string> = {
	narrow: '1rem',
	medium: '1.75rem',
	wide: '2.75rem'
};

const PALETTES: Record<EpubTheme, { bg: string; fg: string; link: string; muted: string }> = {
	light: { bg: '#ffffff', fg: '#18181b', link: '#1d4ed8', muted: '#52525b' },
	sepia: { bg: '#f4ecd8', fg: '#3b2f1e', link: '#7c4d12', muted: '#6b5b45' },
	dark: { bg: '#111214', fg: '#e4e4e7', link: '#93c5fd', muted: '#a1a1aa' }
};

/** CSS-Variablen für den Shadow-DOM-Host (T-504). */
export function epubCssVars(prefs: EpubPrefs): Record<string, string> {
	const palette = PALETTES[prefs.theme];
	return {
		'--epub-font-size': `${prefs.fontSize}px`,
		'--epub-font-family': FONT_STACKS[prefs.fontFamily],
		'--epub-line-height': String(prefs.lineHeight),
		'--epub-margin': MARGINS[prefs.margin],
		'--epub-align': prefs.align,
		'--epub-bg': palette.bg,
		'--epub-fg': palette.fg,
		'--epub-link': palette.link,
		'--epub-muted': palette.muted
	};
}

export function epubStyleText(prefs: EpubPrefs): string {
	return Object.entries(epubCssVars(prefs))
		.map(([k, v]) => `${k}: ${v}`)
		.join('; ');
}
