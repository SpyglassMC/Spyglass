import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { type AstNode, CheckerContext, MetaRegistry, Range } from '../../lib/index.js'
import { mockProjectData } from '../utils.ts'

describe('MetaRegistry', () => {
	describe('registerChecker', () => {
		it('Should handle registering multiple checkers', () => {
			const meta = new MetaRegistry()
			let counter = 0
			meta.registerChecker('test', () => {
				counter += 1
			})
			meta.registerChecker('test', () => {
				counter += 2
			})
			const node: AstNode = { type: 'test', range: Range.create(0, 1) }
			const checker = meta.getChecker(node.type)
			const doc = TextDocument.create('', '', 0, 'test')
			const ctx: CheckerContext = CheckerContext.create(mockProjectData({}), { doc })
			checker(node, ctx)
			assert.equal(counter, 3)
		})

		it('Should ignore registering duplicate checkers', () => {
			const meta = new MetaRegistry()
			let counter = 0
			const duplicateChecker = () => {
				counter += 1
			}
			meta.registerChecker('test', duplicateChecker)
			meta.registerChecker('test', duplicateChecker)
			const node: AstNode = { type: 'test', range: Range.create(0, 1) }
			const checker = meta.getChecker(node.type)
			const doc = TextDocument.create('', '', 0, 'test')
			const ctx: CheckerContext = CheckerContext.create(mockProjectData({}), { doc })
			checker(node, ctx)
			assert.equal(counter, 1)
		})
	})
})
