import { expect, test, type Page } from '@playwright/test';
import { MOCK_KEY, signIn } from './support/app.ts';

// EPUB End-to-End gegen den Mock-Kavita (T-508, FR-501 bis FR-507, D-08).
// Die Serie "Mock EPUB" (Serie 5, Bibliothek "Mock Manga und Bücher") hat Kapitel 401 mit 5 Buchseiten.
const EPUB = { library: 2, series: 5, volume: 15, id: 401, pages: 5 };

async function resetProgress(page: Page): Promise<void> {
	const response = await page.request.post('/api/Reader/progress', {
		headers: { 'x-api-key': MOCK_KEY },
		data: {
			libraryId: EPUB.library,
			seriesId: EPUB.series,
			volumeId: EPUB.volume,
			chapterId: EPUB.id,
			pageNum: 0,
			bookScrollId: ''
		}
	});
	expect(response.ok()).toBe(true);
}

async function serverProgress(
	page: Page
): Promise<{ pageNum: number; bookScrollId?: string | null }> {
	const response = await page.request.get(`/api/Reader/get-progress?chapterId=${EPUB.id}`, {
		headers: { 'x-api-key': MOCK_KEY }
	});
	return (await response.json()) as { pageNum: number; bookScrollId?: string | null };
}

async function openMenu(page: Page): Promise<void> {
	const settingsBtn = page.getByRole('button', { name: 'Einstellungen' });
	if (await settingsBtn.isVisible()) return;
	await page.keyboard.press('m');
	await expect(settingsBtn).toBeVisible();
}

test.describe('EPUB (P5)', () => {
	test.beforeEach(async ({ page }) => {
		await signIn(page);
		await resetProgress(page);
	});

	test.afterEach(async ({ context }) => {
		await context.setOffline(false);
	});

	test('öffnet das EPUB über die Serienansicht und rendert Text sowie eingebettete Ressourcen', async ({
		page
	}) => {
		await page.goto(`/series/kavita:${EPUB.series}`);
		await expect(page.getByRole('heading', { level: 1, name: 'Mock EPUB' })).toBeVisible();
		await expect(page.locator('header [data-format="epub"]')).toHaveText('EPUB');

		await page.getByRole('button', { name: 'Weiterlesen' }).click();
		await expect(page).toHaveURL(new RegExp(`/book/kavita:${EPUB.id}`));

		const content = page.locator('.reading-section.book-content');
		await expect(content).toBeVisible();
		await expect(content.locator('h2#kap-0')).toBeVisible();

		// Eingebettetes Bild wird als blob:-URL geladen
		const img = content.locator('img');
		await expect(img).toBeVisible();
		await expect(img).toHaveAttribute('src', /^blob:/);
	});

	test('speichert Typografie-, Farbschema- und Layout-Einstellungen dauerhaft', async ({
		page
	}) => {
		await page.goto(`/book/kavita:${EPUB.id}`);
		await expect(page.locator('.reading-section.book-content h2#kap-0')).toBeVisible();

		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await page.getByRole('radio', { name: 'Sepia' }).click();
		await page.getByRole('radio', { name: 'Endlos scrollen' }).click();
		await page.getByRole('button', { name: 'Schließen' }).click();
		await expect(page.getByRole('dialog')).toBeHidden();

		await expect(page.locator('.epub-viewport.mode-scroll')).toBeVisible();
		await expect
			.poll(async () =>
				page.evaluate(
					() =>
						new Promise((res) => {
							const req = indexedDB.open('reader');
							req.onsuccess = () => {
								const tx = req.result.transaction('settings', 'readonly');
								const get = tx.objectStore('settings').get('epub.prefs');
								get.onsuccess = () => res(get.result?.value ?? null);
							};
						})
				)
			)
			.toMatchObject({ layout: 'scroll', theme: 'sepia' });

		await page.reload();
		await expect(page.locator('.epub-viewport.mode-scroll')).toBeVisible();
		await openMenu(page);
		await page.getByRole('button', { name: 'Einstellungen' }).click();
		await expect(page.getByRole('radio', { name: 'Sepia' })).toBeChecked();
		await expect(page.getByRole('radio', { name: 'Endlos scrollen' })).toBeChecked();
	});

	test('navigiert über das Inhaltsverzeichnis und aktualisiert den Lesestand', async ({ page }) => {
		await page.goto(`/book/kavita:${EPUB.id}`);
		await expect(page.locator('.reading-section.book-content h2#kap-0')).toBeVisible();

		await openMenu(page);
		await page.getByRole('button', { name: 'Inhaltsverzeichnis' }).click();
		await page.getByRole('button', { name: /Abschnitt 3/ }).click();

		await expect(page.locator('.reading-section.book-content h2#kap-2')).toBeVisible();
		await expect
			.poll(async () => (await serverProgress(page)).pageNum, { timeout: 10_000 })
			.toBe(2);
	});

	test('lädt das EPUB herunter und liest es offline mit anschließender Synchronisation', async ({
		page,
		context
	}) => {
		await page.goto(`/series/kavita:${EPUB.series}`);
		await page.getByRole('button', { name: 'Herunterladen', exact: true }).first().click();
		await expect(page.getByText('Heruntergeladen', { exact: true }).first()).toBeVisible({
			timeout: 30_000
		});

		await context.setOffline(true);
		await page.goto(`/book/kavita:${EPUB.id}`);
		await expect(page.locator('.reading-section.book-content h2#kap-0')).toBeVisible();

		// Zum nächsten Abschnitt blättern (im Mock passt Seite 0 in eine Spalte)
		await page.keyboard.press('ArrowRight');
		await expect(page.locator('.reading-section.book-content h2#kap-1')).toBeVisible();

		// Sicherstellen, dass das lokale Speichern in IndexedDB vor der Navigation abgeschlossen ist
		await page.waitForTimeout(300);

		await context.setOffline(false);
		await page.goto('/downloads');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.getByRole('button', { name: /Synchronisation/ }).click();
		await page.getByRole('button', { name: 'Jetzt abgleichen' }).click();
		await expect
			.poll(async () => (await serverProgress(page)).pageNum, { timeout: 10_000 })
			.toBe(1);

		await page.keyboard.press('Escape');

		// Download wieder aufräumen, damit Folge-Tests isoliert bleiben
		const removeBtn = page.getByRole('button', { name: 'Löschen' }).first();
		if (await removeBtn.isVisible()) {
			await removeBtn.click();
			await expect(page.getByText('Keine Downloads vorhanden.')).toBeVisible();
		}
	});
});

