// Einstellungen der Übersetzung (T-704, FR-805): Zielsprache, optionale Quellsprache, Anzeigeart.
//
// Liegen als Schlüssel/Wert in der Tabelle settings (siehe #lib/app/settings.ts). Der Standard der
// Zielsprache ist Deutsch (plan.yaml, offene Frage zur Zielsprache). Die Funktion selbst ist aus,
// solange der Betreiber keinen Dienst eingerichtet hat (NFR-09); hier gibt es deshalb keinen Schalter "an".

import type { SettingDef } from '#lib/app/settings.ts';

export const DISPLAY_MODES = ['overlay', 'list'] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

/** Sprachcodes: zwei oder drei Buchstaben, optional mit Region (de, ja, pt-BR). */
const LANG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export const isLanguageCode = (value: unknown): value is string =>
	typeof value === 'string' && LANG.test(value);

/** Sprachen, die zur Auswahl stehen, wenn der Dienst keine Liste nennt. */
export const FALLBACK_LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ja'] as const;

export const TRANSLATE_SETTINGS = {
	targetLang: {
		key: 'translate.targetLang',
		default: 'de',
		parse: (raw) => (isLanguageCode(raw) ? raw : undefined)
	} satisfies SettingDef<string>,
	/** Leer = der Dienst erkennt die Sprache selbst. */
	sourceLang: {
		key: 'translate.sourceLang',
		default: '',
		parse: (raw) => (raw === '' || isLanguageCode(raw) ? (raw as string) : undefined)
	} satisfies SettingDef<string>,
	display: {
		key: 'translate.display',
		default: 'overlay' as DisplayMode,
		parse: (raw) => (DISPLAY_MODES.includes(raw as DisplayMode) ? (raw as DisplayMode) : undefined)
	} satisfies SettingDef<DisplayMode>
} as const;

/** Auswahl der Zielsprachen: Liste des Dienstes, sonst der Rückfall; die gewählte Sprache ist immer dabei. */
export function languageChoices(offered: readonly string[], current: string): string[] {
	const base = offered.length > 0 ? offered : FALLBACK_LANGUAGES;
	return base.includes(current) ? (base as string[]) : [current, ...base];
}

/** Name einer Sprache in der Oberflächensprache; fällt auf den Code zurück. */
export function languageName(code: string, uiLocale: string): string {
	try {
		return new Intl.DisplayNames([uiLocale], { type: 'language' }).of(code) ?? code;
	} catch {
		return code;
	}
}
