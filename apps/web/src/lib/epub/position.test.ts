import { describe, expect, it } from 'vitest';
import {
	clampScroll,
	describePosition,
	findById,
	locateSaved,
	parseScrollId,
	resolveScrollId,
	scrollDeltaTo,
	scrollIdOf,
	topVisibleElement,
	type Rect,
	type TreeAdapter
} from './position.ts';

// Attrappe eines Elementbaums mit festen Rechtecken (Scrollposition 0, Sichtfenster 0..600).
interface N {
	tag: string;
	id?: string;
	top: number;
	height: number;
	kids?: N[];
	parent?: N;
}

function build(node: N, parent?: N): N {
	node.parent = parent;
	for (const k of node.kids ?? []) build(k, node);
	return node;
}

const tree: TreeAdapter<N> = {
	tagName: (n) => n.tag,
	id: (n) => n.id ?? '',
	parent: (n) => n.parent ?? null,
	children: (n) => n.kids ?? []
};

const rect = (n: N): Rect => ({ top: n.top, bottom: n.top + n.height, left: 0, right: 100 });

// Aufbau wie unser Wrapper: Wurzel > div (calibre) > Überschrift, Absätze, Liste.
function sample() {
	const p = (top: number, id?: string): N => ({ tag: 'p', id, top, height: 100 });
	const root = build({
		tag: 'div',
		top: 0,
		height: 2000,
		kids: [
			{
				tag: 'div',
				top: 0,
				height: 2000,
				kids: [
					{ tag: 'style', top: 0, height: 0 },
					{ tag: 'h2', id: 'kap-0', top: 0, height: 100 },
					p(100, 'p-0-1'),
					p(200),
					p(300),
					{
						tag: 'ul',
						top: 400,
						height: 200,
						kids: [
							{ tag: 'li', top: 400, height: 100 },
							{ tag: 'li', top: 500, height: 100, kids: [{ tag: 'a', top: 500, height: 20 }] }
						]
					},
					p(600),
					p(700, 'doppelt'),
					p(800, 'doppelt')
				]
			}
		]
	});
	return root;
}

// Das calibre-div unter der Wurzel; seine Kinder: style, h2, p#p-0-1, p(200), p(300), ul, p(600),
// p#doppelt(700), p#doppelt(800).
const outer = (r: N) => r.kids?.[0] as N;
const child = (r: N, top: number, tag = 'p') =>
	(outer(r).kids ?? []).find((k) => k.top === top && k.tag === tag) as N;

describe('scrollIdOf (Schreiben, Kavita-Form)', () => {
	it('nutzt id("...") für Elemente mit eindeutiger id', () => {
		const root = sample();
		const p1 = child(root, 100);
		expect(scrollIdOf(tree, root, p1)).toBe('id("p-0-1")');
	});

	it('nutzt die id eines Vorfahren und hängt die restlichen Schritte an', () => {
		const root = build({
			tag: 'div',
			top: 0,
			height: 100,
			kids: [
				{
					tag: 'section',
					id: 'abschnitt',
					top: 0,
					height: 100,
					kids: [
						{ tag: 'p', top: 0, height: 10 },
						{ tag: 'p', top: 10, height: 10, kids: [{ tag: 'span', top: 10, height: 10 }] }
					]
				}
			]
		});
		const span = root.kids?.[0]?.kids?.[1]?.kids?.[0] as N;
		expect(scrollIdOf(tree, root, span)).toBe('id("abschnitt")/P[2]/SPAN[1]');
	});

	it('schreibt ohne id Schritte relativ zur Wurzel, gleichnamige Geschwister ab 1 gezählt', () => {
		const root = sample();
		// Das erste <p> hat eine id, zählt als Geschwister aber mit: das Element bei 200 ist das zweite <p>.
		const third = child(root, 200);
		expect(scrollIdOf(tree, root, third)).toBe('//DIV[1]/P[2]');
		const a = child(root, 400, 'ul').kids?.[1]?.kids?.[0] as N;
		expect(a.tag).toBe('a');
		expect(scrollIdOf(tree, root, a)).toBe('//DIV[1]/UL[1]/LI[2]/A[1]');
	});

	it('verwendet keine mehrdeutige id (sonst fände man ein anderes Element)', () => {
		const root = sample();
		const second = child(root, 800);
		expect(second.id).toBe('doppelt');
		expect(scrollIdOf(tree, root, second)).toBe('//DIV[1]/P[6]');
		expect(resolveScrollId(tree, root, scrollIdOf(tree, root, second))).toBe(second);
	});

	it('liefert null für die Wurzel und für fremde Knoten', () => {
		const root = sample();
		expect(scrollIdOf(tree, root, root)).toBeNull();
		const stranger = build({ tag: 'p', top: 0, height: 1 });
		expect(scrollIdOf(tree, root, stranger)).toBeNull();
	});

	it('lässt id-Werte mit Anführungszeichen aus (der Pfad bliebe unlesbar)', () => {
		const root = build({
			tag: 'div',
			top: 0,
			height: 10,
			kids: [{ tag: 'p', id: 'a"b', top: 0, height: 10 }]
		});
		expect(scrollIdOf(tree, root, root.kids?.[0] as N)).toBe('//P[1]');
	});
});

