import type { DeepReadonly } from '@spyglassmc/core'
import * as core from '@spyglassmc/core'
import { DocNode } from '@spyglassmc/imp-doc'
import type { CommandChildNode, McfunctionNode } from '../node/index.js'
import { CommandNode, MacroNode } from '../node/index.js'
import type { ArgumentTreeNode, RootTreeNode } from '../tree/index.js'
import { categorizeTreeChildren, redirect, resolveParentTreeNode } from '../tree/index.js'

export type MockNodesGetter = (
	treeNode: ArgumentTreeNode,
	prevNodes: CommandChildNode[],
	range: core.CompleterContext,
) => core.Arrayable<core.AstNode>

/**
 * @param getMockNodes A function that returns a mock AST Node from given {@link ArgumentTreeNode}. These mock nodes
 * will be used for completing the argument.
 */
export function entry(
	tree: RootTreeNode,
	getMockNodes: MockNodesGetter,
): core.Completer<McfunctionNode> {
	return (node, ctx) => {
		const childNode = core.AstNode.findChild(node, ctx.offset, true)
		if (CommandNode.is(childNode)) {
			return command(tree, getMockNodes)(childNode ?? CommandNode.mock(ctx.offset), ctx)
		} else if (DocNode.is(childNode)) {
			return core.completer.dispatch(childNode, ctx)
		} else if (MacroNode.is(childNode)) {
			return macroLine(ctx, node, childNode)
		} else {
			return []
		}
	}
}

export function command(
	tree: RootTreeNode,
	getMockNodes: MockNodesGetter,
): core.Completer<CommandNode> {
	return (node, ctx) => {
		const index = core.AstNode.findChildIndex(node, ctx.offset, true)
		const selectedChildNode: DeepReadonly<core.AstNode> | undefined = node.children[index]
			?.children[0]
		if (selectedChildNode) {
			return core.completer.dispatch(selectedChildNode, ctx)
		}

		const lastChildNode = core.AstNode.findLastChild(node, ctx.offset)
		if (!lastChildNode) {
			return Object.keys(tree.children ?? {}).map((v) =>
				core.CompletionItem.create(v, ctx.offset, { kind: core.CompletionKind.Keyword })
			)
		}

		const treePath = lastChildNode.path
		const { treeNode: parentTreeNode } = resolveParentTreeNode(redirect(tree, treePath), tree)
		if (!parentTreeNode?.children) {
			return []
		}

		const { literalTreeNodes, argumentTreeNodes } = categorizeTreeChildren(
			parentTreeNode.children,
		)

		const lastIndex = node.children.indexOf(lastChildNode)
		const prevNodes = node.children.slice(0, lastIndex + 1) as core.Mutable<CommandChildNode>[]

		return [
			...literalTreeNodes.map(([name]) =>
				core.CompletionItem.create(name, ctx.offset, { kind: core.CompletionKind.Keyword })
			),
			...argumentTreeNodes.flatMap(([_name, treeNode]) =>
				core.Arrayable.toArray(getMockNodes(treeNode, prevNodes, ctx)).flatMap((n) =>
					core.completer.dispatch({ ...n, parent: node as unknown as core.AstNode }, ctx)
				)
			),
		]
	}
}

export function macroLine(
	ctx: core.CompleterContext,
	node: DeepReadonly<McfunctionNode>,
	macroNode: DeepReadonly<MacroNode>,
) {
	if (!node.macroParameters?.length) {
		return []
	}
	const text = ctx.doc.getText()
	const offset = ctx.offset
	const before = text.slice(macroNode.range.start + 1, offset)
	const insideMacroParamRegex = /\$(?:\([a-zA-Z0-9_]*)?$/
	const prefix = insideMacroParamRegex.exec(before)?.[0]
	if (prefix) {
		const start = offset - prefix.length
		const macroName = /^\$\([a-zA-Z0-9_]*\)?/.exec(text.slice(start, macroNode.range.end))
		const range = core.Range.create(start, start + (macroName?.[0].length ?? 1))
		return node.macroParameters.map(({ name, documentation }) => {
			const argument = `$(${name})`
			return core.CompletionItem.create(name, range, {
				filterText: argument,
				insertText: core.CompletionItem.escape(argument),
				kind: core.CompletionKind.Variable,
				documentation,
			})
		})
	}
	return []
}
