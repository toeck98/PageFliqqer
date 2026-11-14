// Zustand der Übersetzung für die ganze App (T-704, FR-801, FR-805): was der Dienst kann, und die
// Einstellungen des Nutzers. Fragt /translate/v1/capabilities beim Start; ohne Dienst bleibt die
// Funktion unsichtbar und es entsteht keine weitere Verbindung (NFR-09).

import { online } from '#lib/app/online.svelte.ts';
import { readSetting, writeSetting } from '#lib/app/settings.ts';
import { session } from '#lib/auth/session.svelte.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import { createTranslateClient, type TranslateClient } from './client.ts';
import { TRANSLATE_SETTINGS, type DisplayMode } from './prefs.ts';
import { NO_SERVICE, type Capabilities } from './types.ts';

class TranslateService {
	capabilities = $state.raw<Capabilities>(NO_SERVICE);
	/** Die Abfrage lief mindestens einmal durch. */
	probed = $state(false);
	targetLang = $state<string>(TRANSLATE_SETTINGS.targetLang.default);
	sourceLang = $state<string>(TRANSLATE_SETTINGS.sourceLang.default);
	display = $state<DisplayMode>(TRANSLATE_SETTINGS.display.default);

	readonly client: TranslateClient = createTranslateClient({
		fetch: (input, init) => fetch(input, init),
		getKey: () => session.key
	});

	#probing: Promise<void> | undefined;
	#prefsLoaded: Promise<void> | undefined;

	/** Der Dienst ist eingerichtet und erreichbar: nur dann erscheinen Knöpfe zum Übersetzen. */
	get available(): boolean {
		return this.capabilities.enabled && online.online;
	}

	/** Fragt den Dienst (einmal je Aufruf; gleichzeitige Aufrufe teilen sich eine Anfrage). */
	probe(): Promise<void> {
		if (!session.key || !online.browserOnline) return Promise.resolve();
		this.#probing ??= this.client
			.capabilities()
			.then((found) => {
				this.capabilities = found;
				this.probed = true;
			})
			.finally(() => {
				this.#probing = undefined;
			});
		return this.#probing;
	}

	loadPrefs(): Promise<void> {
		this.#prefsLoaded ??= (async () => {
			const repos = getRepos();
			const [target, source, display] = await Promise.all([
				readSetting(repos, TRANSLATE_SETTINGS.targetLang),
				readSetting(repos, TRANSLATE_SETTINGS.sourceLang),
				readSetting(repos, TRANSLATE_SETTINGS.display)
			]);
			this.targetLang = target;
			this.sourceLang = source;
			this.display = display;
		})();
		return this.#prefsLoaded;
	}

	async setTargetLang(value: string): Promise<void> {
		if (this.targetLang === value) return;
		this.targetLang = value;
		await writeSetting(getRepos(), TRANSLATE_SETTINGS.targetLang, value);
	}

	async setSourceLang(value: string): Promise<void> {
		if (this.sourceLang === value) return;
		this.sourceLang = value;
		await writeSetting(getRepos(), TRANSLATE_SETTINGS.sourceLang, value);
	}

	async setDisplay(value: DisplayMode): Promise<void> {
		this.display = value;
		await writeSetting(getRepos(), TRANSLATE_SETTINGS.display, value);
	}

	/** Verbleibendes Tageskontingent nach einer Anfrage nachführen (ohne neue Abfrage). */
	noteRequest(cached: boolean): void {
		const left = this.capabilities.remainingToday;
		if (cached || typeof left !== 'number' || left <= 0) return;
		this.capabilities = { ...this.capabilities, remainingToday: left - 1 };
	}
}

export const translateService = new TranslateService();
