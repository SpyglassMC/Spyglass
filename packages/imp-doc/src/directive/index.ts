import * as core from '@spyglassmc/core'
import { localeQuote, localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import { getCurrentFunctionID } from '../function.js'
import { formatComment, NewLine } from '../markdown.js'
import type { DocAccess, DocDirectiveNode, DocNode } from '../node/doc.js'
import {
	type DocDirective,
	type DocDirectiveHandlerContext,
	type DocDirectiveParserContext,
	type DocDirectiveReturn,
	type DocDirectiveSuggestCtx,
	registerDocDirective,
} from '../parser/doc.js'
import {
	AccessModifierDirective,
	CommandTreeDocDirective,
	DefaultDocDirective,
	GreedyStringDirective,
	McdocDirective,
	ScopedAccessModifierDirective,
} from './abstract.js'

export function registerDocDirectives(meta: core.MetaRegistry): void {
	const directives: DocDirective[] = [
		new PublicDirective(),
		DirectiveAlias('api', new PublicDirective()),
		new InternalDirective(),
		new ProtectedDirective(),
		new PrivateDirective(),
		new LocalDirective(),
		new HandlesDirective(),
		DirectiveAlias('handle', new HandlesDirective()),
		DirectiveAlias('callby', new HandlesDirective()),
		new UserDirective(),
		new ChatOnlyDirective(),
		new DeprecatedDirective(),
		new OverrideDirective(),
		new ReturnsDirective(),
		DirectiveAlias('return', new ReturnsDirective()),
		new ContextDirective(),
		new ReadsDirective(),
		DirectiveAlias('read', new ReadsDirective()),
		new WritesDirective(),
		DirectiveAlias('write', new WritesDirective()),
		new InputDirective(),
		new ResultDirective(),
		new SuccessDirective(),
		new VoidDirective(),
		new TypeDirective(),
		new MacroDirective(),
		new AuthorDirective(),
		new PredicateDirective(),
		new ReadonlyDirective(),
	]
	for (const directive of directives) {
		registerDocDirective(meta, directive)
	}
}

function DirectiveAlias(alias: string, parent: DefaultDocDirective): DefaultDocDirective {
	return Object.assign(
		Object.create(parent, {
			description: {
				get: () => {
					if (!parent.description) {
						return []
					}
					return [
						italic(code('@' + alias) + space('=>') + code('@' + parent.identifier)),
						...parent.description,
					]
				},
				configurable: true,
				enumerable: true,
			},
		}),
		{
			identifier: alias,
			aliasOf: parent.identifier,
			includeInSuggestion: () => false,
		},
	)
}

class PublicDirective extends AccessModifierDirective {
	override readonly identifier = 'public'
	override modifyAccess(
		_directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
	): DocAccess {
		return { visibility: core.SymbolVisibility.Public }
	}
}

class PrivateDirective extends ScopedAccessModifierDirective {
	override readonly identifier = 'private'
	override modifyAccess(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		ctx: core.BinderContext,
	): DocAccess {
		return {
			visibility: core.SymbolVisibility.Private,
			visibleWithin: this.withinRules(directive, ctx) ?? this.parentRules('%parent', ctx),
		}
	}
}

class LocalDirective extends AccessModifierDirective {
	override readonly identifier = 'local'
	override modifyAccess(
		_directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
	): DocAccess {
		return { visibility: 'local' }
	}
}

class HandlesDirective extends CommandTreeDocDirective {
	override readonly identifier = 'handles'
	override readonly allowedTargets = ['function']
	override readonly parser_id: string = 'impdoc:callby_arguments'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocDirectiveReturn {
		let desc: string = italic('@' + this.identifier + ' ' + directive.arguments[0])
			+ space(code(directive.arguments.slice(1).join(' ')))
		desc += dashIfNotEmpty(formatComment(directive.inputComment))
		return {
			desc: [desc],
		}
	}
}

class UserDirective extends DefaultDocDirective {
	override readonly identifier = 'user'
	// TODO
}

class ChatOnlyDirective extends DefaultDocDirective {
	override readonly identifier = 'chatonly'
	override readonly allowedTargets = ['function']
	// TODO
}

class ProtectedDirective extends ScopedAccessModifierDirective {
	override readonly identifier = 'protected'
	override modifyAccess(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		ctx: core.BinderContext,
	): DocAccess {
		const namespace = ctx.meta.resolveResourceLocation?.(ctx.doc.uri, ctx)?.namespace
		return {
			visibility: core.SymbolVisibility.Protected,
			visibleWithin: this.withinRules(directive, ctx)
				?? (namespace === undefined ? [{ glob: '' }] : [{ namespace }]),
		}
	}
}

class InternalDirective extends AccessModifierDirective {
	override readonly identifier = 'internal'
	override modifyAccess(
		_directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
	): DocAccess {
		return { visibility: core.SymbolVisibility.Internal }
	}
}

class AuthorDirective extends GreedyStringDirective {
	override readonly identifier = 'author'
	// Not including author as part of the description, so do nothing here
}

class ReadonlyDirective extends GreedyStringDirective {
	override readonly identifier = 'readonly'
	override readonly allowedTargets? = ['tag', 'score', 'bossbar', 'storage', 'stopwatch']
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
		_input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		const desc: string = bold('@' + italic(this.identifier))
			+ dashIfNotEmpty(directive.arguments[0])
		return {
			desc: [desc],
		}
	}
}

