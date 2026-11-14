// Kleiner HTML-Scanner ohne DOM (T-502, D-08, D-19).
//
// Zerlegt HTML in Tags und Rohtext-Inhalte und erlaubt, Attributwerte, Tags und den Inhalt von
// <style> umzuschreiben, ohne dass ein DOM nötig ist. Er wird an zwei Stellen gebraucht, die ohne
// DOM laufen müssen (Download-Handler im Test, Umschreiben beim Speichern):
//  - resources.ts: Ressourcen-URLs erfassen und auf lokale Verweise umschreiben,
//  - sanitize.ts: Vorstufe vor DOMPurify (scrubHtml).
//
// Der Scanner ist KEIN Sanitizer und ersetzt DOMPurify nicht. Nicht umgeschriebener Text wird
// unverändert durchgereicht, damit gespeichertes HTML dem gelieferten so nah wie möglich bleibt.

/** Elemente, deren Inhalt der HTML-Parser als Rohtext liest (kein Tag darin). */
const RAW_TEXT = new Set([
	'script',
	'style',
	'textarea',
	'title',
	'iframe',
	'noembed',
	'noframes',
	'xmp'
]);

export type TagAction = 'keep' | 'drop' | 'drop-content';

export interface HtmlTransform {
	/**
	 * Entscheidet über ein Start- oder End-Tag. 'drop' entfernt nur das Tag, 'drop-content' bei
	 * Rohtext-Elementen (script, iframe, ...) auch den Inhalt bis zum End-Tag.
	 */
	tag?(name: string, closing: boolean): TagAction;
	/**
	 * Attributwert eines Start-Tags (Name klein, Wert Entity-dekodiert). string: neuer Wert,
	 * null: Attribut entfernen, undefined: unverändert.
	 */
	attr?(tag: string, name: string, value: string): string | null | undefined;
	/** Inhalt eines <style>-Elements (Rohtext). */
	style?(css: string): string;
}

const NAMED_ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	// Schreibweisen, mit denen "javascript:" verschleiert wird (java&colon;script, java&Tab;script).
	colon: ':',
	tab: '\t',
	newline: '\n',
	nbsp: ' ',
	sol: '/',
	lpar: '(',
	rpar: ')'
};

/** Dekodiert numerische und die wenigen benannten Entities, die für URLs eine Rolle spielen. */
export function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (match, body: string) => {
		if (body.startsWith('#')) {
			const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
			if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '\u{FFFD}';
			return String.fromCodePoint(code);
		}
		return NAMED_ENTITIES[body.toLowerCase()] ?? match;
	});
}

