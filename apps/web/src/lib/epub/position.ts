// Lesestand im EPUB: bookScrollId ermitteln und wiederfinden (T-506, FR-505, D-08;
// Format und Algorithmus siehe docs/adr/D-08-epub.md).
//
// Kavita speichert die Stelle in einer Buchseite als `bookScrollId`: den XPath des obersten sichtbaren
// Elements (ReaderService.getXPathTo der Weboberfläche). Hat das Element oder ein Vorfahr eine id,
// lautet der Pfad `id("<id>")` plus die restlichen Schritte `/TAG[n]`; sonst Schritte `TAG[n]` ab der
// Wurzel. Wir schreiben den Pfad relativ zum Inhaltselement (die Wurzel: Wrapper mit den Klassen
// reading-section und book-content), ohne Gerüst-Präfix, in der Form `//TAG[n]/TAG[n]`.
//
// Alles hier ist rein: Der Baum wird über einen Adapter gelesen (domTree für echte Elemente, im
// Test eine Attrappe), Maße kommen als Rechtecke. Kein DOM, kein document.evaluate, daher auch im
// Shadow DOM und unter Node ausführbar (NFR-07).

/** Zugriff auf einen Elementbaum. Für DOM-Elemente: domTree. */
export interface TreeAdapter<N> {
	tagName(node: N): string;
	id(node: N): string;
	parent(node: N): N | null;
	/** Element-Kinder in Dokumentreihenfolge (keine Text- oder Kommentarknoten). */
	children(node: N): readonly N[];
}

/** Adapter für DOM-Elemente, auch innerhalb eines Shadow DOM. */
export const domTree: TreeAdapter<Element> = {
	tagName: (el) => el.tagName,
	id: (el) => el.id,
	parent: (el) => el.parentElement,
	children: (el) => Array.from(el.children)
};

export interface Rect {
	top: number;
	bottom: number;
	left: number;
	right: number;
}

export type Axis = 'vertical' | 'horizontal';

/** Elemente, aus denen die oberste sichtbare Stelle gewählt wird (Kavitas Liste plus gängige Blöcke). */
export const CANDIDATE_TAGS = new Set([
	'DIV',
	'P',
	'UL',
	'OL',
	'LI',
	'A',
	'IMG',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6',
	'SPAN',
	'BLOCKQUOTE',
	'SECTION',
	'FIGURE',
	'PRE',
	'TABLE',
	'TR'
]);

const upper = (tag: string) => tag.toUpperCase();

/** Alle Nachfahren in Dokumentreihenfolge (ohne die Wurzel selbst). */
function* descendants<N>(tree: TreeAdapter<N>, root: N): Generator<N> {
	const stack: N[] = [...tree.children(root)].reverse();
	while (stack.length > 0) {
		const node = stack.pop() as N;
		yield node;
		const kids = tree.children(node);
		for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i] as N);
	}
}

/** Erstes Element mit dieser id unterhalb der Wurzel (die Wurzel eingeschlossen). */
export function findById<N>(tree: TreeAdapter<N>, root: N, id: string): N | null {
	if (id === '') return null;
	if (tree.id(root) === id) return root;
	for (const node of descendants(tree, root)) if (tree.id(node) === id) return node;
	return null;
}

// ---- Pfad schreiben -------------------------------------------------------------------------

/** Schritt `TAG[n]`: n zählt gleichnamige Geschwister ab 1. */
function stepOf<N>(tree: TreeAdapter<N>, node: N, parent: N): string {
	const tag = upper(tree.tagName(node));
	let index = 0;
	for (const sibling of tree.children(parent)) {
		if (upper(tree.tagName(sibling)) === tag) index++;
		if (sibling === node) return `${tag}[${index}]`;
	}
	return `${tag}[1]`;
}

