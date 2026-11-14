// Übersetzung im geöffneten Kapitel (T-704, T-705, T-709): reaktive Hülle um den Controller.
//
// Hält, was nur zur Anzeige gehört (Übersetzungsmodus, markierter Bereich, welche Felder das Original zeigen,
// Felder aus/ein) und reicht Antippen, Bereich und ganze Seite an den Controller. Der Reader erzeugt eine
// Sitzung je Kapitel und gibt sie beim Verlassen frei (dispose). Meldungen an den Nutzer gehen als Ereignis
// nach außen; der Text kommt dort über Paraglide.

import { SvelteSet } from 'svelte/reactivity';
import { online } from '#lib/app/online.svelte.ts';
import { getRepos } from '#lib/storage/repos/index.ts';
import {
	blockAt,
	isUsableRegion,
	positionsReliable,
	readingOrder,
	type PageRect,
	locateOnPage
} from './blocks.ts';
import {
	createTranslateController,
	type ChapterContext,
	type Outcome,
	type PendingRequest,
	type TranslateController
} from './controller.ts';
import { translateService } from './service.svelte.ts';
import {
	loadTranslation,
	saveTranslation,
	translatedPages,
	type TranslatedPages
} from './store.ts';
import type { Bbox, Block, GlossaryEntry, PagePoint, TranslateErrorKind } from './types.ts';

export type TranslateNotice = { kind: 'empty' } | { kind: 'failed'; error: TranslateErrorKind };

export interface SessionOptions {
	chapterKey: string;
	seriesKey: string;
	/** Kennung beim Dienst; undefined, wenn die Quelle kein Kavita ist (dann gibt es nichts zu übersetzen). */
	chapterId: number | undefined;
	extractPdf: boolean;
	glossary: readonly GlossaryEntry[];
	onnotice: (notice: TranslateNotice) => void;
	/** Das Ergebnis gehört in die Liste: Der Reader öffnet das Blatt. */
	onlist: () => void;
}

export interface PendingMark {
	id: number;
	point?: PagePoint;
	region?: Bbox;
}

export class TranslateSession {
	/** Übersetzungsmodus (Knopf im Reader): Tippen übersetzt die Blase, Wischen blättert. */
	mode = $state(false);
	/** Der Nutzer markiert gerade einen Bereich. */
	regionActive = $state(false);
	region = $state.raw<{ page: number; rect: Bbox } | undefined>();
	/** Alle Felder ausgeblendet (FR-802). */
	overlayHidden = $state(false);
	/** Alle Felder zeigen das Original statt der Übersetzung. */
	allOriginal = $state(false);

	readonly chapterKey: string;
	readonly seriesKey: string;

	#controller: TranslateController;
	#version = $state(0);
	#original = new SvelteSet<string>();
	#unsubscribe: () => void;
	#options: SessionOptions;

