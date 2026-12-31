import type * as core from '@spyglassmc/core'
import type * as mcf from '@spyglassmc/mcfunction'
import { dissectUri } from '../../binder/index.js'

const macroArgument: core.SyncBinder<mcf.MacroArgumentNode> = (node, ctx) => {
	// exclude macro arguments in command templates
	if (node.parent?.parent?.type !== 'mcfunction:entry') {
		return
	}
	if (
		!node.value || !/^[a-zA-Z0-9_]+$/.test(node.value)
		|| ctx.doc.getText()[node.range.end - 1] !== ')'
	) {
		return
	}
	const parts = dissectUri(ctx.doc.uri, ctx)
	if (!parts?.ok || parts.category !== 'function') {
		return
	}
	const functionId = `${parts.namespace}:${parts.identifier}`
	const scope = { doc: ctx.doc, node }
	if (!ctx.symbols.query(scope, 'function', functionId).symbol) {
		return
	}

	ctx.symbols.query(scope, 'function', functionId, node.value).enter({
		subcategory: 'macro',
		usage: { type: 'definition', node },
	})
}

export function register(meta: core.MetaRegistry) {
	meta.registerBinder<mcf.MacroArgumentNode>('mcfunction:macro/argument', macroArgument)
}
