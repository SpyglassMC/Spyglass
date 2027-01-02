import binarySearch from 'binary-search'
import type { DeepReadonly } from '../../common/index.js'
import { ResourceLocation } from '../../common/index.js'
import type { BooleanBaseNode, BooleanNode } from '../../node/BooleanNode.js'
import type {
	CommentNode,
	FileNode,
	FloatNode,
	IntegerNode,
	LiteralBaseNode,
	LiteralNode,
	LongNode,
	PairNode,
	PrefixedNode,
	Quote,
	RecordBaseNode,
	ResourceLocationNode,
	StringBaseNode,
	StringNode,
	SymbolBaseNode,
	SymbolNode,
} from '../../node/index.js'
import { AstNode } from '../../node/index.js'
import type { CompleterContext, MetaRegistry } from '../../service/index.js'
import { LinterConfigValue, SymbolLinterConfig } from '../../service/index.js'
import type { RangeLike } from '../../source/index.js'
import { Range } from '../../source/index.js'
import type { Symbol, SymbolView } from '../../symbol/index.js'
import { SymbolUtil } from '../../symbol/index.js'
import type { ColorTokenType } from '../colorizer/index.js'
import type { Completer } from './Completer.js'
import { CompletionItem, CompletionKind } from './Completer.js'

/**
 * Uses the shallowest selected node that has its own completer to provide the completion items.
 */
export const dispatch: Completer<AstNode> = (node, ctx) => {
	const child = AstNode.findShallowestChild({
		node: node as AstNode,
		needle: ctx.offset,
		endInclusive: true,
		predicate: (n) => ctx.meta.hasCompleter(n.type),
	})
	return child ? ctx.meta.getCompleter(child.type)(child, ctx) : []
}
export const fallback = dispatch

export const boolean: Completer<BooleanBaseNode> = (node, ctx) => {
	return [
		CompletionItem.create('false', node, { kind: CompletionKind.Constant }),
		CompletionItem.create('true', node, { kind: CompletionKind.Constant }),
	]
}

/**
 * Dispatches to the corresponding file for the language.
 */
export const file: Completer<FileNode<AstNode>> = (node, ctx) => {
	const completer = ctx.meta.getCompleterForLanguageID(ctx.doc.languageId)
	return completer(node.children[0], ctx)
}

export const literal: Completer<LiteralBaseNode> = (node) => {
	const kind = new Map<ColorTokenType, CompletionKind>([
		['enum', CompletionKind.Enum],
		['enumMember', CompletionKind.EnumMember],
		['function', CompletionKind.Function],
		['keyword', CompletionKind.Keyword],
		['literal', CompletionKind.Keyword],
		['number', CompletionKind.Constant],
		['operator', CompletionKind.Operator],
		['property', CompletionKind.Property],
		['resourceLocation', CompletionKind.File],
		['variable', CompletionKind.Variable],
	]).get(node.options.colorTokenType ?? 'keyword') ?? CompletionKind.Keyword
	return (node.options.pool.map((v) => CompletionItem.create(v, node, { kind })) ?? [])
}

export const noop: Completer<any> = () => []

const prefixed: Completer<PrefixedNode> = (node, ctx) => {
	const child = node.children.find(c => c.type !== 'literal')
	if (!child) {
		return [CompletionItem.create('!', node)]
	}
	const childItems = dispatch(child, ctx)
	return childItems.map(item => ({
		...item,
		label: node.prefix + item.label,
		filterText: node.prefix + (item.filterText ?? item.label),
		insertText: node.prefix + (item.insertText ?? item.label),
	}))
}

interface RecordOptions<K extends AstNode, V extends AstNode, N extends RecordBaseNode<K, V>> {
	key: (
		record: DeepReadonly<N>,
		pair: DeepReadonly<PairNode<K, V>> | undefined,
		ctx: CompleterContext,
		range: RangeLike,
		insertValue: boolean,
		insertPairEnd: boolean,
		existingKeys: DeepReadonly<K>[],
	) => CompletionItem[]
	value: (
		record: DeepReadonly<N>,
		pair: DeepReadonly<PairNode<K, V>>,
		ctx: CompleterContext,
		range: RangeLike,
	) => CompletionItem[]
}
export function record<K extends AstNode, V extends AstNode, N extends RecordBaseNode<K, V>>(
	o: RecordOptions<K, V, N>,
): Completer<N> {
	return (node, ctx) => {
		if (!node.innerRange || !Range.contains(node.innerRange, ctx.offset, true)) {
			return []
		}

		const completeKeys = (pair: DeepReadonly<PairNode<K, V>> | undefined) =>
			o.key(node, pair, ctx, pair?.key ?? ctx.offset, false, false, existingKeys)
		const completePairs = (pair: DeepReadonly<PairNode<K, V>> | undefined) =>
			o.key(node, pair, ctx, pair ?? ctx.offset, true, hasNextPair || !!pair?.end, existingKeys)
		const existingKeys = node.children.filter((
			n,
		): n is DeepReadonly<Omit<PairNode<K, V>, 'key'> & { key: K }> => !!n.key).map((n) =>
			n.key as DeepReadonly<K>
		)
		const index = binarySearch(
			node.children,
			ctx.offset,
			(n, o) =>
				n.end
					? Range.compareOffset(Range.translate(n, 0, -1), o, true)
					: Range.compareOffset(n.range, o, true),
		)
		const pair = index >= 0 ? node.children[index] : undefined
		const hasNextPair = !!node.children.find((n) => n.range.start > ctx.offset)
		if (!pair) {
			return completePairs(undefined)
		}

		const { key, sep, value } = pair
		if (!key && !sep && !value) {
			return completePairs(undefined)
		}
		if ((key && Range.contains(key, ctx.offset, true)) || (sep && ctx.offset <= sep.start)) {
			// Selected key.
			if (!value || Range.isEmpty(value.range)) {
				return completePairs(pair)
			}
			return completeKeys(pair)
		}
		if (value && ctx.offset < value.range.start) {
			return o.value(node, pair, ctx, ctx.offset)
		}
		if (
			(value && Range.contains(value, ctx.offset, true))
			|| (sep && ctx.offset >= sep.end)
			|| (key && ctx.offset > key.range.end)
		) {
			// Selected value.
			return o.value(node, pair, ctx, value ?? ctx.offset)
		}

		return []
	}
}

