import { expect, test } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

test.describe('Einrichtung', () => {
	test('ohne Anmeldung führt der Start zur Einrichtung', async ({ page }) => {
		await page.goto('/');
		await expect(page).toHaveURL(/\/setup$/);
		await expect(
			page.getByRole('heading', { level: 1, name: 'Mit Kavita verbinden' })
		).toBeVisible();
	});

	test('ein abgelehnter Key zeigt eine Fehlermeldung und lässt die Einrichtung offen', async ({
		page
	}) => {
		await page.goto('/setup');
		await page.getByLabel('Auth Key', { exact: true }).fill('falscher-key');
		await page.getByRole('button', { name: 'Verbinden' }).click();
		await expect(page.getByRole('alert')).toContainText('Kavita hat den Auth Key abgelehnt');
		await expect(page).toHaveURL(/\/setup$/);
	});

	test('ein leeres Feld wird nicht an Kavita geschickt', async ({ page }) => {
		const apiCalls: string[] = [];
		page.on('request', (r) => {
			if (new URL(r.url()).pathname.startsWith('/api/')) apiCalls.push(r.url());
		});
		await page.goto('/setup');
		await page.getByRole('button', { name: 'Verbinden' }).click();
		await expect(page.getByRole('alert')).toContainText('Bitte gib einen Auth Key ein.');
		expect(apiCalls).toEqual([]);
	});

	test('der richtige Key verbindet; der Key steht in keiner Adresse und die Sitzung bleibt', async ({
		page
	}) => {
		const urls: string[] = [];
		page.on('request', (r) => urls.push(r.url()));

		await signIn(page);
		await expect(page).toHaveURL(/\/$/);

		// Key nie in URLs (AGENTS.md); er läuft nur im Header x-api-key.
		expect(urls.filter((u) => u.includes(MOCK_KEY))).toEqual([]);
		expect(page.url()).not.toContain(MOCK_KEY);

		// Nach dem Neuladen bleibt die App eingerichtet (Key liegt in IndexedDB).
		await page.reload();
		await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible();
		await expect(page).not.toHaveURL(/\/setup/);
	});

	test('das Feld verbirgt den Key', async ({ page }) => {
		await page.goto('/setup');
		await expect(page.getByLabel('Auth Key', { exact: true })).toHaveAttribute('type', 'password');
	});
});
