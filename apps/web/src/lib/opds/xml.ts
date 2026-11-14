// Kleiner XML-Leser für OPDS-Feeds (T-903, NFR-07).
//
// Warum kein DOMParser? Die Parser-Tests laufen unter Node ohne DOM (wie die übrige Kernlogik), und der
// Leser soll in jeder Umgebung gleich arbeiten. Ein Atom-Feed braucht nur einen kleinen Ausschnitt von XML:
// Elemente, Attribute, Namensräume, Text, CDATA und Kommentare. Alles andere wird abgelehnt:
//   - DOCTYPE und benutzerdefinierte Entitäten (keine Entity-Expansion, kein "Billion laughs"),
//   - mehr als MAX_DEPTH verschachtelte Ebenen oder mehr als MAX_BYTES Zeichen,
//   - unbekannte Namensraum-Präfixe und nicht geschlossene Elemente.
// Entitäten &amp; &lt; &gt; &quot; &apos; und Zeichenverweise (&#10; &#xA;) werden aufgelöst; der Text ist
// danach reiner Text und wird von der Oberfläche nie als HTML eingesetzt.

export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_DEPTH = 64;

export class XmlParseError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'XmlParseError';
	}
}

export interface XmlElement {
	/** Lokaler Name ohne Präfix. */
	name: string;
	/** Namensraum-URI ('' ohne Namensraum). */
	ns: string;
	/** Attribute nach "{ns}name" (ns leer für Attribute ohne Präfix). */
	attrs: ReadonlyMap<string, string>;
	children: XmlElement[];
	/** Zusammengefasster direkter Text (ohne den der Kinder), getrimmt. */
	text: string;
}

/** Schlüssel eines Attributs in `XmlElement.attrs`. */
export const attrKey = (name: string, ns = ''): string => (ns ? `{${ns}}${name}` : name);

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const NAME_START = /[A-Za-z_:À-￿]/;
const NAME_CHAR = /[A-Za-z0-9_:.\-·À-￿]/;

const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
	if (!text.includes('&')) return text;
	return text.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (_all, body: string) => {
		if (body.startsWith('#')) {
			const code = body[1] === 'x' ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
			// Steuerzeichen außer Tab, Zeilenumbruch und Wagenrücklauf sind in XML 1.0 verboten.
			if (
				!Number.isInteger(code) ||
				code > 0x10ffff ||
				(code < 0x20 && code !== 9 && code !== 10 && code !== 13) ||
				(code >= 0xd800 && code <= 0xdfff)
			) {
				throw new XmlParseError(`ungültiger Zeichenverweis &${body};`);
			}
			return String.fromCodePoint(code);
		}
		const value = PREDEFINED[body];
		if (value === undefined) throw new XmlParseError(`unbekannte Entität &${body};`);
		return value;
	});
}

interface RawElement {
	qname: string;
	attrs: [string, string][];
	children: RawElement[];
	text: string[];
	selfClosing: boolean;
}

