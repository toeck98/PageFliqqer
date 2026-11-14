// Zähler am App-Symbol als Runes-Zustand (T-612): verbindet badge.ts mit den Einstellungen, der Mitteilungs-
// Erlaubnis des Browsers und dem Sync-Zustand. Eine Instanz je Seite.

import { getRepos } from '#lib/storage/repos/index.ts';
import { SETTINGS, readSetting, writeSetting } from './settings.ts';
import {
	badgeState,
	badgeSupported,
	createBadgeController,
	type BadgeController,
	type BadgeNavigator,
	type BadgeState,
	type NotificationApi
} from './badge.ts';

class AppBadge {
	state = $state<BadgeState>('off');
	#enabled = false;
	#controller: BadgeController | undefined;
	#loaded: Promise<void> | undefined;

	get #notification(): NotificationApi | undefined {
		return typeof Notification === 'undefined' ? undefined : (Notification as NotificationApi);
	}

	get #nav(): BadgeNavigator | undefined {
		return typeof navigator === 'undefined' ? undefined : (navigator as BadgeNavigator);
	}

	get controller(): BadgeController {
		this.#controller ??= createBadgeController({
			nav: this.#nav,
			notification: this.#notification,
			isEnabled: () => this.#enabled,
			setEnabled: async (enabled) => {
				this.#enabled = enabled;
				await writeSetting(getRepos(), SETTINGS.appBadge, enabled);
			}
		});
		return this.#controller;
	}

	/** Das Gerät kann den Zähler zeigen (setAppBadge und Mitteilungen vorhanden). */
	get supported(): boolean {
		return badgeSupported(this.#nav, this.#notification);
	}

	/** Liest die Einstellung (einmal). */
	load(): Promise<void> {
		this.#loaded ??= readSetting(getRepos(), SETTINGS.appBadge).then((enabled) => {
			this.#enabled = enabled;
			this.#refresh();
		});
		return this.#loaded;
	}

	#refresh(): void {
		this.state = badgeState({
			supported: this.supported,
			enabled: this.#enabled,
			permission: this.#notification?.permission
		});
	}

	/** Neue Zahl wartender Einträge. */
	async update(pending: number): Promise<void> {
		await this.load();
		await this.controller.update(pending);
		this.#refresh();
	}

	/** Nutzer schaltet ein; fragt die Erlaubnis an und muss aus einem Tipp heraus aufgerufen werden. */
	async enable(): Promise<void> {
		await this.load();
		this.state = await this.controller.enable();
	}

	async disable(): Promise<void> {
		await this.load();
		this.state = await this.controller.disable();
	}
}

export const appBadge = new AppBadge();
