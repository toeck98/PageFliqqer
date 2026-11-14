import { expect, type Page } from '@playwright/test';

// Testwert des Mock-Servers (packages/mock-kavita), ohne Bedeutung; echte Schlüssel gehören nie in diese Umgebung.
export const MOCK_KEY = 'mock-auth-key-0000000000000000';

/** Richtet die App über die Einrichtungsseite mit dem Mock-Key ein; danach steht die Startseite offen. */
export async function signIn(page: Page, key = MOCK_KEY): Promise<void> {
	await page.goto('/setup');
	await page.getByLabel('Auth Key', { exact: true }).fill(key);
	await page.getByRole('button', { name: 'Verbinden' }).click();
	await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible();
}

/** Öffnet einen Hauptbereich über die Navigation. */
export async function openSection(page: Page, name: string): Promise<void> {
	await page
		.getByRole('navigation', { name: 'Hauptnavigation' })
		.getByRole('link', { name, exact: true })
		.click();
	await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}
