import { expect, test } from '@playwright/test';
import { openSection, signIn } from './support/app.ts';

test.describe('Suche', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await openSection(page, 'Suche');
	});

	test('findet Serien nach Titel', async ({ page }) => {
		await page.getByLabel('Serien suchen').fill('Mock Comic');
		await expect(page.getByRole('link', { name: /Mock Comic Eins/ })).toBeVisible();
		await expect(page.getByRole('link', { name: /Mock Comic Zwei/ })).toBeVisible();
		await expect(page.getByRole('link', { name: /Mock PDF/ })).toHaveCount(0);
	});

	test('meldet fehlende Treffer', async ({ page }) => {
		await page.getByLabel('Serien suchen').fill('zzzqqq');
		await expect(page.getByText('Keine Treffer.')).toBeVisible();
	});

	test('ein Treffer führt zur Serie', async ({ page }) => {
		await page.getByLabel('Serien suchen').fill('Mock PDF');
		await page.getByRole('link', { name: /Mock PDF/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock PDF' })).toBeVisible();
	});
});
