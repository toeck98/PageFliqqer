// Seitenplan (T-201, FR-203, FR-609): Aus der Seitenliste, Leserichtung, Layout, Versatz und der
// Option "Titelseite einzeln" ergibt sich die Folge der Ansichten (Spreads). Reine Funktionen ohne
// Abhängigkeiten; alles ist nullbasiert.
//
// Regeln:
//  - Jede Seite kommt in genau einer Ansicht vor, in aufsteigender Reihenfolge der Ansichten.
//  - Breite Seiten (isWide) stehen immer allein. Danach beginnt die Paarbildung neu.
//  - Die ersten `coverAlone + offset` Seiten stehen allein (Titelseite einzeln, Versatz der Paarbildung);
//    erst danach werden Seiten paarweise gebildet.
//  - Doppelseiten gibt es nur im Layout 'double' bei den Richtungen 'ltr' und 'rtl'. In allen anderen
//    Fällen (einzeln, scroll, vertikal, webtoon) besteht jede Ansicht aus einer Seite.
//  - `pages` einer Ansicht steht in Anzeigereihenfolge von links nach rechts: bei 'rtl' die höhere
//    Seitennummer links, die niedrigere rechts.

export type ReadingDirection = 'ltr' | 'rtl' | 'vertical' | 'webtoon';
export type PageLayout = 'single' | 'double' | 'scroll';

/** Das, was der Plan von einer Seite wissen muss. */
export interface PageShape {
	/** Breite Seiten (Doppelseite im Scan) stehen allein. */
	isWide: boolean;
}

export interface SpreadOptions {
	direction: ReadingDirection;
	layout: PageLayout;
	/** Paarbildung um eine Seite verschieben (FR-609). */
	offset: boolean;
	/** Die erste Seite (Titelseite) steht allein. */
	coverAlone: boolean;
}

export interface Spread {
	/** Position in der Folge, ab 0. */
	index: number;
	/** Seitennummern in Anzeigereihenfolge von links nach rechts; eine oder zwei. */
	pages: number[];
	/** Niedrigste Seitennummer der Ansicht (Bezugspunkt für den Lesefortschritt). */
	first: number;
	/** Höchste Seitennummer der Ansicht. */
	last: number;
}

/** Ob die Optionen überhaupt Doppelseiten erzeugen. */
export function isDoubleMode(options: Pick<SpreadOptions, 'direction' | 'layout'>): boolean {
	return (
		options.layout === 'double' && (options.direction === 'ltr' || options.direction === 'rtl')
	);
}

/** Seitenliste ohne Maße (alle Seiten gelten als nicht breit). */
export function plainPages(count: number): PageShape[] {
	return Array.from({ length: Math.max(0, Math.floor(count)) }, () => ({ isWide: false }));
}

export interface SpreadPlan {
	readonly pageCount: number;
	readonly spreads: readonly Spread[];
	/** Index der Ansicht, in der die Seite steht; Werte außerhalb werden auf den Rand gezogen. -1 bei leerem Plan. */
	spreadOf(page: number): number;
	/** Niedrigste Seitennummer der Ansicht; Indizes außerhalb werden auf den Rand gezogen. -1 bei leerem Plan. */
	firstPageOf(spreadIndex: number): number;
}

/** Berechnet die Folge der Ansichten. */
export function buildSpreads(pages: readonly PageShape[], options: SpreadOptions): Spread[] {
	const count = pages.length;
	const spreads: Spread[] = [];
	const push = (first: number, second?: number): void => {
		if (second === undefined) {
			spreads.push({ index: spreads.length, pages: [first], first, last: first });
			return;
		}
		// first < second; bei rechts-nach-links steht die niedrigere Seite rechts.
		spreads.push({
			index: spreads.length,
			pages: options.direction === 'rtl' ? [second, first] : [first, second],
			first,
			last: second
		});
	};

	if (!isDoubleMode(options)) {
		for (let page = 0; page < count; page++) push(page);
		return spreads;
	}

	const lead = (options.coverAlone ? 1 : 0) + (options.offset ? 1 : 0);
	let page = 0;
	while (page < count) {
		const wide = pages[page]?.isWide ?? false;
		const next = page + 1;
		const pairs = page >= lead && !wide && next < count && !(pages[next]?.isWide ?? false);
		if (pairs) {
			push(page, next);
			page += 2;
		} else {
			push(page);
			page += 1;
		}
	}
	return spreads;
}

/** Plan samt Umrechnung zwischen Seitennummer und Ansichtsindex. */
export function createSpreadPlan(pages: readonly PageShape[], options: SpreadOptions): SpreadPlan {
	const spreads = buildSpreads(pages, options);
	const pageCount = pages.length;
	const indexOfPage = new Int32Array(pageCount);
	for (const spread of spreads) {
		for (const page of spread.pages) indexOfPage[page] = spread.index;
	}
	return {
		pageCount,
		spreads,
		spreadOf(page) {
			if (pageCount === 0) return -1;
			const clamped = Math.min(Math.max(Math.trunc(page), 0), pageCount - 1);
			return indexOfPage[clamped] ?? -1;
		},
		firstPageOf(spreadIndex) {
			if (spreads.length === 0) return -1;
			const clamped = Math.min(Math.max(Math.trunc(spreadIndex), 0), spreads.length - 1);
			return spreads[clamped]?.first ?? -1;
		}
	};
}
