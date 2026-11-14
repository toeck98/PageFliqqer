import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn } from './support/app.ts';

// axe-Prüfung der Hauptseiten (WCAG 2.x A und AA; NFR-10), im Hell- und im Dunkelmodus.
async function violations(page: Page) {
	const result = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	return result.violations.map((v) => ({
		id: v.id,
		impact: v.impact,
		nodes: v.nodes.map((n) => n.target.join(' '))
	}));
}

const pages = [
	{ label: 'Startseite', path: '/' },
	{ label: 'Bibliothek', path: '/library' },
	{ label: 'Leselisten', path: '/lists' },
	{ label: 'Suche', path: '/search' },
	{ label: 'Downloads', path: '/downloads' },
	{ label: 'Einstellungen', path: '/settings' }
];

for (const scheme of ['light', 'dark'] as const) {
	test.describe(`axe, ${scheme}`, () => {
		test.use({ colorScheme: scheme });

		test('Einrichtung', async ({ page }) => {
			await page.goto('/setup');
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			expect(await violations(page)).toEqual([]);
		});

		for (const { label, path } of pages) {
			test(label, async ({ page }) => {
				await signIn(page);
				await page.goto(path);
				await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
				// Zu Ende laden lassen (Serien, Cover), damit die Prüfung den fertigen Zustand sieht.
				await page.waitForLoadState('networkidle');
				expect(await violations(page)).toEqual([]);
			});
		}
	});
}