	constructor(options: SessionOptions, controller?: TranslateController) {
		this.#options = options;
		this.chapterKey = options.chapterKey;
		this.seriesKey = options.seriesKey;
		const repos = getRepos();
		this.#controller =
			controller ??
			createTranslateController({
				client: translateService.client,
				store: {
					load: (chapter, page, lang) => loadTranslation(repos, chapter, page, lang),
					save: (input) => saveTranslation(repos, input)
				},
				isOnline: () => online.online,
				now: () => Date.now()
			});
		this.#unsubscribe = this.#controller.subscribe(() => this.#version++);
		this.#controller.open({
			chapterKey: options.chapterKey,
			chapterId: options.chapterId,
			targetLang: translateService.targetLang,
			sourceLang: translateService.sourceLang,
			extractPdf: options.extractPdf,
			glossary: options.glossary
		});
	}

	/** Der Dienst ist erreichbar und aktiviert: nur dann gibt es langes Drücken und den Übersetzungsmodus. */
	get enabled(): boolean {
		return translateService.available && this.#options.chapterId !== undefined;
	}

	// ---- Anzeige ----------------------------------------------------------------------------------

	/** Alle bekannten Blöcke der Seite (Overlay oder Liste). */
	blocksOf(page: number): readonly Block[] {
		void this.#version;
		return this.#controller.blocksOf(page);
	}

	/** Zeigt die Seite ihre Blöcke nur in der Liste (Einstellung oder unzuverlässige Positionen, FR-804)? */
	listOnly(page: number): boolean {
		return translateService.display === 'list' || !positionsReliable(this.blocksOf(page));
	}

	/** Blöcke, die als Felder über der Seite liegen. */
	overlayBlocks(page: number): readonly Block[] {
		if (this.overlayHidden || this.listOnly(page)) return [];
		return this.blocksOf(page);
	}

	/** Blöcke der Seiten in Lesereihenfolge für die Liste. */
	listGroups(pages: readonly number[], rtl: boolean): { page: number; blocks: Block[] }[] {
		return pages
			.map((page) => ({ page, blocks: readingOrder(this.blocksOf(page), rtl) }))
			.filter((group) => group.blocks.length > 0);
	}

	showsOriginal(id: string): boolean {
		return this.allOriginal !== this.#original.has(id);
	}

	toggleOriginal(id: string): void {
		if (this.#original.has(id)) this.#original.delete(id);
		else this.#original.add(id);
	}

	toggleAllOriginal(): void {
		this.allOriginal = !this.allOriginal;
		this.#original.clear();
	}

	pendingMarks(page: number): PendingMark[] {
		void this.#version;
		return this.#controller
			.pending()
			.filter((p: PendingRequest) => p.page === page)
			.map((p) => ({
				id: p.id,
				...(p.point ? { point: p.point } : {}),
				...(p.region ? { region: p.region } : {})
			}));
	}

	get busy(): boolean {
		void this.#version;
		return this.#controller.pending().length > 0;
	}

	/** Trifft ein Tipp ein sichtbares Feld? (Umschalten Original/Übersetzung statt Blättern.) */
	hitsField(page: number, point: PagePoint): boolean {
		return blockAt(this.overlayBlocks(page), point) !== undefined;
	}

	/** Zuordnung eines Bildschirmpunkts zu Seite und Punkt auf der Seite. */
	locate(rects: readonly PageRect[], clientX: number, clientY: number) {
		return locateOnPage(rects, clientX, clientY);
	}

	/** Lädt den gespeicherten Bestand der Seiten (beim Öffnen und Blättern). */
	async ensureLoaded(pages: readonly number[]): Promise<void> {
		await Promise.all(pages.map((page) => this.#controller.load(page)));
	}

	/** Übersetzte Seiten dieses Kapitels in der gewählten Sprache (Anzeige im Übersetzungsmenü). */
	translatedPages(): Promise<TranslatedPages> {
		return translatedPages(getRepos(), this.chapterKey, translateService.targetLang);
	}

	// ---- Handlungen -------------------------------------------------------------------------------

	/**
	 * Antippen oder langes Drücken an einem Punkt der Seite. Ein vorhandenes Feld schaltet zwischen Original
	 * und Übersetzung um; sonst übersetzt der Dienst die Blase dort, im Übersetzungsmodus oder bei langem Drücken.
	 */
	async activate(page: number, point: PagePoint, source: 'tap' | 'longPress'): Promise<void> {
		const field = blockAt(this.overlayBlocks(page), point);
		if (field) {
			this.toggleOriginal(field.id);
			return;
		}
		if (!this.mode && source !== 'longPress') return;
		this.#settle(page, await this.#controller.point(page, point));
	}

	/** "Ganze Seite" für die sichtbaren Seiten (im Doppelseitenmodus beide, FR-807). */
	async translatePages(pages: readonly number[]): Promise<void> {
		const outcomes = await Promise.all(pages.map((page) => this.#controller.page(page)));
		pages.forEach((page, index) => {
			const outcome = outcomes[index];
			if (outcome) this.#settle(page, outcome, outcomes.length > 1);
		});
	}

	startRegion(): void {
		this.region = undefined;
		this.regionActive = true;
	}

	setRegion(page: number, rect: Bbox | undefined): void {
		this.region = rect ? { page, rect } : undefined;
	}

	cancelRegion(): void {
		this.regionActive = false;
		this.region = undefined;
	}

	get canConfirmRegion(): boolean {
		return this.region !== undefined && isUsableRegion(this.region.rect);
	}

	async confirmRegion(): Promise<void> {
		const target = this.region;
		if (!target || !isUsableRegion(target.rect)) return;
		this.regionActive = false;
		this.region = undefined;
		this.#settle(target.page, await this.#controller.region(target.page, target.rect));
	}

	/** Bricht laufende Anfragen ab (Blättern, FR-801). */
	cancel(): void {
		this.#controller.cancelAll();
	}

	update(changes: Partial<Pick<ChapterContext, 'targetLang' | 'sourceLang' | 'glossary'>>): void {
		this.#controller.update(changes);
	}

	dispose(): void {
		this.#unsubscribe();
		this.#controller.dispose();
	}

	#settle(page: number, outcome: Outcome, quiet = false): void {
		switch (outcome.kind) {
			case 'translated':
				translateService.noteRequest(outcome.cached);
				this.#present(page);
				break;
			case 'existing':
				this.#present(page);
				break;
			case 'empty':
				if (!quiet) this.#options.onnotice({ kind: 'empty' });
				break;
			case 'failed':
				this.#options.onnotice({ kind: 'failed', error: outcome.error });
				break;
			default:
				break;
		}
	}

	/** Das Ergebnis soll sichtbar werden: Felder wieder ein oder die Liste öffnen. */
	#present(page: number): void {
		if (this.listOnly(page)) {
			this.#options.onlist();
			return;
		}
		this.overlayHidden = false;
	}
}
