import type * as core from '@spyglassmc/core'
import type * as mcf from '@spyglassmc/mcfunction'
import { dissectUri } from '../../binder/index.js'

const macroArgument: core.SyncBinder<mcf.MacroArgumentNode> = (node, ctx) => {
	if (!node.value) {
		return
	}
	const parts = dissectUri(ctx.doc.uri, ctx)
	if (!parts?.ok || parts.category !== 'function') {
		return
	}
	const functionId = `${parts.namespace}:${parts.identifier}`
	if (!ctx.symbols.query(ctx.doc, 'function', functionId).symbol) {
		return
	}

	ctx.symbols.query(ctx.doc, 'function', functionId, node.value)
		.ifDeclared((_, query) => query.enter({ usage: { type: 'reference', node } }))
		.elseEnter({
			data: { subcategory: 'macro' },
			usage: { type: 'definition', node },
		})
}

export function register(meta: core.MetaRegistry) {
	meta.registerBinder<mcf.MacroArgumentNode>('mcfunction:macro/argument', macroArgument)
}
