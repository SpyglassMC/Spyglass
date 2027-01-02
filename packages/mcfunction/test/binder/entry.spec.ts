import * as core from '@spyglassmc/core'
import { mockProjectData, mockResourceLocation } from '@spyglassmc/core/test/utils.ts'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { entry, initialize } from '../../lib/index.js'

const root = 'file:///pack/data/demo/function/'

function setup() {
	const project = mockProjectData()
	project.meta.resolveResourceLocation = mockResourceLocation
	initialize(project)
	const raw = () => project.symbolStorage.global.objective!['coins']
	const symbols = new core.SymbolService(project.symbolStorage)
	const view = (uri: string) => symbols.resolve(raw(), uri)
	return { project, view }
}

describe('doc access and command usages', () => {
	it('binds explicit global declarations independently of a same-named local declaration', async t => {
		const env = setup()
		const text = '#> demo:doc\n#> @local objective coins Local\n#> @public objective coins Public'
		const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
		const node = core.file(entry({ type: 'root' }, () => undefined))(
			new core.Source(text),
			core.ParserContext.create(env.project, { doc }),
		)
		const ctx = core.BinderContext.create(env.project, { doc })
		await env.project.meta.getBinder(node.type)(node, ctx)
		t.assert.deepEqual(ctx.err.errors, [])
		t.assert.equal(
			ctx.symbols.resolve(node.locals?.objective?.['coins'], doc.uri)?.desc,
			' Local',
		)
		t.assert.equal(env.view(root)?.desc, ' Public')
	})

	it('parses and binds commands with a following private block directive', async t => {
		const env = setup()
		core.binder.registerBinders(env.project.meta)
		const text = 'scoreboard objectives add coins\n#> objective coins 文档\n# @private'
		const doc = TextDocument.create(root + 'private/main.mcfunction', 'mcfunction', 0, text)
		const parser = entry(
			{
				type: 'root',
				children: {
					scoreboard: {
						type: 'literal',
						children: {
							objectives: {
								type: 'literal',
								children: {
									add: {
										type: 'literal',
										children: {
											name: {
												type: 'argument',
												argument: { type: 'test:objective' },
												executable: true,
											},
										},
									},
								},
							},
						},
					},
				},
			},
			() =>
				core.stopBefore(
					core.symbol({ category: 'objective', usageType: 'implementation' }),
					core.Whitespaces,
				),
		)
		const parserCtx = core.ParserContext.create(env.project, { doc })
		const node = parser(new core.Source(text), parserCtx)
		if (!node || node === core.Failure) {
			throw new Error('Expected parsed mcfunction')
		}
		const ctx = core.BinderContext.create(env.project, { doc })
		await ctx.symbols.contributeAsAsync(
			'binder',
			async () => env.project.meta.getBinder(node.type)(node, ctx),
		)
		t.assert.deepEqual([...parserCtx.err.errors, ...ctx.err.errors], [])
		t.assert.equal(env.view(doc.uri)?.declaration?.length, 1)
		t.assert.equal(env.view(doc.uri)?.implementation?.length, 1)
		t.assert.equal(env.view(root + 'outside.mcfunction'), undefined)
	})
})