class DeprecatedDirective extends GreedyStringDirective {
	override readonly identifier = 'deprecated'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
		_input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		const desc: string = bold('@' + italic(this.identifier))
			+ dashIfNotEmpty(directive.arguments[0])
		return {
			mark_deprecated: true,
			desc: [desc],
		}
	}
}

class OverrideDirective extends AccessModifierDirective {
	override readonly identifier = 'override'

	override parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		ctx: core.ParserContext,
	): void {
		if (!src.skipSpace().canReadInLine()) {
			return
		}
		const start = src.cursor
		const raw = src.readUntil(...core.Whitespaces)
		directive.arguments.push(raw)
		const range = core.Range.create(start, src)
		const value = Number(raw)
		if (!/^[+-]?\d+$/.test(raw) || !Number.isInteger(value)) {
			ctx.err.report(localize('expected', localize('integer')), range)
			return
		}
		if (src.skipSpace().canReadInLine()) {
			const extra = src.cursor
			ctx.err.report(
				localize('mcfunction.parser.trailing', src.readLine()),
				core.Range.create(extra, src),
			)
			return
		}
		const level: core.IntegerNode = { type: 'integer', range, value }
		directive.argumentNode = level
		directive.children.push(level)
	}

	override modifyAccess(directive: core.DeepReadonly<DocDirectiveNode>) {
		if (!directive.arguments.length) {
			return { overrideLevel: 1 }
		}
		const level = directive.argumentNode
		return level && core.IntegerNode.is(level) ? { overrideLevel: level.value } : undefined
	}
}

class ContextDirective extends CommandTreeDocDirective {
	override readonly identifier = 'context'
	override readonly allowedTargets = ['function']
	override readonly parser_id: string = 'impdoc:context_arguments'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocDirectiveReturn {
		let wellKnownContext: string = ''
		let context_description: string = directive.arguments.slice(1).join(' ')
		if (directive.arguments[0] === 'root') {
			wellKnownContext = space(bold('Server'))
		} else if (directive.arguments[0] === 'any') {
			wellKnownContext = space(bold(localize('mcfunction.context.any')))
		} else if (directive.arguments[0] === 'player') {
			wellKnownContext = space(bold(localize('mcfunction.context.player')))
		} else {
			context_description = directive.arguments.join(' ')
		}
		let desc: string = italic('@' + this.identifier) + ' '
			+ wellKnownContext
			+ dashIfNotEmpty(context_description)
		desc += dashIfNotEmpty(formatComment(directive.inputComment))
		return {
			desc: [desc],
		}
	}
}

class ReadsDirective extends CommandTreeDocDirective {
	override readonly identifier = 'reads'
	override readonly allowedTargets = ['function']
	override readonly allowDuplicates: boolean = true
	override readonly parser_id: string = 'impdoc:read_write_arguments'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocDirectiveReturn {
		let desc: string = italic('@' + this.identifier) + ' '
			+ italic(directive.arguments[0])
			+ ' '
			+ code(directive.arguments.slice(1).join(' '))
		desc += Dash + formatComment(directive.inputComment)
		return {
			desc: [desc],
		}
	}
}

