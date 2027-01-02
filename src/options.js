/** @import { Node } from './types.js' */
import { FAULT, note, R } from './reader.js';
import { is_cast } from './script.js';

const name_part = '[a-z0-9_.\xB7\xC0-\xD6\xD8-\xF6\xF8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}-]';
const tag_name = new RegExp(`^[a-z]${name_part}*-${name_part}*$`, 'u');
const TAKEN = new Set('annotation-xml color-profile font-face font-face-src font-face-uri font-face-format font-face-name missing-glyph'.split(' '));
const SPACES = new Map([['http://www.w3.org/2000/svg', 'svg'], ['http://www.w3.org/1998/Math/MathML', 'mathml'], ['html', 'html'], ['svg', 'svg'], ['mathml', 'mathml']]);
const TYPES = new Set(['String', 'Number', 'Boolean', 'Array', 'Object']);

/**
 * What `<svelte:options>` says. A bad attribute is a fault, and the rest is still read when recovering.
 * @param {Node} element
 * @returns {Node}
 */
export function read_options(element) {
	const { start, end, attributes } = element, options = /** @type {Node} */ (/** @type {unknown} */ ({ start, end, attributes }));
	for (const attribute of attributes) {
		try { read(options, attribute); } catch (error) { if (error !== FAULT || !R.recover) throw error; }
	}
	const { nodes } = element.fragment;
	if (nodes.length > 0) {
		note('svelte_meta_invalid_content', nodes[0].start, nodes[nodes.length - 1].end, element.name);
		if (!R.recover) throw FAULT;
	}
	return options;
}
/**
 * @param {string} code
 * @param {Node} options
 * @param {string} [value]
 * @returns {never}
 */
function bad(code, { start, end }, value = '') {
	note(code, start, end, value);
	throw FAULT;
}
/** @type {(node: Node) => string} */
const kind = (node) => (is_cast(node) ? '' : node.type);

/**
 * @param {Node} options
 * @param {Node} attribute
 */
function read(options, attribute) {
	if (attribute.type !== 'Attribute') bad('svelte_options_invalid_attribute', attribute);
	const { name, value } = attribute, is = constant(value);
	/** @type {(list: string) => never} */
	const not = (list) => bad('svelte_options_invalid_attribute_value', attribute, list);
	switch (name) {
		case 'runes': case 'immutable': case 'preserveWhitespace': case 'accessors':
			if (typeof is !== 'boolean') not('true or false');
			options[name] = is;
			return;
		case 'tag': return bad('svelte_options_deprecated_tag', attribute);
		case 'customRenderer':
			if (value === true || (typeof is !== 'string' && is !== null) || !fixed(value)) not('a string or null');
			options.customRenderer = is;
			return;
		case 'namespace':
			if (!SPACES.has(/** @type {string} */ (is))) not('"html", "mathml" or "svg"');
			options.namespace = SPACES.get(/** @type {string} */ (is));
			return;
		case 'css':
			if (is !== 'injected') not('"injected"');
			options.css = is;
			return;
		case 'customElement': return custom_element(options, attribute);
	}
	bad('svelte_options_unknown_attribute', attribute, name);
}
/** @type {(value: any) => Node | undefined} */
const only = (value) => (Array.isArray(value) ? value[0] : value);
/**
 * Whether a value is one piece whose value stands in the source.
 * @type {(value: any) => boolean}
 */
const fixed = (value) => !(value.length > 1) && (only(value)?.type === 'Text' || (only(value) !== undefined && kind(/** @type {Node} */ (only(value)).expression) === 'Literal'));
/**
 * @param {any} value
 * @returns {unknown}
 */
function constant(value) {
	const chunk = only(value);
	if (value === true || chunk === undefined) return true;
	return !fixed(value) ? null : chunk.type === 'Text' ? chunk.data : chunk.expression.value;
}

/**
 * @param {Node} options
 * @param {Node} attribute
 */
function custom_element(options, attribute) {
	const invalid = () => bad('svelte_options_invalid_customelement', attribute), bad_props = () => bad('svelte_options_invalid_customelement_props', attribute);
	const /** @type {any} */ found = {}, /** @type {Node} */ chunk = attribute.value === true || attribute.value.length === 0 ? invalid() : /** @type {Node} */ (only(attribute.value));
	if (chunk.type === 'Text') {
		found.tag = constant(attribute.value);
		tag(attribute, found.tag);
		options.customElement = found;
		return;
	}
	const { expression } = chunk;
	if (kind(expression) !== 'ObjectExpression') {
		if (kind(expression) === 'Literal' && expression.value === null) return;
		invalid();
	}
	const /** @type {Map<string, Node>} */ named = new Map(), plain = (/** @type {Node} */ one) => one.type === 'Property' && !one.computed && one.key.type === 'Identifier';
	for (const one of expression.properties) {
		if (!plain(one)) invalid();
		if (!named.has(one.key.name)) named.set(one.key.name, one.value);
	}
	if (named.has('tag')) {
		const { value } = kind(/** @type {Node} */ (named.get('tag'))) === 'Literal' ? /** @type {Node} */ (named.get('tag')) : (/** @type {Node} */ ({}));
		tag(/** @type {Node} */ (named.get('tag')), value);
		found.tag = value;
	}
	const props = named.get('props');
	if (props) {
		if (kind(props) !== 'ObjectExpression') bad_props();
		found.props = {};
		for (const one of props.properties) {
			if (!plain(one) || kind(one.value) !== 'ObjectExpression') bad_props();
			/** @type {any} */
			const own = (found.props[one.key.name] = {});
			for (const fact of one.value.properties) {
				if (!plain(fact) || kind(fact.value) !== 'Literal') bad_props();
				const { value } = fact.value, { name } = fact.key;
				if (!(name === 'type' ? TYPES.has(value) : name === 'reflect' ? typeof value === 'boolean' : name === 'attribute' && typeof value === 'string')) bad_props();
				own[name] = value;
			}
		}
	}
	const shadow = named.get('shadow');
	if (shadow) {
		if (kind(shadow) === 'Literal' && (shadow.value === 'open' || shadow.value === 'none')) found.shadow = shadow.value;
		else if (kind(shadow) === 'ObjectExpression') found.shadow = shadow;
		else bad('svelte_options_invalid_customelement_shadow', attribute);
	}
	if (named.has('extend')) found.extend = named.get('extend');
	options.customElement = found;
}
/**
 * @param {Node} where
 * @param {unknown} value
 */
function tag(where, value) {
	if (typeof value !== 'string') bad('svelte_options_invalid_tagname', where);
	if (value && !tag_name.test(/** @type {string} */ (value))) bad('svelte_options_invalid_tagname', where);
	if (TAKEN.has(/** @type {string} */ (value))) bad('svelte_options_reserved_tagname', where);
}
