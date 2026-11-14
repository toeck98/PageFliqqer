import { describe, expect, it, vi } from 'vitest';
import {
	applyBadge,
	askPermission,
	badgeCount,
	badgeState,
	badgeSupported,
	createBadgeController,
	type BadgeNavigator,
	type NotificationApi,
	type PermissionState
} from './badge.ts';

function fakeNav(): BadgeNavigator & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		setAppBadge: async (n) => void calls.push(`set:${n}`),
		clearAppBadge: async () => void calls.push('clear')
	};
}

function fakeNotification(permission: PermissionState, answer: PermissionState = 'granted') {
	const api = {
		permission,
		requests: 0,
		requestPermission: async () => {
			api.requests++;
			api.permission = answer;
			return answer;
		}
	};
	return api as NotificationApi & { permission: PermissionState; requests: number };
}

describe('Zähler am App-Symbol (FR-617)', () => {
	describe('Unterstützung und Zustand', () => {
		it('braucht setAppBadge und die Mitteilungs-Schnittstelle', () => {
			expect(badgeSupported(fakeNav(), fakeNotification('default'))).toBe(true);
			expect(badgeSupported({}, fakeNotification('default'))).toBe(false);
			expect(badgeSupported(fakeNav(), undefined)).toBe(false);
			expect(badgeSupported(undefined, undefined)).toBe(false);
		});

		it('leitet den Zustand aus Unterstützung, Einstellung und Erlaubnis ab', () => {
			const s = (supported: boolean, enabled: boolean, permission?: PermissionState) =>
				badgeState({ supported, enabled, permission });
			expect(s(false, true, 'granted')).toBe('unsupported');
			expect(s(true, false, 'granted')).toBe('off');
			expect(s(true, true, 'default')).toBe('needs-permission');
			expect(s(true, true, undefined)).toBe('needs-permission');
			expect(s(true, true, 'denied')).toBe('denied');
			expect(s(true, true, 'granted')).toBe('on');
		});

		it('wandelt Zahlen in gültige Zähler um', () => {
			expect(badgeCount(3.9)).toBe(3);
			expect(badgeCount(-2)).toBe(0);
			expect(badgeCount(NaN)).toBe(0);
		});
	});

	describe('applyBadge', () => {
		it('zeigt die Zahl der wartenden Einträge', async () => {
			const nav = fakeNav();
			expect(await applyBadge(nav, 'on', 4)).toBe('set');
			expect(nav.calls).toEqual(['set:4']);
		});

		it('nach vollständigem Abgleich verschwindet der Zähler', async () => {
			const nav = fakeNav();
			expect(await applyBadge(nav, 'on', 0)).toBe('cleared');
			expect(nav.calls).toEqual(['clear']);
		});

		it('zeigt in anderen Zuständen nichts und räumt einen vorhandenen Zähler weg', async () => {
			for (const state of ['off', 'denied', 'needs-permission', 'unsupported'] as const) {
				const nav = fakeNav();
				await applyBadge(nav, state, 5);
				expect(nav.calls).toEqual(['clear']);
			}
		});

		it('ohne clearAppBadge setzt setAppBadge(0) zurück', async () => {
			const calls: string[] = [];
			await applyBadge({ setAppBadge: async (n) => void calls.push(`set:${n}`) }, 'on', 0);
			expect(calls).toEqual(['set:0']);
		});

		it('Fehler und fehlende Schnittstelle stören nie', async () => {
			expect(await applyBadge(undefined, 'on', 1)).toBe('skipped');
			expect(await applyBadge({}, 'on', 1)).toBe('skipped');
			const failing: BadgeNavigator = {
				setAppBadge: () => Promise.reject(new Error('nicht erlaubt')),
				clearAppBadge: () => Promise.reject(new Error('nicht erlaubt'))
			};
			expect(await applyBadge(failing, 'on', 1)).toBe('failed');
			expect(await applyBadge(failing, 'off', 1)).toBe('failed');
		});
	});

	describe('Erlaubnis nur auf Wunsch', () => {
		it('fragt an, solange noch nichts entschieden ist', async () => {
			const n = fakeNotification('default', 'granted');
			expect(await askPermission(n)).toBe('granted');
			expect(n.requests).toBe(1);
		});

		it('fragt nie erneut, wenn schon erteilt oder verweigert', async () => {
			const granted = fakeNotification('granted');
			const denied = fakeNotification('denied');
			expect(await askPermission(granted)).toBe('granted');
			expect(await askPermission(denied)).toBe('denied');
			expect(granted.requests + denied.requests).toBe(0);
		});

		it('meldet fehlende Unterstützung und verträgt Fehler der Anfrage', async () => {
			expect(await askPermission(undefined)).toBe('unsupported');
			const broken: NotificationApi = {
				permission: 'default',
				requestPermission: () => Promise.reject(new Error('x'))
			};
			expect(await askPermission(broken)).toBe('denied');
		});
	});

	describe('Controller', () => {
		function setup(permission: PermissionState = 'default', answer: PermissionState = 'granted') {
			const nav = fakeNav();
			const notification = fakeNotification(permission, answer);
			let enabled = false;
			const controller = createBadgeController({
				nav,
				notification,
				isEnabled: () => enabled,
				setEnabled: (v) => void (enabled = v)
			});
			return { nav, notification, controller, isEnabled: () => enabled };
		}

		it('fragt die Erlaubnis nicht an, solange der Nutzer nichts einschaltet', async () => {
			const t = setup();
			await t.controller.update(3);
			expect(t.notification.requests).toBe(0);
			expect(t.controller.state()).toBe('off');
			expect(t.nav.calls).toEqual(['clear']);
		});

		it('einschalten fragt an und zeigt danach den letzten Stand', async () => {
			const t = setup();
			await t.controller.update(3);
			expect(await t.controller.enable()).toBe('on');
			expect(t.notification.requests).toBe(1);
			expect(t.nav.calls.at(-1)).toBe('set:3');
			await t.controller.update(0);
			expect(t.nav.calls.at(-1)).toBe('clear');
		});

		it('bei verweigerter Erlaubnis bleibt alles andere unverändert und es erscheint kein Zähler', async () => {
			const t = setup('default', 'denied');
			expect(await t.controller.enable()).toBe('denied');
			await t.controller.update(7);
			expect(t.nav.calls).not.toContain('set:7');
		});

		it('ausschalten löscht den Zähler', async () => {
			const t = setup('granted');
			await t.controller.enable();
			await t.controller.update(2);
			expect(await t.controller.disable()).toBe('off');
			expect(t.nav.calls.at(-1)).toBe('clear');
			expect(t.isEnabled()).toBe(false);
		});

		it('ohne Unterstützung des Geräts ist einschalten wirkungslos und stört nichts', async () => {
			const controller = createBadgeController({
				nav: {},
				notification: undefined,
				isEnabled: () => true,
				setEnabled: vi.fn()
			});
			expect(await controller.enable()).toBe('unsupported');
			expect(await controller.update(3)).toBe('skipped');
		});
	});
});
