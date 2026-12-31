import * as core from '@spyglassmc/core'
import { localeQuote, localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import type { DocAccess, DocDirectiveNode, DocNode } from '../node/doc.js'
import type {
	DocDirective,
	DocDirectiveHandlerContext,
	DocDirectiveParserContext,
	DocDirectiveReturn,
	DocDirectiveSuggestCtx,
} from '../parser/doc.js'

export abstract class DefaultDocDirective implements DocDirective {
	readonly identifier: string = ''
	readonly allowedTargets?: readonly string[]
	readonly allowDuplicates: boolean = false
	readonly isAccessModifier: boolean = false
	readonly hasMandatoryArgument: boolean = false
	get description(): string[] | undefined {
		return ['mcfunction.doc.directive.desc.' + this.identifier]
	}
	parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		_ctx: core.ParserContext,
		_input: DocDirectiveParserContext,
	): void {
		while (src.skipSpace().canReadInLine()) {
			directive.arguments.push(src.readUntil(...core.Whitespaces))
		}
	}
	modifyAccess(
		_directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocAccess | undefined {
		return undefined
	}
	handleDirective(
		_directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
		_input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		return {}
	}
	includeInSuggestion(_ctx: core.CompleterContext, input: DocDirectiveSuggestCtx): boolean {
		return input.possibleCallers.length === 0
	}
	completer(
		directive: core.DeepReadonly<DocDirectiveNode>,
		ctx: core.CompleterContext,
	): core.CompletionItem[] {
		const argument = directive.argumentNode
		return argument && core.Range.contains(argument.range, ctx.offset, true)
			? core.completer.dispatch(argument, ctx)
			: []
	}
}

export abstract class GreedyStringDirective extends DefaultDocDirective {
	override parseArguments(src: core.Source, directive: DocDirectiveNode): void {
		src.skipSpace()
		if (src.canReadInLine()) {
			directive.arguments.push(src.readLine())
		} else {
			directive.arguments.push('')
		}
	}
}

function* typeRetryEnds(
	input: core.Source,
	node: core.Result<mcdoc.TypeNode>,
	ends: readonly number[],
): Generator<number> {
	const children = node === core.Failure ? [] : node.children
	let i = ends.length - 2
	let min = 0
	// Walk both lists backwards so each line and each direct child is visited at most once.
	for (let j = children.length - 1; j >= 0 && i >= 0; j--) {
		const child = children[j]
		if (mcdoc.TypeNode.is(child)) {
			// A list, tuple or union cannot end inside its last member.
			min = core.IndexMap.toInnerOffset(input.indexMap, child.range.end)
			break
		}
		const args = mcdoc.TypeArgBlockNode.is(child)
		if (!args && !mcdoc.StructBlockNode.is(child) && !mcdoc.EnumBlockNode.is(child)) {
			continue
		}
		const { start, end } = core.IndexMap.toInnerRange(input.indexMap, child.range)
		if (args) {
			// Keep a complete argument block when only a subsequent suffix is broken.
			const block = input.string.slice(start, end).trimEnd()
			if (block.endsWith('>')) {
				while (i >= 0 && ends[i] >= start + block.length) {
					yield ends[i--]
				}
			}
		} else if (input.string[start] !== '{') {
			continue
		}
		while (i >= 0 && ends[i] > start) {
			i--
		}
	}
	while (i >= 0 && ends[i] >= min) {
		yield ends[i--]
	}
}

export abstract class McdocDirective extends DefaultDocDirective {
	protected parseType(input: core.Source, ctx: core.ParserContext): core.Result<mcdoc.TypeNode> {
		return mcdoc.type(input, ctx)
	}
	override readonly hasMandatoryArgument: boolean = true
	override parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		ctx: core.ParserContext,
	): void {
		src.skipSpace()
		const start = src.innerCursor
		const source = src.clone()
		source.readLine()
		const possibleEnds = [source.innerCursor]
		let text = src.string.slice(0, source.innerCursor)
		while (source.canRead()) {
			const newlineStart = source.innerCursor
			source.nextLine().skipSpace()
			if (!source.trySkip('#') || source.tryPeek('>')) {
				break
			}
			const contentStart = source.innerCursor
			if (/^@(?:[a-zA-Z_]|$)/.test(source.clone().skipSpace().peekLine())) {
				break
			}
			source.readLine()
			text += src.string.slice(newlineStart, contentStart - 1) + ' '
				+ src.string.slice(contentStart, source.innerCursor)
			possibleEnds.push(source.innerCursor)
		}
		const parse = (end: number) => {
			const input = new core.Source(text.slice(0, end), src.indexMap)
			input.innerCursor = start
			const err = new core.ErrorReporter(ctx.err.source)
			const node = this.parseType(input, { ...ctx, err })
			return { input, err, node, end } as const
		}
		let result = parse(possibleEnds.at(-1)!)
		if (result.err.errors.length) {
			// Consume as many lines of valid mcdoc as possible
			for (const end of typeRetryEnds(result.input, result.node, possibleEnds)) {
				const candidate = parse(end)
				if (candidate.node !== core.Failure && !candidate.err.errors.length) {
					result = candidate
					break
				}
			}
		}
		const consumed = text.slice(start, result.input.innerCursor).trimEnd()
		const end = Math.max(possibleEnds[0], start + consumed.length)
		src.innerCursor = possibleEnds.find(lineEnd => lineEnd >= end) ?? end
		if (result.end !== src.innerCursor) {
			result = parse(src.innerCursor)
		}
		if (result.input.skipSpace().canReadInLine()) {
			const trailing = core.Range.create(result.input.cursor, src)
			result.err.report(
				localize('mcfunction.parser.trailing', localeQuote(result.input.readLine())),
				trailing,
			)
		}
		if (result.node !== core.Failure) {
			result.node.range = core.Range.create(
				core.IndexMap.toOuterOffset(src.indexMap, start),
				src,
			)
			directive.argumentNode = result.node
			directive.children.push(result.node)
		}
		directive.arguments.push(text.slice(start, src.innerCursor).trimEnd())
		ctx.err.absorb(result.err)
	}
}

