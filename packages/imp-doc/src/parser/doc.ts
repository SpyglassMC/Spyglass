import * as core from '@spyglassmc/core'
import { localeQuote, localize } from '@spyglassmc/locales'
import type { DocAccess, DocDirectiveNode, DocNode } from '../node/doc.js'

/**
 * The return type of a documentation directive handler.
 */
export type DocDirectiveReturn = {
	/** The documentation produced. Joined with `\n` */
	desc?: string[]
	/** Additional data produced by the directive handler. */
	data?: Record<string, unknown>
	/** Mark the documented symbol as deprecated. False or absence does not undo another handler's mark. */
	mark_deprecated?: boolean
}

export interface DocCommentInput {
	readonly text: string
	readonly indent: number
	/** The complete comment line, including # and indentation. */
	readonly range: core.Range
	readonly textRange: core.Range
}

export interface DocDirectiveParserContext {
	readonly caller?: core.DeepReadonly<DocDirectiveNode>
	readonly indent: number
	/** Inspect a more deeply indented ordinary comment without consuming it. */
	peekComment(): DocCommentInput | undefined
	/** Read and consume a more deeply indented ordinary comment if accepted. */
	readComment(accepts?: (comment: DocCommentInput) => boolean): DocCommentInput | undefined
	/** Read another directive as the input */
	readDirective(accepts: (identifier: string) => boolean): DocDirectiveNode | undefined
}

export interface DocDirectiveSuggestCtx {
	readonly node: core.DeepReadonly<DocNode>
	readonly occurrence?: core.DeepReadonly<DocDirectiveNode>
	readonly possibleCallers: readonly core.DeepReadonly<DocDirectiveNode>[]
}

export interface DocDirectiveHandlerContext {
	readonly caller?: core.DeepReadonly<DocDirectiveNode>
	handleDirective(child: core.DeepReadonly<DocDirectiveNode>): DocDirectiveReturn | undefined
}

/*
	Represents a documentation target.
*/
export interface DocTargets {
	/** Its identifier, for example, `tag` */
	readonly identifier: string
	/**
	 * Its own parser for fields.
	 * @returns Whether the fields are valid.
	 */
	parser(src: core.Source, ctx: core.ParserContext, node: DocNode): boolean

	binder(node: DocNode, ctx: core.BinderContext): void
	completer(node: core.DeepReadonly<DocNode>, ctx: core.CompleterContext): core.CompletionItem[]
}

/*
	Represents a documentation directive.
*/
export interface DocDirective {
	/** Its identifier, for example, `public` */
	readonly identifier: string
	readonly aliasOf?: string
	/** If present, limit doc targets that can use this doc directive*/
	readonly allowedTargets?: readonly string[]
	/** If this directive is an access modifier */
	readonly isAccessModifier: boolean
	/** If it requires one or more arguments */
	readonly hasMandatoryArgument: boolean
	/** If it may appear multiple times */
	readonly allowDuplicates: boolean
	/** Its description. Should be a list of localize key */
	readonly description?: string[]
	completer?(
		directive: core.DeepReadonly<DocDirectiveNode>,
		ctx: core.CompleterContext,
	): core.CompletionItem[]
	parseArguments?(
		src: core.Source,
		directive: DocDirectiveNode,
		ctx: core.ParserContext,
		input: DocDirectiveParserContext,
	): void
	modifyAccess(
		directive: core.DeepReadonly<DocDirectiveNode>,
		node: DocNode,
		ctx: core.BinderContext,
	): DocAccess | undefined
	handleDirective(
		directive: core.DeepReadonly<DocDirectiveNode>,
		node: DocNode,
		ctx: core.BinderContext,
		input: DocDirectiveHandlerContext,
	): DocDirectiveReturn
	/** Whether this directive should be included in suggestion lists.
	 * Note that this does not affect the actual parsing or handling of the directive.
	 */
	includeInSuggestion(ctx: core.CompleterContext, input: DocDirectiveSuggestCtx): boolean
}

export function registerDocTarget(meta: core.MetaRegistry, target: DocTargets): void {
	if (target.identifier === '') {
		throw new Error('Doc target must have a non-empty identifier')
	}
	meta.registerCustom<DocTargets>('impdoc:target', target.identifier, target)
}

export function registerDocDirective(meta: core.MetaRegistry, directive: DocDirective): void {
	if (directive.identifier === '') {
		throw new Error('Doc directive must have a non-empty identifier')
	}
	meta.registerCustom<DocDirective>('impdoc:directive', directive.identifier, directive)
}

