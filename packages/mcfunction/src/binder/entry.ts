import * as core from '@spyglassmc/core'
import { bindDoc, DocNode, restoreFunctionDefinition } from '@spyglassmc/imp-doc'
import type { McfunctionNode } from '../node/index.js'

export const entry = core.AsyncBinder.create<McfunctionNode>(async (node, ctx) => {
	restoreFunctionDefinition(ctx)
	if (node.parent?.type === 'file') {
		node.parent.locals = core.LocalSymbol.createTable()
	}
	for (const child of node.children) {
		if (DocNode.is(child)) {
			await bindDoc(child, ctx)
		}
	}
	for (const child of node.children) {
		if (!DocNode.is(child)) {
			await ctx.meta.getBinder(child.type)(child, ctx)
		}
	}
})
