import { expect, test } from '@playwright/test';
import { openSection, signIn } from './support/app.ts';

test.describe('Bibliothek', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
	});

	test('zeigt die Bibliotheken von Kavita', async ({ page }) => {
		await openSection(page, 'Bibliothek');
		await expect(page.getByRole('link', { name: /Mock Comics/ })).toBeVisible();
		await expect(page.getByRole('link', { name: /Mock Manga und Bücher/ })).toBeVisible();
	});

	test('öffnet eine Bibliothek mit ihren Serien', async ({ page }) => {
		await openSection(page, 'Bibliothek');
		await page.getByRole('link', { name: /Mock Comics/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock Comics' })).toBeVisible();
		await expect(page.getByRole('link', { name: /Mock Comic Eins/ })).toBeVisible();
		await expect(page.getByRole('link', { name: /Mock Comic Zwei/ })).toBeVisible();
		// Serien der anderen Bibliothek erscheinen hier nicht.
		await expect(page.getByRole('link', { name: /Mock PDF/ })).toHaveCount(0);
	});

	test('öffnet eine Serie mit Seitenzahl', async ({ page }) => {
		await openSection(page, 'Bibliothek');
		await page.getByRole('link', { name: /Mock Comics/ }).click();
		await page.getByRole('link', { name: /Mock Comic Eins/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock Comic Eins' })).toBeVisible();
		await expect(page.getByText('30 Seiten').first()).toBeVisible();
	});
});
