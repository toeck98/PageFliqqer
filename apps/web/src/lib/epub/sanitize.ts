// Bereinigung von EPUB-HTML (T-502, D-19, FR-507, NFR-04).
//
// Das HTML aus der Book-API gilt als nicht vertrauenswürdig: In derselben Origin liegt der Auth Key.
// Bereinigt wird zweistufig, immer vor dem Einsetzen von Blob-URLs und vor der Darstellung:
//
//  1. scrubHtml: eine DOM-freie Vorstufe auf Zeichenkettenebene. Sie entfernt Skripte, Rahmen,
//     Eingabefelder, Event-Attribute und alle Adressen außer lokalen Verweisen (`epub-res:`),
//     Fragmenten, data:-Rasterbildern und -Schriften sowie http(s)/mailto bei Links. Sie ist ein
//     zusätzliches Netz, kein Ersatz für Stufe 2, und läuft auch ohne DOM (Unit-Tests, NFR-07).
//  2. DOMPurify mit fester Konfiguration (EPUB_PURIFY_CONFIG) und Hooks für Adressen und CSS. DOMPurify
//     braucht ein DOM; ohne DOM schlägt createEpubSanitizer fehl, statt ungeprüft durchzureichen
//     (DOMPurify liefert sonst bei isSupported=false den Eingabetext unverändert zurück).
//
// Der Wrapper im Viewer (T-503) setzt das Ergebnis in ein Shadow DOM; die CSP (T-103) erlaubt keine
// Inline-Skripte. Alle drei Schichten sind unabhängig voneinander gedacht.

import createDOMPurify, {
	type Config,
	type UponSanitizeAttributeHookEvent,
	type WindowLike
} from 'dompurify';
import { decodeEntities, transformHtml, type TagAction } from './html-scan.ts';
import { isAllowedResourceTarget, scrubCss, squashUrl } from './resources.ts';

/** Elemente, die nie erscheinen dürfen. Stufe 1 und Stufe 2 teilen die Liste. */
export const FORBIDDEN_TAGS = [
	'script',
	'iframe',
	'frame',
	'frameset',
	'object',
	'embed',
	'applet',
	'link',
	'meta',
	'base',
	'form',
	'input',
	'button',
	'select',
	'textarea',
	'option',
	'video',
	'audio',
	'source',
	'track',
	'canvas',
	'noscript',
	'template',
	'dialog',
	// SVG: Ladepfade und Skriptausführung
	'foreignobject',
	'use',
	'animate',
	'animatemotion',
	'animatetransform',
	'set'
] as const;

/** Rohtext-Elemente, deren Inhalt mit dem Tag verschwindet. */
const DROP_WITH_CONTENT = new Set(['script', 'iframe', 'noembed', 'noframes', 'xmp']);

/** Attribute, die immer entfernt werden, unabhängig vom Wert. */
export const FORBIDDEN_ATTRS = [
	'srcset',
	'sizes',
	'ping',
	'poster',
	'background',
	'action',
	'formaction',
	'srcdoc',
	'target',
	'is'
] as const;

/** Attribute, deren Wert eine Adresse ist (Stufe 1 und Hook in Stufe 2 prüfen sie). */
export const URL_ATTRS = new Set([
	'src',
	'href',
	'xlink:href',
	'data',
	'cite',
	'longdesc',
	'usemap',
	'manifest',
	'codebase',
	'archive',
	'icon',
	'lowsrc',
	'dynsrc',
	'profile'
]);

/** Attribute, die Kavita an Links setzt und die der Reader auswertet (T-505). */
export const KAVITA_LINK_ATTRS = ['kavita-page', 'kavita-part'] as const;

const FORBIDDEN_TAG_SET = new Set<string>(FORBIDDEN_TAGS);
const FORBIDDEN_ATTR_SET = new Set<string>(FORBIDDEN_ATTRS);

/** Ob ein Link-Ziel erlaubt ist: Fragment, http(s), mailto. Andere (javascript:, data:, relativ) nicht. */
export function isAllowedLinkTarget(value: string): boolean {
	const clean = squashUrl(value);
	return clean.startsWith('#') || /^(?:https?:\/\/|mailto:)/i.test(clean);
}

/**
 * Entscheidet über den Wert eines Adressattributs. Links (a, area) dürfen auf Fragmente und
 * http(s)/mailto zeigen (Navigation lädt nichts); alles, was eine Ressource lädt, nur auf lokale Verweise.
 */
export function isAllowedUrl(tag: string, name: string, value: string): boolean {
	if ((tag === 'a' || tag === 'area') && name === 'href') return isAllowedLinkTarget(value);
	return isAllowedResourceTarget(value);
}

const VALID_TAG_NAME = /^[a-z][a-z0-9:_.-]*$/;

const isEventAttr = (name: string) => /^on/i.test(name) || name.startsWith('xmlns:ev');

/**
 * Stufe 1: DOM-freie Vorstufe. Entfernt verbotene Elemente (Skripte samt Inhalt), Event-Attribute,
 * verbotene Attribute und unerlaubte Adressen und bereinigt <style> und style-Attribute.
 * Kein Ersatz für DOMPurify.
 */
export function scrubHtml(html: string): string {
	return transformHtml(html, {
		tag(name): TagAction {
			if (DROP_WITH_CONTENT.has(name)) return 'drop-content';
			// Tags mit unmöglichem Namen ("scr<script") sind für Browser nur Rauschen, für String-Prüfungen
			// aber ein Täuschungsversuch: verwerfen.
			if (!VALID_TAG_NAME.test(name)) return 'drop';
			return FORBIDDEN_TAG_SET.has(name) ? 'drop' : 'keep';
		},
		attr(tag, name, value) {
			if (isEventAttr(name) || FORBIDDEN_ATTR_SET.has(name)) return null;
			if (name === 'style') return scrubCss(value);
			if (URL_ATTRS.has(name))
				return isAllowedUrl(tag, name, decodeEntities(value)) ? undefined : null;
			return undefined;
		},
		style: scrubCss
	});
}

