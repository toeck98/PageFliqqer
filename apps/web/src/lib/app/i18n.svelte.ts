// Sprache der Oberfläche (FR-610): Wahl und Wirkung. Paraglide hält die Wahl im localStorage
// (Strategie in vite.config.ts); hier steht der reaktive Zustand. Der Wurzel-Layout rendert den Baum
// bei Änderung neu ({#key i18n.locale}), sodass alle Texte sofort in der neuen Sprache erscheinen.

import { getLocale, locales, setLocale, type Locale } from '#lib/paraglide/runtime.js';

class I18n {
	locale = $state<Locale>(getLocale());
	readonly available: readonly Locale[] = locales;

	/** Einmal beim Start: <html lang> an die Sprache angleichen. */
	init(): void {
		this.locale = getLocale();
		document.documentElement.lang = this.locale;
	}

	set(next: Locale): void {
		if (next === this.locale) return;
		// reload: false, weil die App eine reine Client-App ohne URL-Sprache ist (vite.config.ts).
		void setLocale(next, { reload: false });
		this.locale = next;
		document.documentElement.lang = next;
	}
}

export const i18n = new I18n();
