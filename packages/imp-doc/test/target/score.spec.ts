import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { completeDoc, doc as parseDoc, initialize } from '../../lib/index.js'
import { root } from '../utils.ts'

describe('score doc target', () => {
	for (
		const [input, expected] of [
			['$ho|', '$holder'],
			['$holder |', 'coins'],
			['$holder co|ins', 'coins'],
			['$holder coins |description', undefined],
		] as const
	) {
		it(`completes the correct score parameter: ${JSON.stringify(input)}`, t => {
			const project = mockProjectData()
			initialize(project)
			const marked = 'say hi\n#> score ' + input
			const offset = marked.indexOf('|')
			const text = marked.replace('|', '')
			const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
			const node = parseDoc(
				new core.Source(text).skip(text.indexOf('#>')),
				core.ParserContext.create(project, { doc }),
			)
			const ctx = core.CompleterContext.create(project, { doc, offset })
			ctx.symbols.query(doc, 'objective', 'coins').enter({
				contribution: {},
				usage: { type: 'declaration' },
			})
			ctx.symbols.query(doc, 'score_holder', '$holder').enter({
				contribution: {},
				usage: { type: 'declaration' },
			})
			const items = completeDoc(node, ctx)
			t.assert.deepEqual(items.map(item => item.label), expected ? [expected] : [])
		})
	}
	for (const suffix of ['', ' coins']) {
		it(`accepts an optional objective: ${JSON.stringify(suffix)}`, (t: TestContext) => {
			const project = mockProjectData()
			initialize(project)
			const text = 'say hi\n#> score $holder' + suffix + '\n# Description'
			const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
			const ctx = core.ParserContext.create(project, { doc })
			const node = parseDoc(new core.Source(text).skip(text.indexOf('#>')), ctx)
			t.assert.deepEqual(ctx.err.errors, [])
			t.assert.equal(node.valid, true)
			t.assert.deepEqual(
				node.fields.map(field => {
					t.assert.ok(core.SymbolNode.is(field))
					return [field.value, field.options.category]
				}),
				suffix
					? [['$holder', 'score_holder'], ['coins', 'objective']]
					: [['$holder', 'score_holder']],
			)
		})
	}
})