// ---- Stufe 2: DOMPurify ---------------------------------------------------------------------

/**
 * Feste Konfiguration (D-19). Bewusst eng: HTML und SVG ohne Skript- und Ladeelemente, Adressen nur als
 * `epub-res:`, Fragment, http(s), mailto und data:. Alles Feinere erledigen die Hooks.
 * - FORCE_BODY: ohne diese Option verwirft der Parser ein führendes <style> (Kavita beginnt damit).
 * - ALLOW_DATA_ATTR=false: keine data-*-Attribute.
 * - SANITIZE_NAMED_PROPS bleibt aus: Es würde id/name umbenennen und damit interne Links und
 *   bookScrollId (id("...")) brechen; DOM-Clobbering verhindert das Shadow DOM, der Reader nutzt
 *   keine benannten globalen Zugriffe.
 */
export const EPUB_PURIFY_CONFIG: Config = {
	USE_PROFILES: { html: true, svg: true },
	FORBID_TAGS: [...FORBIDDEN_TAGS],
	FORBID_ATTR: [...FORBIDDEN_ATTRS],
	ADD_ATTR: [...KAVITA_LINK_ATTRS],
	ALLOW_DATA_ATTR: false,
	ALLOW_UNKNOWN_PROTOCOLS: false,
	ALLOWED_URI_REGEXP: /^(?:epub-res:|#|https?:|mailto:|data:)/i,
	FORCE_BODY: true,
	WHOLE_DOCUMENT: false,
	RETURN_DOM: false,
	RETURN_DOM_FRAGMENT: false,
	RETURN_TRUSTED_TYPE: false
};

/** Teil eines Elements, den die Hooks brauchen (Element erfüllt ihn). */
export type PurifyElement = Pick<
	Element,
	'nodeName' | 'textContent' | 'setAttribute' | 'removeAttribute'
>;

/** Was createEpubSanitizer von DOMPurify braucht; eine Attrappe genügt für Tests. */
export interface PurifyLike {
	isSupported: boolean;
	sanitize(dirty: string, config: Config): string;
	onElement(hook: (node: PurifyElement, data: { tagName: string }) => void): void;
	onAttribute(hook: (node: PurifyElement, data: UponSanitizeAttributeHookEvent) => void): void;
	afterAttributes(hook: (node: PurifyElement) => void): void;
}

/** Adapter für eine echte DOMPurify-Instanz. */
export function fromDomPurify(purify: ReturnType<typeof createDOMPurify>): PurifyLike {
	return {
		isSupported: purify.isSupported,
		sanitize: (dirty, config) =>
			String(purify.sanitize(dirty, config as Config & { RETURN_TRUSTED_TYPE?: false })),
		onElement: (hook) =>
			void purify.addHook('uponSanitizeElement', (node, data) => hook(node as Element, data)),
		onAttribute: (hook) =>
			void purify.addHook('uponSanitizeAttribute', (node, data) => hook(node, data)),
		afterAttributes: (hook) =>
			void purify.addHook('afterSanitizeAttributes', (node) => hook(node as Element))
	};
}

export class SanitizerUnavailableError extends Error {
	constructor() {
		super('Bereinigung nicht verfügbar: kein DOM (DOMPurify.isSupported ist false)');
		this.name = 'SanitizerUnavailableError';
	}
}

/**
 * Baut die Bereinigung: Stufe 1, dann DOMPurify mit EPUB_PURIFY_CONFIG und den Hooks. Wirft
 * SanitizerUnavailableError, wenn DOMPurify kein DOM hat (fail closed). Die Hooks hängen an der
 * übergebenen Instanz; dafür eine eigene Instanz verwenden (createBrowserEpubSanitizer).
 */
export function createEpubSanitizer(purify: PurifyLike): (html: string) => string {
	if (!purify.isSupported) throw new SanitizerUnavailableError();

	purify.onElement((node, data) => {
		// Inhalt von <style> (HTML und SVG): Adressen, @import und Ladefunktionen bereinigen.
		if (data.tagName.toLowerCase() === 'style') node.textContent = scrubCss(node.textContent ?? '');
	});
	purify.onAttribute((node, data) => {
		const name = data.attrName.toLowerCase();
		const tag = node.nodeName.toLowerCase();
		if (isEventAttr(name)) {
			data.keepAttr = false;
		} else if (name === 'style') {
			data.attrValue = scrubCss(data.attrValue);
		} else if (URL_ATTRS.has(name) && !isAllowedUrl(tag, name, data.attrValue)) {
			data.keepAttr = false;
		}
	});
	purify.afterAttributes((node) => {
		// Links verlassen die App nur nach Rückfrage (T-505) und geben keinen Verweis mit.
		if (node.nodeName.toLowerCase() === 'a') {
			node.setAttribute('rel', 'noopener noreferrer');
			node.removeAttribute('target');
		}
	});

	return (html) => purify.sanitize(scrubHtml(html), EPUB_PURIFY_CONFIG);
}

/** Bereinigung für den Browser mit einer eigenen DOMPurify-Instanz (Hooks bleiben hier). */
export function createBrowserEpubSanitizer(win: WindowLike = window): (html: string) => string {
	return createEpubSanitizer(fromDomPurify(createDOMPurify(win)));
}