/** Zerlegt Text in Elemente, noch ohne Namensräume aufzulösen. */
function tokenize(input: string): RawElement {
	let pos = 0;
	const stack: RawElement[] = [];
	let root: RawElement | undefined;

	const fail = (message: string): never => {
		throw new XmlParseError(`${message} (Position ${pos})`);
	};

	function skipSpace(): void {
		while (pos < input.length && /\s/.test(input[pos] as string)) pos++;
	}

	function readName(): string {
		const start = pos;
		if (!NAME_START.test(input[pos] ?? '')) fail('Name erwartet');
		pos++;
		while (pos < input.length && NAME_CHAR.test(input[pos] as string)) pos++;
		return input.slice(start, pos);
	}

	function readAttributeValue(): string {
		const quote = input[pos];
		if (quote !== '"' && quote !== "'") fail('Anführungszeichen erwartet');
		const end = input.indexOf(quote as string, pos + 1);
		if (end < 0) fail('Attributwert nicht beendet');
		const raw = input.slice(pos + 1, end);
		if (raw.includes('<')) fail('"<" im Attributwert');
		pos = end + 1;
		// Zeilenumbrüche und Tabs im Attributwert gelten als Leerzeichen (XML 1.0, 3.3.3).
		return decodeEntities(raw.replace(/[\t\n\r]/g, ' '));
	}

	while (pos < input.length) {
		if (input[pos] !== '<') {
			const next = input.indexOf('<', pos);
			const end = next < 0 ? input.length : next;
			const text = input.slice(pos, end);
			const top = stack[stack.length - 1];
			if (top) top.text.push(decodeEntities(text));
			else if (text.trim() !== '') fail('Text außerhalb des Wurzelelements');
			pos = end;
			continue;
		}
		if (input.startsWith('<!--', pos)) {
			const end = input.indexOf('-->', pos + 4);
			if (end < 0) fail('Kommentar nicht beendet');
			pos = end + 3;
			continue;
		}
		if (input.startsWith('<![CDATA[', pos)) {
			const end = input.indexOf(']]>', pos + 9);
			if (end < 0) fail('CDATA nicht beendet');
			const top = stack[stack.length - 1];
			if (!top) fail('CDATA außerhalb des Wurzelelements');
			top?.text.push(input.slice(pos + 9, end));
			pos = end + 3;
			continue;
		}
		if (input.startsWith('<?', pos)) {
			const end = input.indexOf('?>', pos + 2);
			if (end < 0) fail('Verarbeitungsanweisung nicht beendet');
			pos = end + 2;
			continue;
		}
		if (input.startsWith('<!', pos)) fail('DOCTYPE und Deklarationen sind nicht erlaubt');
		if (input.startsWith('</', pos)) {
			pos += 2;
			const name = readName();
			skipSpace();
			if (input[pos] !== '>') fail('">" erwartet');
			pos++;
			const open = stack.pop();
			if (!open || open.qname !== name) fail(`</${name}> passt zu keinem offenen Element`);
			continue;
		}

		// Start-Tag
		pos++;
		const qname = readName();
		const element: RawElement = { qname, attrs: [], children: [], text: [], selfClosing: false };
		for (;;) {
			skipSpace();
			const c = input[pos];
			if (c === undefined) fail('Tag nicht beendet');
			if (c === '>') {
				pos++;
				break;
			}
			if (c === '/' && input[pos + 1] === '>') {
				element.selfClosing = true;
				pos += 2;
				break;
			}
			const name = readName();
			skipSpace();
			if (input[pos] !== '=') fail('"=" erwartet');
			pos++;
			skipSpace();
			if (element.attrs.some(([n]) => n === name)) fail(`Attribut ${name} doppelt`);
			element.attrs.push([name, readAttributeValue()]);
		}
		const parent = stack[stack.length - 1];
		if (parent) parent.children.push(element);
		else if (root) fail('mehr als ein Wurzelelement');
		else root = element;
		if (!element.selfClosing) {
			stack.push(element);
			if (stack.length > MAX_DEPTH) fail('Verschachtelung zu tief');
		}
	}
	if (stack.length > 0) fail(`<${stack[stack.length - 1]?.qname}> nicht geschlossen`);
	if (!root) throw new XmlParseError('kein Wurzelelement');
	return root;
}

type Scope = ReadonlyMap<string, string>;

function resolve(raw: RawElement, parent: Scope): XmlElement {
	const scope = new Map(parent);
	for (const [name, value] of raw.attrs) {
		if (name === 'xmlns') scope.set('', value);
		else if (name.startsWith('xmlns:')) scope.set(name.slice(6), value);
	}
	const split = (qname: string, isAttribute: boolean): { ns: string; local: string } => {
		const index = qname.indexOf(':');
		if (index < 0) {
			// Attribute ohne Präfix liegen in keinem Namensraum; Elemente im Standard-Namensraum.
			return { ns: isAttribute ? '' : (scope.get('') ?? ''), local: qname };
		}
		const prefix = qname.slice(0, index);
		const ns = prefix === 'xml' ? XML_NS : scope.get(prefix);
		if (ns === undefined) throw new XmlParseError(`unbekanntes Namensraum-Präfix "${prefix}"`);
		return { ns, local: qname.slice(index + 1) };
	};

	const { ns, local } = split(raw.qname, false);
	const attrs = new Map<string, string>();
	for (const [name, value] of raw.attrs) {
		if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
		const a = split(name, true);
		attrs.set(attrKey(a.local, a.ns), value);
	}
	return {
		name: local,
		ns,
		attrs,
		children: raw.children.map((child) => resolve(child, scope)),
		text: raw.text.join('').trim()
	};
}

/** Liest ein XML-Dokument und liefert das Wurzelelement. Wirft XmlParseError bei jedem Verstoß. */
export function parseXml(input: string): XmlElement {
	if (input.length > MAX_BYTES) throw new XmlParseError('Dokument zu groß');
	// Ein Byte-Order-Mark am Anfang gehört nicht zum Dokument.
	const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
	return resolve(tokenize(text), new Map());
}

/** Direkte Kinder mit diesem Namen (und optional Namensraum). */
export function childrenNamed(element: XmlElement, name: string, ns?: string): XmlElement[] {
	return element.children.filter((c) => c.name === name && (ns === undefined || c.ns === ns));
}

export function childNamed(element: XmlElement, name: string, ns?: string): XmlElement | undefined {
	return childrenNamed(element, name, ns)[0];
}

export function attr(element: XmlElement, name: string, ns = ''): string | undefined {
	return element.attrs.get(attrKey(name, ns));
}
