// Reine Logik des Designs (hell/dunkel/System), ohne Browser-Zugriff (NFR-07).

export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export type ResolvedTheme = 'light' | 'dark';

export function parseThemeMode(raw: string | null | undefined): ThemeMode {
	return (THEME_MODES as readonly string[]).includes(raw ?? '') ? (raw as ThemeMode) : 'system';
}

export function resolveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
	if (mode === 'system') return systemPrefersDark ? 'dark' : 'light';
	return mode;
}

/** Farbe für <meta name="theme-color"> (Statusleiste im Standalone-Modus). */
export function themeColor(theme: ResolvedTheme): string {
	return theme === 'dark' ? '#1b1f2a' : '#fafbfc';
}