export abstract class CommandTreeDocDirective extends DefaultDocDirective {
	readonly parser_id: string = 'impdoc:read_write_arguments'
	override readonly hasMandatoryArgument: boolean = true
	override parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		ctx: core.ParserContext,
		input: DocDirectiveParserContext,
	): void {
		src.skipSpace()
		const start = src.innerCursor
		const parser = ctx.meta.hasParser(this.parser_id)
			? ctx.meta.getParser(this.parser_id)
			: undefined
		if (parser) {
			const result = parser(src, ctx)
			if (result !== core.Failure) {
				directive.argumentNode = result
				directive.children.push(result)
			}
		} else {
			src.readLine()
		}
		directive.arguments.push(...(src.string.slice(start, src.innerCursor).match(/\S+/g) ?? []))
		const comments: string[] = []
		for (let comment = input.readComment(); comment; comment = input.readComment()) {
			comments.push(comment.text)
		}
		directive.inputComment = comments.length ? comments.join('\n') : undefined
	}
}

/** Access modifier directive */
export abstract class AccessModifierDirective extends DefaultDocDirective {
	override readonly isAccessModifier = true
}

export abstract class ScopedAccessModifierDirective extends AccessModifierDirective {
	override readonly allowDuplicates = true
	override parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		ctx: core.ParserContext,
	): void {
		src.skipSpace()
		if (!src.canReadInLine()) {
			return
		}
		const start = src.cursor
		const keyword = core.LiteralNode.mock(start, { pool: ['within'] })
		keyword.value = src.readUntil(...core.Whitespaces)
		keyword.range.end = src.cursor
		directive.children.push(keyword)
		src.skipSpace()
		const argument = core.string({
			quotes: ['"'],
			unquotable: { allowEmpty: true, blockList: new Set(core.Whitespaces) },
			escapable: false,
			colorTokenType: 'resourceLocation',
		})(src, ctx)
		if (argument.quote) {
			argument.options.colorTokenType = 'string'
		} else {
			argument.children = [...argument.value.matchAll(/%parent|[a-z0-9_.-]+|[:/]/g)].map(
				match => {
					const child = core.LiteralNode.mock(
						core.Range.create(
							argument.range.start + match.index,
							argument.range.start + match.index + match[0].length,
						),
						{
							pool: [match[0]],
							colorTokenType: match[0] === '%parent'
								? 'literal'
								: /[:/]/.test(match[0])
								? 'operator'
								: 'resourceLocation',
						},
					)
					child.value = match[0]
					return child
				},
			)
		}
		directive.argumentNode = argument
		directive.children.push(argument)
		directive.arguments.push(keyword.value, argument.value)
		src.readLine()
		if (!this.isValidWithin(directive, ctx.doc.getText(), src.cursor)) {
			ctx.err.report(
				localize('expected', 'within "glob" | namespace[:path] | %parent[/path]'),
				core.Range.create(start, src),
			)
		}
	}
	private isValidWithin(
		directive: core.DeepReadonly<DocDirectiveNode>,
		text: string,
		end = directive.range.end,
	): boolean {
		const argument = directive.argumentNode
		if (!core.StringNode.is(argument) || directive.arguments[0] !== 'within') {
			return false
		}
		if (text.slice(argument.range.end, end).trim()) {
			return false
		}
		return argument.quote
			? argument.quote === '"'
				&& text.slice(argument.range.start, argument.range.end).endsWith('"')
				&& argument.range.end > argument.range.start + 1
			// a bit unclear, FIX sometime later
			: /^(?:[a-z0-9_.-]+(?::[a-z0-9_./-]*)?|%parent(?:\/%parent)*(?:\/[a-z0-9_.-]+)*\/?)$/.test(
				argument.value,
			)
	}
	protected parentRules(value: string, ctx: core.BinderContext): core.VisibilityRules {
		const location = ctx.meta.resolveResourceLocation?.(ctx.doc.uri, ctx)
		const self = { uri: ctx.doc.uri }
		if (!location) {
			return [self]
		}
		const path = [...location.path]
		const parts = value.split('/')
		while (parts[0] === '%parent') {
			path.pop()
			parts.shift()
		}
		path.push(...parts.filter(Boolean))
		return [{
			namespace: location.namespace ?? core.ResourceLocation.DefaultNamespace,
			...(path.length ? { path: path.join('/') } : {}),
		}, self]
	}
	protected withinRules(
		directive: core.DeepReadonly<DocDirectiveNode>,
		ctx: core.BinderContext,
	): core.VisibilityRules | undefined {
		const within = directive.argumentNode
		if (!core.StringNode.is(within)) {
			return undefined
		}
		const self = { uri: ctx.doc.uri }
		if (!this.isValidWithin(directive, ctx.doc.getText())) {
			return [self]
		}
		if (within.quote) {
			return [{ glob: within.value }, self]
		}
		if (within.value.startsWith('%parent')) {
			return this.parentRules(within.value, ctx)
		}
		const [namespace, path] = within.value.split(':')
		return [{ namespace, ...(path ? { path } : {}) }, self]
	}
	override completer(
		node: core.DeepReadonly<DocDirectiveNode>,
		ctx: core.CompleterContext,
	): core.CompletionItem[] {
		const keyword = node.children[0]
		const argument = node.argumentNode
		const within = core.StringNode.is(argument) ? argument : undefined
		if (!within || ctx.offset <= keyword.range.end) {
			return [
				core.CompletionItem.create('within', keyword?.range ?? ctx.offset, {
					kind: core.CompletionKind.Keyword,
				}),
			]
		}
		if (within.quote || ctx.offset < within.range.start || ctx.offset > within.range.end) {
			return []
		}
		const range = within.range
		const namespace = ctx.meta.resolveResourceLocation?.(ctx.doc.uri, ctx)?.namespace
			?? core.ResourceLocation.DefaultNamespace
		const items = [
			core.CompletionItem.create('""', range, {
				insertText: '"${1}"',
				kind: core.CompletionKind.Snippet,
			}),
		]
		const parts = within.value.split('/')
		const last = parts.pop()!
		const special_key = '%parent'
		if (parts.every(part => part === special_key) && special_key.includes(last)) {
			const prefix = parts.length ? parts.join('/') + '/' : ''
			const value = prefix
				+ (last === special_key ? `${special_key}/${special_key}` : special_key)
			items.push(core.CompletionItem.create(value, range, { kind: core.CompletionKind.Keyword }))
		}
		if (!within.value) {
			items.push(core.CompletionItem.create('THIS NAMESPACE', range, {
				insertText: namespace + ':',
				filterText: within.value + 'THIS NAMESPACE',
				detail: namespace + ':',
				kind: core.CompletionKind.Snippet,
			}))
		}
		return items
	}
}