function createSymbolFilter(ctx: CompleterContext): (view: SymbolView) => boolean {
	// borrow the linter config for now
	const config = LinterConfigValue.destruct(ctx.config.lint.undeclaredSymbol)?.ruleValue
	if (!SymbolLinterConfig.is(config)) {
		return SymbolUtil.isDeclared
	}
	let usedInFile: Set<Symbol> | undefined
	return view => {
		if (SymbolUtil.isDeclared(view)) {
			return true
		}
		const action = SymbolLinterConfig.getAction(config, view, ctx.logger)
		if (!SymbolLinterConfig.Action.isSuggest(action) || action.suggest === 'none') {
			return false
		}
		const references = view.reference
		if (!references?.length) {
			return false
		}
		if (action.suggest === 'project' || references[0].uri === ctx.doc.uri) {
			return true
		}
		if (references.length === 1) {
			return false
		}
		// Skip long reference lists for symbols absent from this document.
		if (!view.symbol.isLocal) {
			usedInFile ??= new Set(ctx.symbols.getSymbolsInFile(ctx.doc.uri))
			if (!usedInFile.has(view.symbol)) {
				return false
			}
		}
		return references.some(location => location.uri === ctx.doc.uri)
	}
}

export const resourceLocation: Completer<ResourceLocationNode> = (node, ctx) => {
	const config = LinterConfigValue.destruct(ctx.config.lint.idOmitDefaultNamespace)
	const shouldSuggest = createSymbolFilter(ctx)

	const includeEmptyNamespace = !node.options.requireCanonical && node.namespace === ''
	const includeDefaultNamespace = node.options.requireCanonical || config?.ruleValue !== true
	const excludeDefaultNamespace = !node.options.requireCanonical && config?.ruleValue !== false
	const defaultPrefix = ResourceLocation.DefaultNamespace + ResourceLocation.NamespacePathSep
	const items: CompletionItem[] = []
	let thisKey: string | undefined

	/** Add completions for the provided category */
	const appendCompletions = (category: string | undefined, tag = false) => {
		const canonical: CompletionItem[] = []
		const short: CompletionItem[] = []
		const empty: CompletionItem[] = []
		const append = (
			target: CompletionItem[],
			id: string,
			symbol?: SymbolView,
		) => {
			const label = node.options.namespacePathSep === '.'
				? id.replace(ResourceLocation.NamespacePathSep, '.')
				: id
			const item = CompletionItem.create(
				tag ? ResourceLocation.TagPrefix + label : label,
				node,
				{
					kind: CompletionKind.Function,
					documentation: symbol?.desc,
				},
			)
			if (symbol?.deprecated) {
				item.deprecated = true
			}
			target.push(item)
		}
		const appendKey = (key: string, symbol?: SymbolView) => {
			let id = key
			if (node.options.implicitPath) {
				const start = key.indexOf(ResourceLocation.NamespacePathSep) + 1
				if (!key.startsWith(node.options.implicitPath, start)) {
					return
				}
				id = key.slice(0, start) + key.slice(start + node.options.implicitPath.length)
			}
			if (!id.startsWith(defaultPrefix)) {
				append(items, id, symbol)
				return
			}
			if (includeDefaultNamespace) {
				append(canonical, id, symbol)
			}
			if (excludeDefaultNamespace) {
				append(short, id.slice(defaultPrefix.length), symbol)
			}
			if (includeEmptyNamespace) {
				append(empty, id.slice(ResourceLocation.DefaultNamespace.length), symbol)
			}
		}
		if (category === undefined) {
			for (const key of node.options.pool ?? []) {
				appendKey(key)
			}
		} else {
			ctx.symbols.query({
				doc: ctx.doc,
				node: node as ResourceLocationNode,
			}, category).forEachVisibleMemberView((key, symbol) => {
				if (
					!tag && thisKey === undefined
					&& (symbol.declaration?.[0] ?? symbol.definition?.[0])?.uri === ctx.doc.uri
				) {
					thisKey = key
				}
				if (node.options.requireTag && !tag) {
					return thisKey === undefined
				}
				if (shouldSuggest(symbol)) {
					appendKey(key, symbol)
				}
				return true
			})
		}
		for (const group of [canonical, short, empty]) {
			for (const item of group) {
				items.push(item)
			}
		}
	}

	appendCompletions(node.options.category)
	if (node.options.allowTag) {
		appendCompletions(`tag/${node.options.category}`, true)
	}
	if (thisKey !== undefined) {
		items.push(
			CompletionItem.create('THIS', node, {
				kind: CompletionKind.Snippet,
				insertText: thisKey,
				detail: thisKey,
			}),
		)
	}

	return items
}