describe('parseScrollId / resolveScrollId (Lesen, auch von Kavitas Weboberfläche)', () => {
	it('liest id(...) in beiden Anführungszeichen, //*[@id=...] und Schritte mit/ohne Index', () => {
		expect(parseScrollId('id("a")')).toEqual({ anchorId: 'a', steps: [] });
		expect(parseScrollId("id('a')/DIV[2]/p")).toEqual({
			anchorId: 'a',
			steps: [
				{ tag: 'DIV', index: 2 },
				{ tag: 'P', index: 1 }
			]
		});
		expect(parseScrollId('//*[@id="x"]/SPAN[3]')).toEqual({
			anchorId: 'x',
			steps: [{ tag: 'SPAN', index: 3 }]
		});
		expect(parseScrollId('/DIV[1]/P[2]')?.steps).toHaveLength(2);
		expect(parseScrollId('BODY/DIV[1]')?.steps).toHaveLength(2);
	});

	it('weist leere und unlesbare Werte ab', () => {
		for (const bad of [
			null,
			undefined,
			'',
			'   ',
			'//',
			'id("")',
			'DIV[a]',
			'//DIV[1]/(x)',
			'p[1]]'
		]) {
			expect(parseScrollId(bad), String(bad)).toBeNull();
		}
	});

	it('findet geschriebene Pfade wieder (Hin- und Rückweg über alle Elemente)', () => {
		const root = sample();
		const all: N[] = [];
		const visit = (n: N) => n.kids?.forEach((k) => (all.push(k), visit(k)));
		visit(root);
		for (const node of all) {
			const id = scrollIdOf(tree, root, node);
			expect(id, node.tag).not.toBeNull();
			expect(resolveScrollId(tree, root, id), `${node.tag} ${id}`).toBe(node);
		}
	});

	it('toleriert ein anderes Gerüst-Präfix (längster passender Rest)', () => {
		const root = sample();
		const target = child(root, 200);
		expect(
			resolveScrollId(tree, root, '//BODY/DIV[1]/APP[1]/DIV[1]/DIV[1]/P[2]'),
			'Präfix der Weboberfläche'
		).toBe(target);
		expect(resolveScrollId(tree, root, '/DIV[1]/P[2]')).toBe(target);
		expect(resolveScrollId(tree, root, 'DIV[1]/P[2]')).toBe(target);
	});

	it('fällt bei abbrechendem Pfad unter einem Anker auf das tiefste erreichte Element zurück', () => {
		const root = sample();
		expect(resolveScrollId(tree, root, 'id("p-0-1")/SPAN[9]')).toBe(child(root, 100));
		expect(resolveScrollId(tree, root, 'id("p-0-1")/SPAN[9]/A[1]')).toBe(child(root, 100));
		expect(findById(tree, root, 'kap-0')).toBe(child(root, 0, 'h2'));
	});

	it('liefert null, wenn nichts passt (dann gilt nur die Seite)', () => {
		const root = sample();
		expect(resolveScrollId(tree, root, 'id("gibt-es-nicht")')).toBeNull();
		expect(resolveScrollId(tree, root, '//TABLE[1]/TR[4]')).toBeNull();
		expect(resolveScrollId(tree, root, null)).toBeNull();
	});
});