/** Maskiert einen Wert für ein Attribut in doppelten Anführungszeichen. */
export function escapeAttr(value: string): string {
	return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

interface ParsedAttr {
	name: string;
	/** Entity-dekodiert; leer ohne Wert. */
	value: string;
	hasValue: boolean;
}

interface ParsedTag {
	/** Index hinter dem schließenden ">" (oder Textende bei unvollständigem Tag). */
	end: number;
	complete: boolean;
	attrs: ParsedAttr[];
	selfClosing: boolean;
}

/** Liest die Attribute eines Start-Tags ab dem Index hinter dem Tagnamen. */
function parseAttrs(html: string, from: number): ParsedTag {
	const attrs: ParsedAttr[] = [];
	let i = from;
	let selfClosing = false;
	const n = html.length;
	while (i < n) {
		const c = html[i] as string;
		if (c === '>') return { end: i + 1, complete: true, attrs, selfClosing };
		if (c === '/') {
			selfClosing = html[i + 1] === '>';
			i++;
			continue;
		}
		if (/\s/.test(c)) {
			i++;
			continue;
		}
		selfClosing = false;
		// Attributname: bis Leerraum, "/", ">" oder "=" (ein führendes "=" gehört zum Namen).
		let j = i + 1;
		while (j < n && !/[\s/>=]/.test(html[j] as string)) j++;
		const name = html.slice(i, j).toLowerCase();
		i = j;
		while (i < n && /\s/.test(html[i] as string)) i++;
		if (html[i] !== '=') {
			attrs.push({ name, value: '', hasValue: false });
			continue;
		}
		i++;
		while (i < n && /\s/.test(html[i] as string)) i++;
		let raw: string;
		const q = html[i];
		if (q === '"' || q === "'") {
			const close = html.indexOf(q, i + 1);
			if (close === -1) return { end: n, complete: false, attrs, selfClosing };
			raw = html.slice(i + 1, close);
			i = close + 1;
		} else {
			let k = i;
			while (k < n && !/[\s>]/.test(html[k] as string)) k++;
			raw = html.slice(i, k);
			i = k;
		}
		attrs.push({ name, value: decodeEntities(raw), hasValue: true });
	}
	return { end: n, complete: false, attrs, selfClosing };
}

/** Index des End-Tags `</name` (ohne Beachtung der Groß-/Kleinschreibung) ab `from`, sonst -1. */
function findClosing(html: string, name: string, from: number): number {
	const re = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
	re.lastIndex = from;
	const m = re.exec(html);
	return m ? m.index : -1;
}

/** Wendet `transform` auf das HTML an. Ohne Änderungswunsch bleibt jedes Zeichen erhalten. */
export function transformHtml(html: string, transform: HtmlTransform): string {
	const out: string[] = [];
	const n = html.length;
	let i = 0;
	while (i < n) {
		const lt = html.indexOf('<', i);
		if (lt === -1) {
			out.push(html.slice(i));
			break;
		}
		out.push(html.slice(i, lt));

		if (html.startsWith('<!--', lt)) {
			const end = html.indexOf('-->', lt + 4);
			// Kommentare tragen keine Inhalte, die jemand darstellt; sie werden entfernt.
			i = end === -1 ? n : end + 3;
			continue;
		}

		const next = html[lt + 1];
		if (next === '/') {
			const gt = html.indexOf('>', lt);
			const end = gt === -1 ? n : gt + 1;
			const name = /^<\/([A-Za-z][^\s/>]*)/.exec(html.slice(lt, end))?.[1]?.toLowerCase();
			if (name === undefined) {
				out.push(html.slice(lt, end));
			} else if ((transform.tag?.(name, true) ?? 'keep') === 'keep') {
				out.push(html.slice(lt, end));
			}
			i = end;
			continue;
		}

		if (next === undefined || !/[A-Za-z]/.test(next)) {
			// "<!DOCTYPE", "<?xml", "< " und Ähnliches: bis ">" unverändert, kein Tag.
			if (next === '!' || next === '?') {
				const gt = html.indexOf('>', lt);
				const end = gt === -1 ? n : gt + 1;
				out.push(html.slice(lt, end));
				i = end;
			} else {
				out.push('<');
				i = lt + 1;
			}
			continue;
		}

		// Start-Tag
		let nameEnd = lt + 1;
		while (nameEnd < n && !/[\s/>]/.test(html[nameEnd] as string)) nameEnd++;
		const rawName = html.slice(lt + 1, nameEnd);
		const name = rawName.toLowerCase();
		const parsed = parseAttrs(html, nameEnd);
		if (!parsed.complete) {
			// Unvollständiges Tag am Textende: ein Browser verwirft es.
			i = n;
			continue;
		}
		const action = transform.tag?.(name, false) ?? 'keep';
		i = parsed.end;

		if (action === 'keep') {
			let changed = false;
			const kept: ParsedAttr[] = [];
			for (const attr of parsed.attrs) {
				const result = transform.attr?.(name, attr.name, attr.value);
				if (result === undefined) {
					kept.push(attr);
				} else {
					changed = true;
					if (result !== null) kept.push({ name: attr.name, value: result, hasValue: true });
				}
			}
			if (!changed) {
				out.push(html.slice(lt, parsed.end));
			} else {
				const parts = kept.map((a) =>
					a.hasValue ? ` ${a.name}="${escapeAttr(a.value)}"` : ` ${a.name}`
				);
				out.push(`<${rawName}${parts.join('')}${parsed.selfClosing ? ' /' : ''}>`);
			}
		}

		if (RAW_TEXT.has(name) && !parsed.selfClosing) {
			const close = findClosing(html, name, i);
			const contentEnd = close === -1 ? n : close;
			const content = html.slice(i, contentEnd);
			const hideContent =
				action === 'drop-content' || (action === 'drop' && (name === 'script' || name === 'style'));
			if (!hideContent) {
				out.push(
					name === 'style' && action === 'keep' && transform.style
						? transform.style(content)
						: content
				);
			}
			i = contentEnd;
		}
	}
	return out.join('');
}
