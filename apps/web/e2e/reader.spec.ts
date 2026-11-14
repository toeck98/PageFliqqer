import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

// Bild-Reader gegen den Mock-Kavita (T-204 bis T-209). Kapitel 101 hat 30 Seiten und eine breite Seite
// (Index 14), Kapitel 102 hat 10 Seiten. Die Leseliste "Mock Leseliste" führt 101, dann 102.
// Die Tests laufen in Hoch- und Querformat; im Querformat zeigt "automatisch" Doppelseiten
// (Titelseite einzeln), die Seitenzahl der ersten Seite einer Ansicht bleibt dieselbe wie im Hochformat.
// Reale Messwerte (Reaktionszeit, Speicher) liefert der Gerätetest T-208, nicht diese Tests.

const CHAPTER = { library: 1, series: 1, volume: 11, id: 101, pages: 30 };
const OTHER = { library: 1, series: 2, volume: 12, id: 102, pages: 10 };

/** Setzt den Lesestand eines Kapitels im Mock zurück (pageNum 0). */
async function resetProgress(page: Page, chapter: typeof CHAPTER | typeof OTHER): Promise<void> {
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

/** Das Bild der Seite n (1-basiert, wie im alt-Text). */
const pageImage = (page: Page, n: number) =>
	page.getByRole('img', { name: `Seite ${n}`, exact: true });
const surface = (page: Page) => page.getByRole('region', { name: 'Seiten' });

/** Tippt auf einen Punkt der Lesefläche; Anteile von Breite und Höhe, damit Hoch- und Querformat passen. */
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

async function closeMenu(page: Page): Promise<void> {
	if (!(await page.getByRole('slider', { name: 'Zu Seite springen' }).isVisible())) return;
	await tapAt(page, 0.5, 0.5);
	await expect(page.getByRole('slider', { name: 'Zu Seite springen' })).toBeHidden();
}

async function openChapter(page: Page): Promise<void> {
	await page.goto(`/reader/kavita:${CHAPTER.id}`);
	await expect(surface(page)).toBeVisible();
	await expect(pageImage(page, 1)).toBeVisible();
}

test.describe('Bild-Reader', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page, CHAPTER);
		await resetProgress(page, OTHER);
	});

	test('öffnet ein Kapitel über "Weiterlesen" der Serie und zeigt die erste Seite', async ({
		page
	}) => {
		await page.goto('/series/kavita:1');
		await page.getByRole('button', { name: 'Weiterlesen' }).click();
		await expect(surface(page)).toBeVisible();
		await expect(pageImage(page, 1)).toBeVisible();
		// Die erste Seite wird dekodiert und eingeblendet
		await expect(pageImage(page, 1)).toHaveCSS('opacity', '1');
	});

	test('blättert mit der Tastatur vor und zurück, Pos1 und Ende springen', async ({ page }) => {
		await openChapter(page);
		await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, 2)).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await expect(pageImage(page, 1)).toBeVisible();
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible();
		await page.keyboard.press('Home');
		await expect(pageImage(page, 1)).toBeVisible();
	});

	test('blättert durch Tippen in die rechte Zone und blendet in der Mitte das Menü ein', async ({
		page
	}) => {
		await openChapter(page);
		await tapAt(page, 0.93, 0.5);
		await expect(pageImage(page, 2)).toBeVisible();
		await openMenu(page);
		await expect(page.getByText(`Seite 2 / ${CHAPTER.pages}`)).toBeVisible();
		await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeVisible();
	});

	test('springt mit dem Seitenregler zu jeder Seite', async ({ page }) => {
		await openChapter(page);
		await openMenu(page);
		const slider = page.getByRole('slider', { name: 'Zu Seite springen' });
		await slider.fill('20');
		await expect(page.getByText(`Seite 20 / ${CHAPTER.pages}`)).toBeVisible();
		await closeMenu(page);
		await expect(pageImage(page, 20)).toBeVisible();
	});

	test('speichert den Lesestand in Kavita und stellt ihn nach dem Neuladen wieder her', async ({
		page
	}) => {
		await openChapter(page);
		await openMenu(page);
		await page.getByRole('slider', { name: 'Zu Seite springen' }).fill('12');
		await closeMenu(page);
		await expect(pageImage(page, 12)).toBeVisible();
		// Entprellt gesendet (1,5 s), danach steht der Stand beim Server (pageNum nullbasiert).
		await expect.poll(() => serverPage(page, CHAPTER.id), { timeout: 10_000 }).toBe(11);

		await page.reload();
		await expect(surface(page)).toBeVisible();
		await expect(pageImage(page, 12)).toBeVisible();
	});

	test('übernimmt einen am Server neueren Stand beim Öffnen', async ({ page }) => {
		await page.request.post('/api/Reader/progress', {
			headers: { 'x-api-key': MOCK_KEY },
			data: {
				libraryId: CHAPTER.library,
				seriesId: CHAPTER.series,
				volumeId: CHAPTER.volume,
				chapterId: CHAPTER.id,
				pageNum: 7
			}
		});
		await page.goto(`/reader/kavita:${CHAPTER.id}`);
		await expect(pageImage(page, 8)).toBeVisible();
	});

	test('hält höchstens wenige Objekt-URLs am Leben, auch bei schnellem Blättern', async ({
		page
	}) => {
		await page.addInitScript(() => {
			const live = new Set<string>();
			let max = 0;
			const create = URL.createObjectURL.bind(URL);
			const revoke = URL.revokeObjectURL.bind(URL);
			URL.createObjectURL = (obj) => {
				const url = create(obj);
				live.add(url);
				max = Math.max(max, live.size);
				return url;
			};
			URL.revokeObjectURL = (url) => {
				live.delete(url);
				revoke(url);
			};
			Object.assign(window, { __urls: () => ({ live: live.size, max }) });
		});
		await openChapter(page);
		for (let i = 0; i < CHAPTER.pages - 1; i++) await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible();
		const urls = await page.evaluate(() =>
			(window as unknown as { __urls: () => { live: number; max: number } }).__urls()
		);
		// Fenster ± 2 um höchstens zwei Seiten (Doppelansicht) plus Nachbaransichten
		expect(urls.max).toBeLessThanOrEqual(8);
		expect(urls.live).toBeLessThanOrEqual(8);
	});

	test('meldet am Ende der Serie, dass es kein weiteres Kapitel gibt', async ({ page }) => {
		await openChapter(page);
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(
			page.getByRole('status').filter({ hasText: 'Das war das letzte Kapitel.' })
		).toBeVisible();
	});

	test('merkt Leserichtung und Anpassung je Serie', async ({ page }) => {
		await openChapter(page);
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await page.getByRole('radio', { name: 'Rechts nach links' }).click();
		await page.getByRole('radio', { name: 'Original' }).click();
		await page.getByRole('button', { name: 'Schließen' }).click();
		await closeMenu(page);
		// Rechts nach links: die linke Pfeiltaste blättert vor
		await page.keyboard.press('ArrowLeft');
		await expect(pageImage(page, 2)).toBeVisible();

		await page.reload();
		await expect(surface(page)).toBeVisible();
		await expect(pageImage(page, 2)).toBeVisible();
		// Nach dem Neuladen gilt die Richtung weiter: rechts nach links, also führt die rechte Pfeiltaste zurück
		await page.keyboard.press('ArrowRight');
		await expect(pageImage(page, 1)).toBeVisible();
	});

	test('zeigt im Webtoon-Modus alle Seiten als Platzhalter und lädt nur nahe Seiten', async ({
		page
	}) => {
		await openChapter(page);
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await page.getByRole('radio', { name: 'Webtoon' }).click();
		await page.getByRole('button', { name: 'Schließen' }).click();
		const scroll = page.getByRole('region', { name: 'Seiten' });
		await expect(scroll).toBeVisible();
		await expect(scroll.locator('[data-page]')).toHaveCount(CHAPTER.pages);
		// Nicht jede Seite hat ein Bild im Speicher
		await expect.poll(() => scroll.locator('img').count()).toBeGreaterThan(0);
		expect(await scroll.locator('img').count()).toBeLessThan(CHAPTER.pages);
	});
});