describe('topVisibleElement / describePosition', () => {
	const viewportAt = (top: number): Rect => ({ top, bottom: top + 300, left: 0, right: 100 });

	it('wählt das Element, das am weitesten oben im Sichtfenster beginnt', () => {
		const root = sample();
		const top = topVisibleElement(tree, root, rect, viewportAt(200));
		expect(top?.node.top).toBe(200);
		expect(top?.node.tag).toBe('p');
		expect(top?.offset).toBe(0);
	});

	it('nimmt bei gleichem Anfang das tiefste Element (nicht den umgebenden Container)', () => {
		const root = sample();
		const top = topVisibleElement(tree, root, rect, viewportAt(400));
		expect(top?.node.tag).toBe('li');
		const deeper = topVisibleElement(tree, root, rect, viewportAt(500));
		expect(deeper?.node.tag).toBe('a');
	});

	it('überspringt Elemente ohne Ausdehnung und Nicht-Kandidaten (style)', () => {
		const root = sample();
		const top = topVisibleElement(tree, root, rect, viewportAt(0));
		expect(top?.node.tag).toBe('h2');
	});

	it('nimmt einen Absatz, der den oberen Rand überspannt, samt Versatz', () => {
		const root = build({
			tag: 'div',
			top: 0,
			height: 3000,
			kids: [{ tag: 'p', top: 0, height: 3000 }]
		});
		const top = topVisibleElement(tree, root, rect, viewportAt(750));
		expect(top?.node.tag).toBe('p');
		expect(top?.offset).toBe(750);
	});

	it('liefert null, wenn nichts sichtbar ist', () => {
		const root = sample();
		expect(topVisibleElement(tree, root, rect, viewportAt(5000))).toBeNull();
		expect(describePosition(tree, root, rect, viewportAt(5000))).toEqual({
			scrollId: null,
			offset: 0
		});
	});

	it('rechnet im Spaltenmodus entlang der waagerechten Achse', () => {
		const col = (id: string, left: number): N & { left: number } => ({
			tag: 'p',
			id,
			top: 0,
			height: 100,
			left
		});
		const root = build({
			tag: 'div',
			top: 0,
			height: 100,
			kids: [col('a', 0), col('b', 400), col('c', 800)]
		});
		const horizontal = (n: N): Rect => {
			const left = (n as N & { left?: number }).left ?? 0;
			return { top: 0, bottom: 100, left, right: left + 380 };
		};
		const view: Rect = { top: 0, bottom: 100, left: 400, right: 780 };
		const top = topVisibleElement(tree, root, horizontal, view, 'horizontal');
		expect(top?.node.id).toBe('b');
		expect(describePosition(tree, root, horizontal, view, 'horizontal').scrollId).toBe('id("b")');
	});

	it('ergibt die bookScrollId der obersten sichtbaren Stelle', () => {
		const root = sample();
		expect(describePosition(tree, root, rect, viewportAt(100))).toEqual({
			scrollId: 'id("p-0-1")',
			offset: 0
		});
		expect(describePosition(tree, root, rect, viewportAt(200)).scrollId).toBe('//DIV[1]/P[2]');
	});
});

describe('Wiederherstellen', () => {
	it('findet die gespeicherte Stelle und berechnet die Verschiebung', () => {
		const root = sample();
		const saved = locateSaved(tree, root, { scrollId: '//DIV[1]/P[2]', offset: 30 });
		expect(saved?.node.top).toBe(200);
		const view: Rect = { top: 0, bottom: 300, left: 0, right: 100 };
		const delta = scrollDeltaTo(rect(saved?.node as N), view, saved?.offset);
		expect(delta).toBe(230);
		expect(scrollDeltaTo(rect(saved?.node as N), view, -5)).toBe(200);
	});

	it('gibt null zurück, wenn die Stelle nicht mehr da ist', () => {
		expect(locateSaved(tree, sample(), { scrollId: 'id("weg")' })).toBeNull();
		expect(locateSaved(tree, sample(), { scrollId: null })).toBeNull();
	});

	it('begrenzt die Scrollposition', () => {
		expect(clampScroll(-10, 500)).toBe(0);
		expect(clampScroll(900, 500)).toBe(500);
		expect(clampScroll(100, -5)).toBe(0);
	});

	it('trifft nach Speichern und Laden dasselbe Element (Hin- und Rückweg)', () => {
		const root = sample();
		const view: Rect = { top: 300, bottom: 600, left: 0, right: 100 };
		const written = describePosition(tree, root, rect, view);
		// Neues Laden: gleicher Inhalt, frischer Baum.
		const reopened = sample();
		const found = locateSaved(tree, reopened, written);
		const expected = topVisibleElement(tree, reopened, rect, view);
		expect(found?.node).toBe(expected?.node);
	});
});