/** Writes a symbol declaration for a doc block */
export function doc(
	src: core.Source,
	ctx: core.ParserContext,
	isFunctionHeader?: boolean,
): DocNode {
	// Only empty line and normal comments may precede the function header.
	isFunctionHeader ??= src.innerCursor
		=== /^(?:[ \t\r\n]|#(?!>)[^\r\n]*)*/.exec(src.string)![0].length
	const start = src.cursor
	src.skip(2).skipSpace()
	const inlineDirectives: DocDirectiveNode[] = []
	while (src.tryPeek('@')) {
		inlineDirectives.push(parseDirective(src, true, ctx))
		src.skipSpace()
	}
	const directiveStart = src.cursor
	const docTargets = ctx.meta.getCustom<DocTargets>('impdoc:target')
	const names = isFunctionHeader ? ['function'] : [...(docTargets?.keys() ?? [])]
	const directive: core.LiteralNode = {
		type: 'literal',
		range: core.Range.create(directiveStart),
		value: src.readUntil(...core.Whitespaces),
		options: { pool: names, colorTokenType: 'type' },
	}
	directive.range.end = src.cursor
	const isImplicitFunction = isFunctionHeader
		&& !directive.value.startsWith('@')
		&& directive.value !== 'function'
		&& !docTargets?.has(directive.value)
	if (isImplicitFunction) {
		src.cursor = directiveStart
		directive.value = 'function'
		directive.range.end = directiveStart
	}
	const ans: DocNode = {
		type: 'impdoc:doc',
		range: core.Range.create(start),
		children: [...inlineDirectives, directive],
		fields: [],
		docDirectives: inlineDirectives,
		directive,
		valid: false,
		isFunctionHeader,
		isImplicitFunction,
	}
	const docTarget = isFunctionHeader && directive.value !== 'function'
		? undefined
		: docTargets?.get(directive.value)
	const docBlockLines: string[] = []
	if (docTarget) {
		src.skipSpace()
		ans.valid = docTarget.parser(src, ctx, ans)
		const descriptionStart = src.cursor
		src.skipSpace()
		if (src.canReadInLine()) {
			src.cursor = descriptionStart
			const comment = src.readLine()
			docBlockLines.push(comment)
			const commentNode: core.CommentNode = {
				type: 'comment',
				prefix: '',
				comment,
				range: core.Range.create(descriptionStart, src),
			}
			ans.children.push(commentNode)
		}
	} else {
		ctx.err.report(localize('expected', names), directive)
		src.readLine()
	}
	for (const occurrence of inlineDirectives) {
		occurrence.valid = validateDirective(occurrence, docTarget, ctx)
		ans.valid = ans.valid && occurrence.valid
	}

	// Look ahead for block doc and directives
	while (true) {
		const next = src.clone().nextLine().skipSpace()
		if (!next.tryPeek('#') || next.tryPeek('#>')) {
			break
		}
		src.cursor = next.cursor
		const commentStart = src.cursor
		src.skip()
		const contentStart = src.cursor
		src.skipSpace()
		if (src.tryPeek('@')) {
			const indent = src.cursor - contentStart
			const occurrence = parseDirective(src, false, ctx, undefined, indent)
			occurrence.range.start = commentStart
			occurrence.valid = validateDirective(occurrence, docTarget, ctx)
			ans.valid = ans.valid && occurrence.valid
			ans.docDirectives.push(occurrence)
			ans.children.push(occurrence)
			continue
		}
		src.cursor = contentStart
		const comment = src.readLine()
		docBlockLines.push(comment)
		const commentNode: core.CommentNode = {
			type: 'comment',
			prefix: '#',
			comment,
			range: core.Range.create(commentStart, src),
		}
		ans.children.push(commentNode)
	}
	ans.description = docBlockLines.length ? docBlockLines.join('\n') : undefined
	ans.commentDescription = ans.description
	ans.range.end = src.cursor
	return ans
}

export function getDirectiveDescription(directive: DocDirective): string | undefined {
	return directive.description?.length
		? directive.description.map(key => localize(key)).join('  \n')
		: undefined
}

export function isDocDirectiveAllowed(directive: DocDirective, target: DocTargets): boolean {
	return directive.allowedTargets?.includes(target.identifier) ?? true
}

export function getDocDirective(
	meta: core.MetaRegistry,
	identifier: string,
): DocDirective | undefined {
	return meta.getCustom<DocDirective>('impdoc:directive')?.get(identifier)
}

function peekIndentedDocLine(src: core.Source, indent: number) {
	const next = src.clone().nextLine().skipSpace()
	if (!next.trySkip('#') || next.tryPeek('>')) {
		return undefined
	}
	const commentStart = next.cursor - 1
	const contentStart = next.cursor
	next.skipSpace()
	const childIndent = next.cursor - contentStart
	return childIndent > indent ? { next, commentStart, childIndent } : undefined
}

function peekCommentInput(src: core.Source, indent: number): DocCommentInput | undefined {
	const line = peekIndentedDocLine(src, indent)
	if (!line || line.next.tryPeek('@')) {
		return undefined
	}
	const textStart = line.next.cursor
	const text = line.next.readLine()
	return {
		text,
		indent: line.childIndent,
		range: core.Range.create(line.commentStart, line.next),
		textRange: core.Range.create(textStart, line.next),
	}
}

function parseDirective(
	src: core.Source,
	isInline: boolean,
	ctx: core.ParserContext,
	caller?: DocDirectiveNode,
	indent = 0,
): DocDirectiveNode {
	const cursorStart = src.cursor
	// skip initial '@'
	src.skip()
	const identifier = src.readUntil(...core.Whitespaces)
	const registered = getDocDirective(ctx.meta, identifier)
	const aliasOf = registered?.aliasOf
	const identifierRange = core.Range.create(cursorStart, src)
	const node: DocDirectiveNode = {
		type: 'impdoc:directive',
		range: core.Range.create(cursorStart, src),
		identifier: aliasOf ?? identifier,
		...(aliasOf ? { alias: identifier } : {}),
		identifierRange,
		arguments: [],
		children: [],
		docDirectives: [],
		isInline,
		valid: false,
	}
	if (!isInline) {
		const directive = aliasOf ? getDocDirective(ctx.meta, aliasOf) : registered
		const input: DocDirectiveParserContext = {
			caller,
			indent,
			peekComment: () => peekCommentInput(src, indent),
			readComment: accepts => {
				const comment = peekCommentInput(src, indent)
				if (!comment || (accepts && !accepts(comment))) {
					return undefined
				}
				src.cursor = comment.range.end
				node.children.push(
					{
						type: 'comment',
						prefix: '#',
						comment: comment.text,
						range: comment.range,
					} as core.CommentNode,
				)
				return comment
			},
			readDirective: accepts => {
				const line = peekIndentedDocLine(src, indent)
				if (!line) {
					return undefined
				}
				const { next, commentStart, childIndent } = line
				const suggestionStart = next.cursor
				if (!next.tryPeek('@')) {
					return undefined
				}
				const identifiers = [
					...(ctx.meta.getCustom<DocDirective>('impdoc:directive')?.keys() ?? []),
				]
					.filter(accepts)
				const suggestionEnd = next.clone().readLine().length + suggestionStart
				node.argumentSuggestions ??= []
				node.argumentSuggestions.push({
					range: core.Range.create(suggestionStart, suggestionEnd),
					identifiers,
				})
				if (!next.trySkip('@')) {
					return undefined
				}
				const childIdentifier = next.readUntil(...core.Whitespaces)
				if (!accepts(getDocDirective(ctx.meta, childIdentifier)?.aliasOf ?? childIdentifier)) {
					return undefined
				}
				src.cursor = suggestionStart
				const child = parseDirective(src, false, ctx, node, childIndent)
				child.range.start = commentStart
				child.valid = validateDirective(child, undefined, ctx)
				node.children.push(child)
				node.docDirectives.push(child)
				return child
			},
		}
		if (directive?.parseArguments) {
			directive.parseArguments(src, node, ctx, input)
		} else {
			while (src.skipSpace().canReadInLine()) {
				node.arguments.push(src.readUntil(...core.Whitespaces))
			}
		}
		src.readLine()
	}
	node.range.end = src.cursor
	return node
}

function validateDirective(
	node: DocDirectiveNode,
	target: DocTargets | undefined,
	ctx: core.ParserContext,
): boolean {
	const identifier = node.alias ?? node.identifier
	const docDirective = getDocDirective(ctx.meta, node.identifier)
	if (!docDirective) {
		// Do not report an error for unknown directives for compatibility
		return true
	}
	const alias = node.alias && getDocDirective(ctx.meta, node.alias)
	node.hover = getDirectiveDescription(alias || docDirective)
	if (target && !isDocDirectiveAllowed(docDirective, target)) {
		ctx.err.report(
			localize(
				'mcfunction.doc.directive.diagnostic.disallowed',
				localeQuote(identifier),
				localeQuote(target.identifier),
			),
			node,
		)
		return false
	}
	if (node.isInline && docDirective.hasMandatoryArgument) {
		ctx.err.report(localize('mcfunction.doc.directive.diagnostic.inline'), node)
		return false
	}
	if (!node.isInline && docDirective.hasMandatoryArgument && !node.arguments.length) {
		ctx.err.report(
			localize('mcfunction.doc.directive.diagnostic.argument', localeQuote(identifier)),
			node.identifierRange,
		)
		return false
	}
	return true
}