test.describe('EPUB Sicherheit (P5)', () => {
	// In WebKit leitet ein aktiver Service Worker fetch-Aufrufe an Playwrights page.route() vorbei.
	// Mit serviceWorkers: 'block' bleibt der Service Worker deaktiviert, sodass Routing zuverlässig greift.
	test.use({ serviceWorkers: 'block' });

	test('FR-507 Sicherheitstest: blockiert Skripte, Event-Handler, javascript:-Links und externe Ressourcen', async ({
		page
	}) => {
		await signIn(page);
		await resetProgress(page);

		const externalRequests: string[] = [];
		page.on('request', (req) => {
			if (req.url().includes('evil.example.com')) {
				externalRequests.push(req.url());
			}
		});

		await page.route(`**/api/Book/${EPUB.id}/book-page*`, async (route) => {
			await route.fulfill({
				status: 200,
				contentType: 'text/html; charset=utf-8',
				body: `
					<div class="book-content">
						<h2 id="sec-test">Sicherheitstest</h2>
						<script>window.__xssExecuted = true;</script>
						<link rel="stylesheet" href="https://evil.example.com/evil.css" />
						<img src="https://evil.example.com/tracker.png" onerror="window.__xssExecuted = true" onload="window.__xssExecuted = true" alt="evil" />
						<a id="bad-link" href="javascript:window.__xssExecuted=true">Gefährlicher Link</a>
						<a id="ext-link" href="https://example.org/info">Externer Link</a>
					</div>
				`
			});
		});

		await page.goto(`/book/kavita:${EPUB.id}`);
		const content = page.locator('.reading-section.book-content');
		await expect(content.locator('#sec-test')).toBeVisible();

		// Keine Skriptausführung, keine externen Anfragen
		const xss = await page.evaluate(() => (window as { __xssExecuted?: boolean }).__xssExecuted);
		expect(xss).toBeUndefined();
		expect(externalRequests).toHaveLength(0);

		// Gefährliche Tags/Attribute wurden entfernt
		await expect(content.locator('script')).toHaveCount(0);
		await expect(content.locator('link')).toHaveCount(0);
		const badLinkHref = await content.locator('#bad-link').getAttribute('href');
		expect(badLinkHref).toBeNull();

		// Externer Link fragt vor dem Öffnen nach
		await content.locator('#ext-link').click();
		await expect(page.getByRole('alertdialog')).toBeVisible();
		await expect(page.getByText(/Externen Link öffnen\?/)).toBeVisible();
		await page.getByRole('button', { name: 'Abbrechen' }).click();
	});
});
