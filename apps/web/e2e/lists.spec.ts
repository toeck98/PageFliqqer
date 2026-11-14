import { expect, test } from '@playwright/test';
import { openSection, signIn } from './support/app.ts';

test.describe('Leselisten', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
	});

	test('zeigt die Leseliste mit der Zahl ihrer Einträge', async ({ page }) => {
		await openSection(page, 'Leselisten');
		const list = page.getByRole('link', { name: /Mock Leseliste/ });
		await expect(list).toBeVisible();
		await expect(list).toContainText('2 Einträge');
	});

	test('öffnet die Liste mit Einträgen über zwei Serien', async ({ page }) => {
		await openSection(page, 'Leselisten');
		await page.getByRole('link', { name: /Mock Leseliste/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock Leseliste' })).toBeVisible();
		const entries = page.getByRole('listitem').filter({ has: page.getByRole('link') });
		await expect(entries.filter({ hasText: 'Mock Comic Eins' })).toHaveCount(1);
		await expect(entries.filter({ hasText: 'Mock Comic Zwei' })).toHaveCount(1);
	});
});
