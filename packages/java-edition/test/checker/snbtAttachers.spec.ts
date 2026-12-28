import * as core from '@spyglassmc/core'
import { CheckerContext, ParserContext, Source } from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { register } from '@spyglassmc/java-edition/lib/checker/index.js'
import * as mcdoc from '@spyglassmc/mcdoc'
import * as nbt from '@spyglassmc/nbt'
import * as assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'

const AttributeName = 'test'

interface AttacherRun {
	/** Whether the attribute's string parser was run. */
	parserRan: boolean
	/** The children of the string node after the attachers ran. */
	children: readonly core.AstNode[]
	/** The children of the string node before the attachers ran. */
	originalChildren: readonly core.AstNode[]
}

/**
 * Parses `content` as an SNBT string, runs the mcdoc runtime checker over it
 * with a `#[test] string` type through the NBT checker (which supplies
 * `isValidNode`), and reports whether the attribute's string parser ran.
 */
function runAttachers(
	content: string,
	opts: { errorInside?: boolean } = {},
): AttacherRun {
	const project = mockProjectData({ ctx: { loadedVersion: '26.4' } })
	register(project.meta)
	let parserRan = false
	mcdoc.runtime.registerAttribute(project.meta, AttributeName, () => true, {
		stringParser: () => (src) => {
			parserRan = true
			return core.LiteralNode.mock(core.Range.create(src.cursor, src.cursor), {
				pool: [],
			})
		},
	})

	const doc = TextDocument.create('test.snbt', 'snbt', 0, content)
	const parserCtx = ParserContext.create(project, { doc })
	const node = nbt.parser.string(new Source(content), parserCtx)
	const originalChildren = node.children ?? []
	const checkerCtx = CheckerContext.create(project, { doc })
	if (opts.errorInside) {
		checkerCtx.err.report('boom', core.Range.create(2, 4), core.ErrorSeverity.Error)
	}
	nbt.checker.typeDefinition({
		kind: 'string',
		attributes: [{ name: AttributeName }],
	})(node, checkerCtx)
	return { parserRan, children: node.children ?? [], originalChildren }
}

describe('SNBT mcdoc runtime attachers', () => {
	it("runs the attribute's string parser", () => {
		const run = runAttachers('"hello"')
		assert.equal(run.parserRan, true)
		assert.equal(run.children.length, 1)
	})

	describe('the guard', () => {
		it('does not run the parser when the string has an error inside it', () => {
			const run = runAttachers('"hello"', { errorInside: true })
			assert.equal(run.parserRan, false)
			assert.deepEqual(run.children, [])
		})

		it('does not run the parser when the string has an unresolved escape', () => {
			const run = runAttachers(String.raw`"\N{Not A Real Name}"`)
			assert.equal(run.parserRan, false)
			// The escape child is left alone; nothing was attached to it.
			assert.deepEqual(run.children, run.originalChildren)
		})

		it('runs the parser when the escape is resolved', () => {
			const run = runAttachers(String.raw`"\n"`)
			assert.equal(run.parserRan, true)
		})
	})

	describe('the escape children', () => {
		it('are kept when the attribute attaches a node', () => {
			const run = runAttachers(String.raw`"\n"`)
			assert.equal(run.children.length, 2)
			// The attached node comes first, the escape children are retained
			// after it.
			assert.equal(run.children[0]!.type, 'literal')
			assert.equal(run.children[1], run.originalChildren[0])
		})

		it('keep their hover', () => {
			const run = runAttachers(String.raw`"\u0041"`)
			const retained = run.children.find(core.UnicodeEscapeNode.is)
			assert.ok(retained)
			assert.match(retained.hover ?? '', /U\+0041/)
		})
	})
})
