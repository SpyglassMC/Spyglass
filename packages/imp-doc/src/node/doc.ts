import type * as core from '@spyglassmc/core'

type LocalAccess = {
	visibility: 'local'
}

export type DocAccess =
	| ((core.SymbolAccess | LocalAccess) & { overrideLevel?: number })
	| {
		visibility?: undefined
		overrideLevel: number
	}

export interface DocNode extends core.AstNode {
	type: 'impdoc:doc'
	children: core.AstNode[]
	fields: core.AstNode[]
	docDirectives: DocDirectiveNode[]
	directive: core.LiteralNode
	commentDescription?: string
	description?: string
	deprecated?: boolean
	symbolData?: Record<string, unknown>
	isFunctionHeader?: boolean
	isImplicitFunction?: boolean
	valid: boolean
	access?: core.SymbolAccessList | readonly [LocalAccess]
	overrideLevel?: number
}

export interface DocDirectiveNode extends core.AstNode {
	type: 'impdoc:directive'
	identifier: string
	alias?: string
	children: core.AstNode[]
	identifierRange: core.Range
	arguments: string[]
	argumentNode?: core.AstNode
	inputComment?: string
	/** References to the nested directives in children */
	docDirectives: DocDirectiveNode[]
	argumentSuggestions?: { range: core.Range; identifiers: string[] }[]
	isInline: boolean
	valid: boolean
}

export namespace DocNode {
	export function is(
		node: core.DeepReadonly<core.AstNode> | undefined,
	): node is core.DeepReadonly<DocNode> {
		return node?.type === 'impdoc:doc'
	}
}