test.describe('Lesen in Listenreihenfolge', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page, CHAPTER);
		await resetProgress(page, OTHER);
	});

	async function openList(page: Page): Promise<void> {
		await page.goto('/lists');
		await page.getByRole('link', { name: /Mock Leseliste/ }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Mock Leseliste' })).toBeVisible();
	}

	test('"Weiterlesen" öffnet den ersten Eintrag mit Listenposition im Menü', async ({ page }) => {
		await openList(page);
		await page.getByRole('link', { name: 'Weiterlesen' }).click();
		await expect(surface(page)).toBeVisible();
		await openMenu(page);
		await expect(page.getByText('Eintrag 1 von 2')).toBeVisible();
		await expect(page.getByRole('link', { name: 'Zur Leseliste' })).toBeVisible();
	});

	test('am Ende eines Eintrags öffnet Weiterblättern den nächsten Eintrag der Liste', async ({
		page
	}) => {
		await openList(page);
		await page.getByRole('link', { name: 'Weiterlesen' }).click();
		await expect(pageImage(page, 1)).toBeVisible();
		await page.keyboard.press('End');
		await expect(pageImage(page, CHAPTER.pages)).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(page.getByTestId('chapter-end')).toBeVisible();
		await page.keyboard.press('ArrowRight');
		await expect(page).toHaveURL(/\/reader\/kavita:102\?list=/);
		await expect(pageImage(page, 1)).toBeVisible();
		await openMenu(page);
		await expect(page.getByText('Eintrag 2 von 2')).toBeVisible();
	});

	test('"Weiterlesen" springt über gelesene Einträge zum ersten offenen', async ({ page }) => {
		// Eintrag 1 ganz gelesen (pageNum = Seitenzahl), Eintrag 2 offen
		await page.request.post('/api/Reader/progress', {
			headers: { 'x-api-key': MOCK_KEY },
			data: {
				libraryId: CHAPTER.library,
				seriesId: CHAPTER.series,
				volumeId: CHAPTER.volume,
				chapterId: CHAPTER.id,
				pageNum: CHAPTER.pages
			}
		});
		await openList(page);
		await page.getByRole('link', { name: 'Weiterlesen' }).click();
		await expect(page).toHaveURL(/\/reader\/kavita:102/);
	});
});
