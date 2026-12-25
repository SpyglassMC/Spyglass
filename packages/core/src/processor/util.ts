import type { CheckerContext, DeepReadonly } from '../index.js'
import { ErrorSeverity, StringBaseNode } from '../index.js'
import { AstNode } from '../node/index.js'

type Callback<R> = (this: void, node: AstNode, parents: AstNode[]) => R

export function traversePreOrder<CN extends AstNode>(
	node: DeepReadonly<AstNode>,
	shouldContinue: Callback<unknown>,
	shouldCallFn: (this: void, node: AstNode, parents: AstNode[]) => node is CN,
	fn: (this: void, node: CN, parents: AstNode[]) => void,
): void
export function traversePreOrder(
	node: DeepReadonly<AstNode>,
	shouldContinue: Callback<unknown>,
	shouldCallFn: Callback<unknown>,
	fn: Callback<void>,
): void
export function traversePreOrder(
	node: DeepReadonly<AstNode>,
	shouldContinue: Callback<unknown>,
	shouldCallFn: Callback<unknown>,
	fn: Callback<void>,
): void {
	traversePreOrderImpl(node as AstNode, shouldContinue, shouldCallFn, fn, [])
}

function traversePreOrderImpl(
	node: AstNode,
	shouldContinue: Callback<unknown>,
	shouldCallFn: Callback<unknown>,
	fn: Callback<unknown>,
	parents: AstNode[],
): void {
	if (shouldCallFn(node, parents)) {
		fn(node, parents)
	}
	if (!node.children || !shouldContinue(node, parents)) {
		return
	}
	for (const child of node.children ?? []) {
		parents.unshift(node)
		traversePreOrderImpl(child, shouldContinue, shouldCallFn, fn, parents)
		parents.shift()
	}
}

export function isValidNode<T>(ctx: CheckerContext, node: T) {
	if (AstNode.is(node) && StringBaseNode.is(node)) {
		const hasOverlappingErr = ctx.err.errors.some(e =>
			node.range.start <= e.range.start
			&& e.range.end <= node.range.end
			&& e.severity === ErrorSeverity.Error
		)
		if (hasOverlappingErr) {
			return false
		}
		if (node.invalid) {
			return false
		}
	}
	return true
}
