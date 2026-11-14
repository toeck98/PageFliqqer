import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

const CHAPTER = { library: 1, series: 1, volume: 11, id: 101, pages: 30 };

const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });

async function tapAt(page: Page, fx: number, fy: number): Promise<void> {
	const box = await surface(page).boundingBox();
	if (!box) throw new Error('Lesefläche nicht sichtbar');
	await surface(page).tap({ position: { x: box.width * fx, y: box.height * fy } });
}

async function openMenu(page: Page): Promise<void> {
	if (await page.getByRole('slider', { name: 'Zu Seite springen' }).isVisible()) return;
	await tapAt(page, 0.5, 0.5);
	await expect(page.getByRole('slider', { name: 'Zu Seite springen' })).toBeVisible();
}

test.describe('Komfortfunktionen (P6)', () => {
	test.beforeEach(async ({ page }) => {
		await page.request.post('/__mock/reset');
		await signIn(page);
	});

	test('Reader-Einstellungen: Anzeigefilter, Lesezeichen und Scrubber (T-601, T-603, T-604)', async ({
		page
	}) => {
		await page.goto(`/reader/kavita:${CHAPTER.id}`);
		await expect(surface(page)).toBeVisible();

		// Menü öffnen und Scrubber prüfen (T-603)
		await openMenu(page);
		await expect(page.getByRole('slider', { name: 'Zu Seite springen' })).toBeVisible();

		// Einstellungen öffnen
		await page.getByRole('button', { name: 'Einstellungen' }).click();

		// Helligkeit und Sepia einstellen (FR-606)
		const brightnessSlider = page.getByTestId('brightness');
		await brightnessSlider.fill('0.7');
		const sepiaSlider = page.getByTestId('sepia');
		await sepiaSlider.fill('0.4');

		await page.getByRole('button', { name: 'Schließen' }).click();

		// Anzeigefilter aktiv
		await expect(page.getByTestId('filter-dim')).toBeVisible();
		await expect(page.getByTestId('filter-sepia')).toBeVisible();

		// Lesezeichen setzen und auflisten (FR-604, FR-605)
		await openMenu(page);
		const bookmarkToggle = page.getByTestId('bookmark-toggle');
		await expect(bookmarkToggle).toBeVisible();
		const pressed = await bookmarkToggle.getAttribute('aria-pressed');
		if (pressed !== 'true') {
			await bookmarkToggle.click();
			await expect(bookmarkToggle).toHaveAttribute('aria-pressed', 'true');
		}

		// Lesezeichen-Liste öffnen
		const bookmarkListBtn = page.getByTestId('bookmark-list');
		await bookmarkListBtn.click();
		await expect(page.getByRole('heading', { level: 2, name: 'Lesezeichen' })).toBeVisible();
		await expect(page.getByTestId('bookmark-items')).toBeVisible();
	});

	test('Reisemodus: vorschlagen und vorbereiten (T-610, FR-614)', async ({ page }) => {
		await page.goto('/trip');
		await expect(page.getByRole('heading', { level: 1, name: 'Reisemodus' })).toBeVisible();

		// 8 h wählen
		await page.getByRole('button', { name: '8 h' }).click();

		// Vorschlag erstellen
		await page.getByRole('button', { name: 'Vorschlag erstellen' }).click();

		// Plan-Bereich wird angezeigt
		await expect(page.getByRole('heading', { level: 2, name: 'Vorschlag' })).toBeVisible();
		await expect(page.getByTestId('trip-pace')).toBeVisible();
	});

	test('Diagnose: Übersicht, Protokoll und sicherer Export (T-605, FR-610, NFR-04)', async ({
		page
	}) => {
		await page.goto('/diagnostics');
		await expect(page.getByRole('heading', { level: 1, name: 'Diagnose' })).toBeVisible();

		// Versions- und Protokollangaben sichtbar
		await expect(page.getByText('App-Version')).toBeVisible();
		await expect(page.getByRole('heading', { level: 2, name: 'Protokoll' })).toBeVisible();

		// Export-Knopf vorhanden
		const exportBtn = page.getByRole('button', { name: 'Diagnose exportieren' });
		await expect(exportBtn).toBeVisible();

		// NFR-04: Der Auth-Key darf niemals im DOM der Diagnoseseite im Klartext stehen
		const pageContent = await page.content();
		expect(pageContent).not.toContain(MOCK_KEY);
	});

	test('Sammlungen und Merkliste öffnen (T-606, FR-611, FR-613)', async ({ page }) => {
		await page.goto('/collections');
		await expect(page.getByRole('heading', { level: 1, name: 'Sammlungen' })).toBeVisible();

		// Link zur Merkliste führt zu /want-to-read
		await page.getByTestId('want-to-read-link').click();
		await expect(page).toHaveURL(/\/want-to-read/);
		await expect(page.getByRole('heading', { level: 1, name: 'Merkliste' })).toBeVisible();
	});

	test('Speicherverwaltung: Speicherbudget konfigurieren (T-611, FR-615)', async ({ page }) => {
		await page.goto('/settings/storage');
		await expect(page.getByRole('heading', { level: 1, name: 'Speicherverwaltung' })).toBeVisible();

		const budgetSection = page.getByTestId('budget');
		await expect(budgetSection).toBeVisible();

		// Budgetwert eingeben und speichern
		const budgetInput = page.getByTestId('budget-input');
		await budgetInput.fill('5');
		await page.getByTestId('budget-save').click();

		await expect(page.getByTestId('budget-usage')).toContainText('5');
	});

	test('Download-Regeln auf Seriendetailseite öffnen (T-602, FR-602, FR-603)', async ({ page }) => {
		await page.goto('/series/kavita:1');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

		// Download-Regel-Blatt öffnen
		const ruleBtn = page.getByTestId('rule-open');
		await expect(ruleBtn).toBeVisible();
		await ruleBtn.click();

		await expect(page.getByRole('heading', { level: 2, name: 'Download-Regel' })).toBeVisible();
		await expect(page.getByTestId('rule-enabled')).toBeVisible();
		await expect(page.getByTestId('rule-keep')).toBeVisible();
		await expect(page.getByTestId('rule-delete')).toBeVisible();

		// Regel anpassen und speichern
		await page.getByTestId('rule-keep').fill('3');
		await page.getByTestId('rule-save').click();
		await expect(page.getByRole('heading', { level: 2, name: 'Download-Regel' })).toBeHidden();
	});
});
