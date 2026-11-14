import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, openSection, signIn } from './support/app.ts';

// PDF End-to-End gegen den Mock-Kavita (T-402, FR-401, FR-402, D-07). Die Serie "Mock PDF" (Serie 3,
// Bibliothek "Mock Manga und Bücher") hat ein Kapitel 301 mit 12 Seiten. Der Mock liefert für PDF-Kapitel
// Seitenbilder wie für Comics; ob Kavita ein echtes PDF gut zerlegt und wie lesbar das Ergebnis ist,
// klärt der Gerätetest docs/device-tests/P4-pdf.md, nicht dieser Test.

const PDF = { library: 2, series: 3, volume: 13, id: 301, pages: 12 };

async function resetProgress(page: Page): Promise<void> {
	const response = await page.request.post('/api/Reader/progress', {
		headers: { 'x-api-key': MOCK_KEY },
		data: {
			libraryId: PDF.library,
			seriesId: PDF.series,
			volumeId: PDF.volume,
			chapterId: PDF.id,
			pageNum: 0
		}
	});
	expect(response.ok()).toBe(true);
}

async function serverPage(page: Page): Promise<number> {
	const response = await page.request.get(`/api/Reader/get-progress?chapterId=${PDF.id}`, {
		headers: { 'x-api-key': MOCK_KEY }
	});
	return ((await response.json()) as { pageNum: number }).pageNum;
}

const pageImage = (page: Page, n: number) =>
	page.getByRole('img', { name: `Seite ${n}`, exact: true });
const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });
const slider = (page: Page) => page.getByRole('slider', { name: 'Zu Seite springen' });

async function openMenu(page: Page): Promise<void> {
	if (await slider(page).isVisible()) return;
	const box = await surface(page).boundingBox();
	if (!box) throw new Error('Lesefläche nicht sichtbar');
	await surface(page).tap({ position: { x: box.width * 0.5, y: box.height * 0.5 } });
	await expect(slider(page)).toBeVisible();
}

async function openPdf(page: Page): Promise<void> {
	await page.goto(`/reader/kavita:${PDF.id}`);
	await expect(surface(page)).toBeVisible();
	await expect(pageImage(page, 1)).toBeVisible();
}

test.describe('PDF (P4)', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page);
	});

	test('kennzeichnet das PDF in Bibliothek, Suche und Serienansicht', async ({ page }) => {
		await openSection(page, 'Bibliothek');
		await page.getByRole('link', { name: /Mock Manga und Bücher/ }).click();
		await expect(
			page.getByRole('link', { name: /Mock PDF/ }).locator('[data-format="pdf"]')
		).toHaveText('PDF');
		// Nur das PDF trägt das PDF-Kennzeichen.
		await expect(page.locator('[data-format="pdf"]')).toHaveCount(1);

		await page.goto('/search');
		await page.getByLabel('Serien suchen').fill('Mock PDF');
		const hit = page.getByRole('link', { name: /Mock PDF/ });
		await expect(hit.locator('[data-format="pdf"]')).toHaveText('PDF');

		await hit.click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock PDF' })).toBeVisible();
		await expect(page.locator('header [data-format="pdf"]')).toHaveText('PDF');
		await expect(page.getByText('12 Seiten').first()).toBeVisible();
	});

	test('öffnet das PDF mit Breite und Einzelseite, lädt Seiten mit extractPdf und blättert', async ({
		page
	}) => {
		const imageRequests: URL[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.pathname === '/api/Reader/image') imageRequests.push(url);
		});

		await openPdf(page);

		// Voreinstellungen laut FR-402
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await expect(page.getByRole('radio', { name: 'Einzeln' })).toBeChecked();
		await expect(page.getByRole('radio', { name: 'Breite' })).toBeChecked();
		await page.getByRole('button', { name: 'Schließen' }).click();

		// Alle Seitenabrufe für das PDF gehen mit extractPdf=true an Kavita (D-07).
		expect(imageRequests.length).toBeGreaterThan(0);
		for (const url of imageRequests) {
			expect(url.searchParams.get('chapterId')).toBe(String(PDF.id));
			expect(url.searchParams.get('extractPdf')).toBe('true');
		}

		// Blättern wie bei einem Comic (Standard: rechts = vor, links = zurück)
		await page.keyboard.press('Escape');
		await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, 2)).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await expect(pageImage(page, 1)).toBeVisible();
		await page.keyboard.press('End');
		await expect(pageImage(page, PDF.pages)).toBeVisible();
	});

	test('merkt eine geänderte Anpassung je Serie, die Voreinstellung greift dann nicht mehr', async ({
		page
	}) => {
		await openPdf(page);
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await page.getByRole('radio', { name: 'Ganz sichtbar' }).click();
		await page.getByRole('button', { name: 'Schließen' }).click();

		await page.reload();
		await expect(surface(page)).toBeVisible();
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await expect(page.getByRole('radio', { name: 'Ganz sichtbar' })).toBeChecked();
		await expect(page.getByRole('radio', { name: 'Breite' })).not.toBeChecked();
		// Das Layout wurde nicht angefasst: die Voreinstellung "Einzeln" bleibt.
		await expect(page.getByRole('radio', { name: 'Einzeln' })).toBeChecked();
	});

	test('lädt das PDF herunter, liest es offline und gleicht den Stand nach Rückkehr ab', async ({
		page,
		context
	}) => {
		await page.goto(`/series/kavita:${PDF.series}`);
		await expect(page.getByRole('heading', { level: 1, name: 'Mock PDF' })).toBeVisible();

		await page.getByRole('button', { name: 'Herunterladen', exact: true }).first().click();
		await expect(page.getByText('Heruntergeladen', { exact: true }).first()).toBeVisible({
			timeout: 30_000
		});

		await context.setOffline(true);
		await page.goto(`/reader/kavita:${PDF.id}`);
		await expect(surface(page)).toBeVisible();
		await expect(pageImage(page, 1)).toBeVisible();

		await page.keyboard.press('End');
		await expect(pageImage(page, PDF.pages)).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'Synchronisation' })).toContainText(
			/Offline|ausstehend/
		);

		await context.setOffline(false);
		await page.getByRole('button', { name: 'Synchronisation' }).click();
		await page.getByRole('button', { name: 'Jetzt abgleichen' }).click();
		await expect.poll(() => serverPage(page), { timeout: 10_000 }).toBe(PDF.pages);
	});
});
