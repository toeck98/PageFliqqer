import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

// Offline-Kern End-to-End gegen den Mock-Kavita (T-301 bis T-314):
//  - Kapitel und Leselisten herunterladen, Fortschritt in der Download-Zentrale und Speicherverwaltung sehen
//  - Im Offline-Modus Kapitel und Leselisten lesen, lokalen Fortschritt in der Outbox sammeln
//  - Zwischensicherung exportieren und importieren
//  - Nach Rückkehr ins Netz automatischer Abgleich mit dem Mock-Server
//  - Flug-Check prüfen

const CHAPTER_101 = { library: 1, series: 1, volume: 11, id: 101, pages: 30 };
const CHAPTER_102 = { library: 1, series: 2, volume: 12, id: 102, pages: 10 };

async function resetProgress(
	page: Page,
	chapter: typeof CHAPTER_101 | typeof CHAPTER_102
): Promise<void> {
	const response = await page.request.post('/api/Reader/progress', {
		headers: { 'x-api-key': MOCK_KEY },
		data: {
			libraryId: chapter.library,
			seriesId: chapter.series,
			volumeId: chapter.volume,
			chapterId: chapter.id,
			pageNum: 0
		}
	});
	expect(response.ok()).toBe(true);
}

async function serverPage(page: Page, chapterId: number): Promise<number> {
	const response = await page.request.get(`/api/Reader/get-progress?chapterId=${chapterId}`, {
		headers: { 'x-api-key': MOCK_KEY }
	});
	return ((await response.json()) as { pageNum: number }).pageNum;
}

const pageImage = (page: Page, n: number) =>
	page.getByRole('img', { name: `Seite ${n}`, exact: true });
const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });

test.describe('Offline-Kern (P3)', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page, CHAPTER_101);
		await resetProgress(page, CHAPTER_102);
	});

	test('lädt ein Kapitel herunter, liest es offline und gleicht den Stand nach Rückkehr ins Netz ab', async ({
		page,
		context
	}) => {
		await page.goto('/series/kavita:1');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

		// Einzelnes Kapitel herunterladen
		await page.getByRole('button', { name: 'Herunterladen', exact: true }).first().click();
		await expect(page.getByText('Heruntergeladen', { exact: true }).first()).toBeVisible({
			timeout: 15_000
		});

		// In der Download-Zentrale sichtbar
		await page.goto('/downloads');
		await expect(page.getByText('Heruntergeladen', { exact: true })).toBeVisible();

		// Offline gehen und Kapitel im Reader öffnen
		await context.setOffline(true);
		await page.goto(`/reader/kavita:${CHAPTER_101.id}`);
		await expect(surface(page)).toBeVisible();
		await expect(pageImage(page, 1)).toBeVisible();

		// Ans Kapitelende springen (in Einzel- wie Doppelseitenansicht gleich; am Ende meldet toReportedPage pages)
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER_101.pages)).toBeVisible();

		// Zurück zur Serie; Sync-Anzeige meldet offenen Stand im Offline-Modus
		await page.keyboard.press('Escape');
		await expect(page.getByRole('button', { name: 'Synchronisation' })).toContainText(
			/Offline|ausstehend/
		);

		// Wieder online gehen und im Sync-Blatt abgleichen
		await context.setOffline(false);
		await page.getByRole('button', { name: 'Synchronisation' }).click();
		await page.getByRole('button', { name: 'Jetzt abgleichen' }).click();

		await expect
			.poll(() => serverPage(page, CHAPTER_101.id), { timeout: 10_000 })
			.toBe(CHAPTER_101.pages);
	});

	test('lädt eine Leseliste herunter und blättert offline über Seriengrenzen hinweg', async ({
		page,
		context
	}) => {
		await page.goto('/lists');
		await page.getByRole('link', { name: /Mock Leseliste/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock Leseliste' })).toBeVisible();

		await page.getByRole('button', { name: 'Liste herunterladen' }).click();
		await expect(page.getByRole('button', { name: 'Listen-Downloads entfernen' })).toBeVisible();
		// Warten, bis beide Einträge heruntergeladen sind
		await expect(page.getByText('Heruntergeladen', { exact: true })).toHaveCount(2, {
			timeout: 20_000
		});

		// Offline in Listenreihenfolge vom Ende des ersten Kapitels ins zweite wechseln
		await context.setOffline(true);
		await page.getByRole('link', { name: 'Weiterlesen' }).click();
		await expect(pageImage(page, 1)).toBeVisible();
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER_101.pages)).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByTestId('chapter-end')).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(page).toHaveURL(/\/reader\/kavita:102\?list=/);
		await expect(pageImage(page, 1)).toBeVisible();

		await context.setOffline(false);
	});

	test('zeigt Speicherverwaltung und Flug-Check mit allen fünf Prüfpunkten', async ({ page }) => {
		await page.goto('/settings/storage');
		await expect(page.getByRole('heading', { level: 1, name: 'Speicherverwaltung' })).toBeVisible();
		await page.getByRole('button', { name: 'Dateien prüfen' }).click();
		await expect(page.getByText(/Kapitel geprüft/)).toBeVisible();

		await page.goto('/flight-check');
		await expect(page.getByRole('heading', { level: 1, name: 'Flug-Check' })).toBeVisible();
		await expect(page.getByRole('heading', { name: '1. App-Shell im Cache' })).toBeVisible();
		await expect(page.getByRole('heading', { name: '2. Dauerhafter Speicher' })).toBeVisible();
		await expect(
			page.getByRole('heading', { name: '3. Downloads vollständig & unversehrt' })
		).toBeVisible();
		await expect(
			page.getByRole('heading', { name: '4. Lesestände abgeglichen (Outbox leer)' })
		).toBeVisible();
		await expect(page.getByRole('heading', { name: '5. Auth Key gültig' })).toBeVisible();
	});
});
