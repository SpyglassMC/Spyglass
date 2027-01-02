import * as core from '@spyglassmc/core'
import { localeQuote, localize } from '@spyglassmc/locales'
import { formatComment } from '../markdown.js'
import type { DocDirectiveNode, DocNode } from '../node/doc.js'
import {
	type DocDirectiveReturn,
	type DocTargets,
	getDocDirective,
	isDocDirectiveAllowed,
} from '../parser/doc.js'

export function declareDocSymbol(
	node: DocNode,
	field: core.AstNode,
	category: string,
	identifier: string,
	ctx: core.BinderContext,
): core.SymbolQuery {
	const [first, ...rest] = node.access ?? defaultAccess
	const contribution = {
		desc: node.description ?? '',
		deprecated: node.deprecated,
		data: node.symbolData,
	}
	if (first.visibility === 'local') {
		return ctx.symbols.queryLocal(
			{ doc: ctx.doc, node: field },
			core.LocalSymbolVisibility.File,
			category,
			identifier,
		).enter({ contribution, usage: { type: 'declaration', node: field } })
	}
	return ctx.symbols.query(ctx.doc, category, identifier).declare({
		node: field,
		access: [first, ...rest],
		overrideLevel: node.overrideLevel,
		...contribution,
	})
}

export const bindDoc = core.AsyncBinder.create<DocNode>(async (node, ctx) => {
	if (!node.valid) {
		return
	}
	const docTarget = ctx.meta.getCustom<DocTargets>('impdoc:target')?.get(node.directive.value)
	if (!docTarget) {
		return
	}
	// Resolve the access policy before binding the target.
	node.access = undefined
	node.overrideLevel = undefined
	node.deprecated = undefined
	node.symbolData = undefined
	node.access = resolveDocAccess(node, ctx)
	for (const occurrence of node.docDirectives) {
		if (occurrence.argumentNode?.type.startsWith('mcdoc:')) {
			await core.binder.fallback(occurrence, ctx)
		} else {
			core.binder.fallbackSync(occurrence, ctx)
		}
	}
	const seenDirectives = new Set<string>()
	const descriptions: string[] = []
	for (const occurrence of node.docDirectives) {
		if (occurrence.valid) {
			const result = handleDocDirective(occurrence, docTarget, node, ctx, seenDirectives)
			if (result?.desc?.length) {
				descriptions.push(result.desc.join('\n'))
			}
		}
	}
	node.description = [formatComment(node.commentDescription), ...descriptions]
		.filter(value => value !== '')
		.join('\n\n') || undefined
	docTarget.binder(node, ctx)
})

const defaultAccess: core.SymbolAccessList = [{ visibility: core.SymbolVisibility.Public }]

function resolveDocAccess(node: DocNode, ctx: core.BinderContext): NonNullable<DocNode['access']> {
	const { Public, Internal, Private, Protected } = core.SymbolVisibility
	const seenScopes = new Set<core.SymbolVisibility | 'local'>()
	const privateRules = new Map<string, core.VisibilityRule>()
	const protectedRules = new Map<string, core.VisibilityRule>()
	const accessModifierSeen = new Set<string>()
	for (const occurrence of node.docDirectives) {
		const docDirective = getDocDirective(ctx.meta, occurrence.identifier)
		if (
			!occurrence.valid || !docDirective?.isAccessModifier
			|| (!docDirective.allowDuplicates && accessModifierSeen.has(docDirective.identifier))
		) {
			continue
		}
		accessModifierSeen.add(docDirective.identifier)
		const access = docDirective.modifyAccess(occurrence, node, ctx)
		if (access?.overrideLevel !== undefined) {
			node.overrideLevel = access.overrideLevel
		}
		if (access?.visibility === undefined) {
			continue
		}
		seenScopes.add(access.visibility)
		if (access.visibility === Private || access.visibility === Protected) {
			const rules = access.visibility === Private ? privateRules : protectedRules
			for (const rule of access.visibleWithin) {
				rules.set(JSON.stringify([rule.uri, rule.glob, rule.namespace, rule.path]), rule)
			}
		}
	}
	if (seenScopes.size === 0 || seenScopes.has(Public)) {
		return defaultAccess
	}
	if (seenScopes.has(Internal)) {
		return [{ visibility: Internal }]
	}
	const sameRules = privateRules.size === protectedRules.size
		&& [...privateRules.keys()].every(key => protectedRules.has(key))
	const [firstPrivate, ...morePrivate] = privateRules.values()
	const [firstProtected, ...moreProtected] = protectedRules.values()
	const privateAccess: core.SymbolAccess | undefined = firstPrivate && !sameRules
		? { visibility: Private, visibleWithin: [firstPrivate, ...morePrivate] }
		: undefined
	if (firstProtected) {
		const protectedAccess: core.SymbolAccess = {
			visibility: Protected,
			visibleWithin: [firstProtected, ...moreProtected],
		}
		return privateAccess ? [privateAccess, protectedAccess] : [protectedAccess]
	}
	return privateAccess ? [privateAccess] : [{ visibility: 'local' }]
}

function handleDocDirective(
	occurrence: core.DeepReadonly<DocDirectiveNode>,
	target: DocTargets,
	node: DocNode,
	ctx: core.BinderContext,
	seenDirectives: Set<string>,
	caller?: core.DeepReadonly<DocDirectiveNode>,
): DocDirectiveReturn | undefined {
	const identifier = occurrence.identifier
	const range = occurrence.range
	const directive = getDocDirective(ctx.meta, identifier)
	if (!directive) {
		// Unknown directives are parsed for compatibility but do not bind.
		return undefined
	}
	if (!caller && !isDocDirectiveAllowed(directive, target)) {
		ctx.err.report(
			localize(
				'mcfunction.doc.directive.diagnostic.disallowed',
				localeQuote(identifier),
				localeQuote(target.identifier),
			),
			range,
		)
		return undefined
	}
	if (!directive.allowDuplicates && seenDirectives.has(identifier)) {
		ctx.err.report(
			localize(
				'mcfunction.doc.directive.diagnostic.duplicate',
				localeQuote(occurrence.alias ?? identifier),
			),
			occurrence.identifierRange,
			core.ErrorSeverity.Warning,
		)
		return undefined
	}
	seenDirectives.add(identifier)
	const seenChildren = new Set<string>()
	const children = new Set(occurrence.docDirectives)
	const handled = new Set<core.DeepReadonly<DocDirectiveNode>>()
	const result = directive.handleDirective(occurrence, node, ctx, {
		caller,
		handleDirective: child => {
			if (!children.has(child) || !child.valid || handled.has(child)) {
				return undefined
			}
			handled.add(child)
			return handleDocDirective(child, target, node, ctx, seenChildren, occurrence)
		},
	})
	if (result.mark_deprecated) {
		node.deprecated = true
	}
	return result
}