class WritesDirective extends CommandTreeDocDirective {
	override readonly identifier = 'writes'
	override readonly allowedTargets = ['function']
	override readonly allowDuplicates: boolean = true
	override readonly parser_id: string = 'impdoc:read_write_arguments'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocDirectiveReturn {
		let desc: string = italic('@' + this.identifier) + ' '
			+ italic(directive.arguments[0])
			+ ' '
			+ code(directive.arguments.slice(1).join(' '))
		desc += dashIfNotEmpty(formatComment(directive.inputComment))
		return {
			desc: [desc],
		}
	}
}

class InputDirective extends CommandTreeDocDirective {
	override readonly identifier = 'input'
	override readonly allowedTargets = ['function']
	override readonly allowDuplicates: boolean = true
	override readonly parser_id: string = 'impdoc:input_arguments'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
	): DocDirectiveReturn {
		let desc: string = italic('@' + this.identifier) + ' '
			+ italic(directive.arguments[0])
			+ ' '
			+ code(directive.arguments.slice(1).join(' '))
		desc += dashIfNotEmpty(formatComment(directive.inputComment))
		return {
			desc: [desc],
		}
	}
}

class ReturnsDirective extends DefaultDocDirective {
	override readonly identifier = 'returns'
	override readonly allowedTargets = ['function']
	override parseArguments(
		src: core.Source,
		directive: DocDirectiveNode,
		_ctx: core.ParserContext,
		input: DocDirectiveParserContext,
	): void {
		src.skipSpace()
		if (src.canReadInLine()) {
			directive.arguments.push(src.readLine())
		} else {
			directive.arguments.push('')
		}
		while (
			input.readDirective(identifier =>
				identifier === 'result' || identifier === 'success' || identifier === 'void'
			)
		) {
		}
	}
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
		input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		const values = new Map<string, string>()
		for (const child of directive.docDirectives) {
			const result = input.handleDirective(child)
			if (result) {
				values.set(child.identifier, result.desc?.join('\n') ?? '')
			}
		}
		// If void is the only provided information
		if (
			!directive.arguments[0]
			&& !values.has('result') && !values.has('success') && values.has('void')
		) {
			return {
				desc: [italic('@returns') + ' ' + bold('void') + (values.get('void') ?? '')],
				data: Object.fromEntries(values),
			}
		}
		const lines: string[] = [
			directive.arguments[0]
				? italic('@returns') + `${Dash}${directive.arguments[0]}`
				: italic('@returns'),
		]
		lines.push(
			...['result', 'success'].filter(key => values.has(key))
				.map(key => Indent + bold(key) + Dash + values.get(key)),
		)
		lines.push(
			...['void'].filter(key => values.has(key))
				.map(key => Indent + bold(key) + values.get(key)),
		)
		return {
			desc: [lines.join(NewLine)],
			data: Object.fromEntries(values),
		}
	}
}

class ResultDirective extends GreedyStringDirective {
	override includeInSuggestion(
		_ctx: core.CompleterContext,
		input: DocDirectiveSuggestCtx,
	): boolean {
		return input.possibleCallers.some(caller => caller.identifier === 'returns')
	}
	override readonly identifier = 'result'
	override readonly hasMandatoryArgument: boolean = true
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		ctx: core.BinderContext,
		input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		if (input.caller?.identifier !== 'returns') {
			ctx.err.report(
				localize(
					'mcfunction.doc.directive.diagnostic.wrong_context.reason',
					localeQuote(this.identifier),
					localeQuote('@returns'),
				),
				directive.identifierRange,
			)
			return {}
		}
		return { desc: [directive.arguments[0] ?? ''] }
	}
}

class SuccessDirective extends GreedyStringDirective {
	override includeInSuggestion(
		_ctx: core.CompleterContext,
		input: DocDirectiveSuggestCtx,
	): boolean {
		return input.possibleCallers.some(caller => caller.identifier === 'returns')
	}
	override readonly identifier = 'success'
	override readonly hasMandatoryArgument: boolean = true
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		ctx: core.BinderContext,
		input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		if (input.caller?.identifier !== 'returns') {
			ctx.err.report(
				localize(
					'mcfunction.doc.directive.diagnostic.wrong_context.reason',
					localeQuote(this.identifier),
					localeQuote('@returns'),
				),
				directive.identifierRange,
			)
			return {}
		}
		return { desc: [directive.arguments[0] ?? ''] }
	}
}