/** Präfix einer Kennung in `id("...")`: Anführungszeichen in der id machen den Pfad unbrauchbar, dann ohne. */
const idStep = (id: string) => `id("${id}")`;
const usableId = (id: string) => id !== '' && !/["\\]/.test(id);

/**
 * bookScrollId eines Elements relativ zur Wurzel (Wurzel: Inhaltselement der Buchseite). Null, wenn das
 * Element die Wurzel selbst ist oder nicht darunter liegt (dann gilt nur die Seitenzahl).
 */
export function scrollIdOf<N>(tree: TreeAdapter<N>, root: N, node: N): string | null {
	if (node === root) return null;
	const steps: string[] = [];
	let current: N | null = node;
	while (current !== null && current !== root) {
		const id = tree.id(current);
		// Eine id gilt nur, wenn sie unter der Wurzel eindeutig ist (sonst findet man ein anderes Element).
		if (usableId(id) && findById(tree, root, id) === current) {
			return [idStep(id), ...steps].join('/');
		}
		const parent: N | null = tree.parent(current);
		if (parent === null) return null;
		steps.unshift(stepOf(tree, current, parent));
		current = parent;
	}
	if (current !== root || steps.length === 0) return null;
	return `//${steps.join('/')}`;
}

// ---- Pfad lesen -----------------------------------------------------------------------------

export interface PathStep {
	/** Großgeschrieben. */
	tag: string;
	/** Ab 1. */
	index: number;
}

export interface ParsedScrollId {
	/** id des Ankers, wenn der Pfad mit id("...") beginnt. */
	anchorId: string | null;
	steps: PathStep[];
}

const STEP = /^([A-Za-z][\w:.-]*)(?:\[(\d+)\])?$/;
const ID_FUNCTION = /^id\(\s*(?:"([^"]*)"|'([^']*)')\s*\)/;
const ID_PREDICATE = /^\/\/\*\[@id=(?:"([^"]*)"|'([^']*)')\]/;

/**
 * Zerlegt eine bookScrollId (auch eine, die die Weboberfläche geschrieben hat). Führendes `//` oder `/`
 * und fehlende Indizes werden toleriert. Null bei leerem oder nicht lesbarem Wert.
 */
export function parseScrollId(value: string | null | undefined): ParsedScrollId | null {
	if (value === null || value === undefined) return null;
	let rest = value.trim();
	if (rest === '') return null;

	let anchorId: string | null = null;
	const idMatch = ID_FUNCTION.exec(rest) ?? ID_PREDICATE.exec(rest);
	if (idMatch) {
		anchorId = idMatch[1] ?? idMatch[2] ?? '';
		rest = rest.slice(idMatch[0].length);
		if (anchorId === '') return null;
	} else {
		rest = rest.replace(/^\/{1,2}/, '');
	}

	const steps: PathStep[] = [];
	for (const part of rest.split('/')) {
		if (part === '') continue;
		const m = STEP.exec(part);
		if (!m) return null;
		steps.push({ tag: upper(m[1] as string), index: m[2] ? Number(m[2]) : 1 });
	}
	if (anchorId === null && steps.length === 0) return null;
	return { anchorId, steps };
}

/** Folgt den Schritten ab `start`; liefert Knoten und Zahl der erreichten Schritte. */
function walk<N>(tree: TreeAdapter<N>, start: N, steps: readonly PathStep[]) {
	let node = start;
	let reached = 0;
	for (const step of steps) {
		let count = 0;
		let next: N | null = null;
		for (const child of tree.children(node)) {
			if (upper(tree.tagName(child)) !== step.tag) continue;
			count++;
			if (count === step.index) {
				next = child;
				break;
			}
		}
		if (next === null) break;
		node = next;
		reached++;
	}
	return { node, reached };
}

/**
 * Findet das Element zu einer bookScrollId unterhalb der Wurzel.
 *  1. Mit id(...): Element mit dieser id, dann die Schritte darunter.
 *  2. Ohne id: Pfad ab der Wurzel. Passt er nicht (anderes Gerüst-Präfix, etwa von der Weboberfläche
 *     geschrieben), werden führende Schritte nacheinander weggelassen (längster passender Rest).
 *  3. Bricht ein Pfad unter einem Anker ab, gilt das tiefste erreichte Element (Abweichung höchstens
 *     der Rest des Absatzes).
 * Null, wenn nichts passt; dann bleibt es bei der Seitenzahl.
 */
export function resolveScrollId<N>(
	tree: TreeAdapter<N>,
	root: N,
	value: string | null | undefined
): N | null {
	const parsed = parseScrollId(value);
	if (!parsed) return null;
	const { anchorId, steps } = parsed;

	if (anchorId !== null) {
		const anchor = findById(tree, root, anchorId);
		if (anchor === null) return null;
		return walk(tree, anchor, steps).node;
	}
	for (let skip = 0; skip < steps.length; skip++) {
		const rest = steps.slice(skip);
		const { node, reached } = walk(tree, root, rest);
		if (reached === rest.length) return node;
	}
	return null;
}

// ---- Sichtbare Stelle -----------------------------------------------------------------------

export interface TopElement<N> {
	node: N;
	/** Wie weit der Bildschirmrand schon in das Element hineinragt (Pixel, >= 0); nur lokal gespeichert. */
	offset: number;
}

const start = (r: Rect, axis: Axis) => (axis === 'vertical' ? r.top : r.left);
const end = (r: Rect, axis: Axis) => (axis === 'vertical' ? r.bottom : r.right);

/**
 * Das oberste sichtbare Element: unter den Kandidaten (CANDIDATE_TAGS) dasjenige, dessen Anfang im
 * Sichtfenster liegt und am weitesten oben (bzw. links im Spaltenmodus) beginnt; bei gleichem Anfang
 * das tiefste. Beginnt kein Kandidat im Fenster (ein langer Absatz füllt es), gilt der letzte, der
 * den Rand überspannt. Elemente ohne Ausdehnung zählen nicht.
 */
export function topVisibleElement<N>(
	tree: TreeAdapter<N>,
	root: N,
	rectOf: (node: N) => Rect,
	viewport: Rect,
	axis: Axis = 'vertical'
): TopElement<N> | null {
	const from = start(viewport, axis);
	const to = end(viewport, axis);
	let best: { node: N; at: number } | null = null;
	let spanning: N | null = null;

	for (const node of descendants(tree, root)) {
		if (!CANDIDATE_TAGS.has(upper(tree.tagName(node)))) continue;
		const rect = rectOf(node);
		const a = start(rect, axis);
		const b = end(rect, axis);
		if (b <= a) continue;
		if (a >= from && a < to) {
			// Dokumentreihenfolge: bei gleichem Anfang gewinnt der spätere (tiefere) Knoten.
			if (best === null || a <= best.at) best = { node, at: a };
		} else if (a < from && b > from) {
			spanning = node;
		}
	}
	if (best) return { node: best.node, offset: 0 };
	if (spanning !== null) {
		return { node: spanning, offset: Math.max(0, from - start(rectOf(spanning), axis)) };
	}
	return null;
}

export interface DescribedPosition {
	/** bookScrollId zum Speichern (Kavita-kompatibel) oder null: nur die Seite gilt. */
	scrollId: string | null;
	/** Pixel, die das Element schon über den Rand hinausragt; nur lokal, nicht an Kavita. */
	offset: number;
}

/** Ermittelt die Lesestelle der angezeigten Buchseite (oberstes sichtbares Element → bookScrollId). */
export function describePosition<N>(
	tree: TreeAdapter<N>,
	root: N,
	rectOf: (node: N) => Rect,
	viewport: Rect,
	axis: Axis = 'vertical'
): DescribedPosition {
	const top = topVisibleElement(tree, root, rectOf, viewport, axis);
	if (!top) return { scrollId: null, offset: 0 };
	return { scrollId: scrollIdOf(tree, root, top.node), offset: top.offset };
}

/**
 * Um wie viel die Ansicht verschoben werden muss (zur aktuellen Scrollposition addieren), damit der
 * Anfang des Elements plus `offset` am Anfang des Sichtfensters liegt.
 */
export function scrollDeltaTo(
	rect: Rect,
	viewport: Rect,
	offset = 0,
	axis: Axis = 'vertical'
): number {
	return start(rect, axis) + Math.max(0, offset) - start(viewport, axis);
}

/** Begrenzt eine Scrollposition auf den gültigen Bereich. */
export function clampScroll(position: number, max: number): number {
	return Math.min(Math.max(position, 0), Math.max(max, 0));
}

/** Wird beim Öffnen gebraucht: Ziel der gespeicherten Stelle (Element und Versatz) oder null. */
export function locateSaved<N>(
	tree: TreeAdapter<N>,
	root: N,
	saved: { scrollId: string | null | undefined; offset?: number }
): TopElement<N> | null {
	const node = resolveScrollId(tree, root, saved.scrollId);
	return node === null ? null : { node, offset: Math.max(0, saved.offset ?? 0) };
}