export const string: Completer<StringBaseNode> = (node, ctx) => {
	let valueItems: CompletionItem[] | undefined

	if (node.children?.length) {
		// `children` may include `UnicodeEscapeNode` siblings used solely for
		// hover diagnostics. Dispatch to the first child that's not an escape
		// (typically the result of the `value` parser) so completion inside
		// the parsed value, e.g. nested strings, still works.
		const child = node.children.find((c) => c.type !== 'unicode_escape')
		if (child) {
			valueItems = dispatch(child, ctx).map(item => ({
				...item,
				filterText: escapeString(item.filterText ?? item.label, node.quote),
				insertText: escapeString(item.insertText ?? item.label, node.quote),
			}))
		}
	}

	const unicodeNameItems = tryGetUnicodeNameCompletion(node, ctx)

	if (valueItems?.length || unicodeNameItems?.length) {
		return [...valueItems ?? [], ...unicodeNameItems ?? []]
	}

	if (node.options.quotes && node.value === '') {
		return node.options.quotes.map((q) =>
			CompletionItem.create(`${q}${q}`, node, {
				insertText: `${q}$1${q}`,
				kind: CompletionKind.Value,
			})
		)
	}

	return []
}

/**
 * Returns completion items for Unicode character names when the cursor is
 * inside an `\N{…}` escape in `node`. Returns `undefined` otherwise so the
 * caller can fall through to other completers.
 *
 * The `unicode-name` symbol category is contributed by whichever edition
 * package bundles Unicode data (e.g. `java-edition`); when no such registrar
 * ran, the category is empty and no items are returned.
 */
function tryGetUnicodeNameCompletion(
	node: DeepReadonly<StringBaseNode>,
	ctx: CompleterContext,
): CompletionItem[] | undefined {
	const before = ctx.src.slice(node.range.start, ctx.offset)
	const match = before.match(/\\N\{([^\}]*)$/)
	if (!match) {
		return undefined
	}
	const partial = match[1]!
	const replaceRange = Range.create(ctx.offset - partial.length, ctx.offset)
	const map = ctx.symbols.getVisibleSymbols('unicode-name')
	const items: CompletionItem[] = []
	for (const [identifier, symbol] of Object.entries(map)) {
		if (!SymbolUtil.isDeclared(symbol)) {
			continue
		}
		items.push(
			CompletionItem.create(identifier, replaceRange, {
				kind: CompletionKind.Constant,
			}),
		)
	}
	return items
}

export function escapeString(value: string, quote?: Quote) {
	if (!quote) {
		return value
	}
	// Un-escape and then re-escape completion
	value = CompletionItem.unescape(value)
	value = value.replaceAll('\\', '\\\\').replaceAll(quote, '\\"')
	return CompletionItem.escape(value)
}

export const symbol: Completer<SymbolBaseNode> = (node, ctx) => {
	const path = node.options.parentPath ?? []
	const shouldSuggest = createSymbolFilter(ctx)

	const items: CompletionItem[] = []
	ctx.symbols.query(
		{ doc: ctx.doc, node: node as SymbolBaseNode },
		node.options.category,
		...path,
	).forEachVisibleMemberView((key, view) => {
		if (!shouldSuggest(view)) {
			return
		}
		const item = CompletionItem.create(key, node, {
			kind: CompletionKind.Variable,
			documentation: view.desc,
		})
		if (view.deprecated) {
			item.deprecated = true
		}
		items.push(item)
	})
	return items
}

export function registerCompleters(meta: MetaRegistry) {
	meta.registerCompleter<BooleanNode>('boolean', boolean)
	meta.registerCompleter<CommentNode>('comment', noop)
	meta.registerCompleter<FloatNode>('float', noop)
	meta.registerCompleter<IntegerNode>('integer', noop)
	meta.registerCompleter<LongNode>('long', noop)
	meta.registerCompleter<LiteralNode>('literal', literal)
	meta.registerCompleter<PrefixedNode>('prefixed', prefixed)
	meta.registerCompleter<ResourceLocationNode>('resource_location', resourceLocation)
	meta.registerCompleter<StringNode>('string', string)
	meta.registerCompleter<SymbolNode>('symbol', symbol)
}