class VoidDirective extends GreedyStringDirective {
	override includeInSuggestion(
		_ctx: core.CompleterContext,
		input: DocDirectiveSuggestCtx,
	): boolean {
		return input.possibleCallers.some(caller => caller.identifier === 'returns')
	}
	override readonly identifier = 'void'
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		ctx: core.BinderContext,
		input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		if (input.caller?.identifier !== 'returns') {
			ctx.err.report(
				localize(
					'mcfunction.doc.directive.diagnostic.wrong_context.reason',
					localeQuote(this.identifier),
					localeQuote('@returns'),
				),
				directive.identifierRange,
			)
			return {}
		}
		const desc: string = directive.arguments[0] ?? ''
		return (desc === '') ? { desc: [''] } : { desc: [Dash + desc] }
	}
}

class PredicateDirective extends GreedyStringDirective {
	override readonly identifier = 'predicate'
	override readonly allowedTargets = ['function', 'predicate']
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		_node: DocNode,
		_ctx: core.BinderContext,
		_input: DocDirectiveHandlerContext,
	): DocDirectiveReturn {
		const desc: string = '@' + italic(this.identifier) + dashIfNotEmpty(directive.arguments[0])
		return { desc: [desc] }
	}
}

class TypeDirective extends McdocDirective {
	override readonly identifier = 'type'
	override readonly allowDuplicates: boolean = true
}

class MacroDirective extends McdocDirective {
	override readonly identifier = 'macro'
	override readonly allowedTargets = ['function']
	// Let the dispatcher report duplicates.
	override readonly allowDuplicates = true
	override includeInSuggestion(ctx: core.CompleterContext, input: DocDirectiveSuggestCtx) {
		return super.includeInSuggestion(ctx, input)
			&& !input.node.docDirectives.some(d =>
				d !== input.occurrence && d.identifier === this.identifier
			)
	}
	override handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		node: DocNode,
		ctx: core.BinderContext,
	): DocDirectiveReturn {
		const field = node.fields[0]
		const target = directive.argumentNode as core.AstNode | undefined
		if (!core.ResourceLocationNode.is(field) || !mcdoc.TypeNode.is(target)) {
			return {}
		}
		if (
			node.isFunctionHeader
			&& core.ResourceLocationNode.toString(field, 'full') !== getCurrentFunctionID(ctx)
		) {
			return {}
		}
		mcdoc.binder.bindDispatcherCase(
			ctx,
			'minecraft:function_parameters',
			core.ResourceLocationNode.toString(field, 'short'),
			target,
			directive.identifierRange,
		)
		return {}
	}
	protected override parseType(
		input: core.Source,
		ctx: core.ParserContext,
	): core.Result<mcdoc.TypeNode> {
		input.skipWhitespace()
		let source = input
		const structLiteral = 'struct'
		if (input.tryPeek('{')) {
			const shift = structLiteral.length - input.innerCursor
			source = new core.Source(structLiteral + input.string.slice(input.innerCursor), [
				{
					inner: core.Range.create(0, structLiteral.length),
					outer: core.Range.create(input.cursor),
				},
				...input.indexMap.filter(pair => pair.inner.end > input.innerCursor).map(pair => ({
					inner: core.Range.create(
						Math.max(structLiteral.length, pair.inner.start + shift),
						pair.inner.end + shift,
					),
					outer: pair.outer,
				})),
			])
		}
		const type = mcdoc.type(source, ctx)
		if (source !== input) {
			input.innerCursor += source.innerCursor - structLiteral.length
		}
		if (mcdoc.StructNode.is(type) || mcdoc.ReferenceTypeNode.is(type)) {
			return type
		}
		ctx.err.report(localize('expected', localize('mcdoc.type.struct')), type)
		return core.Failure
	}
}

const Indent: string = '\u00A0\u00A0\u00A0\u00A0'
const Dash: string = ' — '

function code(str: string | undefined): string {
	return str ? '`' + str + '`' : ''
}

function space(str: string | undefined): string {
	return str ? ' ' + str + ' ' : ''
}

function dashIfNotEmpty(str: string | undefined): string {
	if (!str || str === '') {
		return ''
	}
	return Dash + str
}

function bold(str: string | undefined): string {
	if (!str) {
		return ''
	}
	return `**${str}**`
}

function italic(str: string | undefined): string {
	if (!str) {
		return ''
	}
	return `*${str}*`
}
