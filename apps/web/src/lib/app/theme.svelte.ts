// Design der App (FR-610): Wahl und Wirkung. Die Wahl liegt im localStorage und gilt sofort.

import { PREF_KEYS, readPref, writePref } from './local-prefs.ts';
import {
	parseThemeMode,
	resolveTheme,
	themeColor,
	type ResolvedTheme,
	type ThemeMode
} from './theme.ts';

class Theme {
	mode = $state<ThemeMode>(parseThemeMode(readPref(PREF_KEYS.theme)));
	#systemDark = $state(false);
	#query: MediaQueryList | undefined;

	/** Das tatsächlich wirksame Design. */
	resolved = $derived<ResolvedTheme>(resolveTheme(this.mode, this.#systemDark));

	/** Einmal beim Start der App aufrufen. */
	init(): void {
		this.#query = matchMedia('(prefers-color-scheme: dark)');
		this.#systemDark = this.#query.matches;
		this.#query.addEventListener('change', (event) => {
			this.#systemDark = event.matches;
			this.#apply();
		});
		this.#apply();
	}

	set(mode: ThemeMode): void {
		this.mode = mode;
		writePref(PREF_KEYS.theme, mode);
		this.#apply();
	}

	#apply(): void {
		const resolved = resolveTheme(this.mode, this.#systemDark);
		document.documentElement.dataset.theme = resolved;
		document
			.querySelector('meta[name="theme-color"]')
			?.setAttribute('content', themeColor(resolved));
	}
}

export const theme = new Theme();
