import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import * as je from '@spyglassmc/java-edition'
import * as mcdoc from '@spyglassmc/mcdoc'
import * as nbt from '@spyglassmc/nbt'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'

function setup() {
	const root = 'file:///pack/'
	const project = mockProjectData({
		roots: [root],
		ctx: { loadedVersion: '1.21.5' },
		ensureBindingStarted: async () => {},
	})
	mcdoc.initialize(project)
	nbt.initialize(project)
	project.meta.registerUriBinder(je.binder.uriBinder)
	je.mcf.initialize(project, {
		type: 'root',
		children: {
			function: {
				type: 'literal',
				children: {
					name: {
						type: 'argument',
						argument: { type: 'minecraft:function' },
						executable: true,
						children: {
							arguments: {
								type: 'argument',
								argument: { type: 'minecraft:nbt_compound_tag' },
								executable: true,
							},
						},
					},
				},
			},
		},
	}, '1.21.5')
	const { meta } = project
	async function bind(name: string, text: string) {
		const schema = name.endsWith('.mcdoc')
		const uri = root + (schema ? 'mcdoc/' + name : 'data/demo/function/' + name + '.mcfunction')
		const doc = TextDocument.create(uri, schema ? 'mcdoc' : 'mcfunction', 0, text)
		const ctx = core.BinderContext.create(project, { doc })
		ctx.symbols.contributeAs('uri_binder', () => {
			for (const binder of meta.uriBinders) {
				binder([uri], core.UriBinderContext.create(project, ctx.symbols))
			}
		})
		const parser = core.ParserContext.create(project, { doc })
		const node = core.file(meta.getParserForLanguageId(doc.languageId)!)(
			new core.Source(text),
			parser,
		)
		await ctx.symbols.contributeAsAsync('binder', async () => {
			await meta.getBinder(node.type)(core.StateProxy.create(node), ctx)
		})
		return { node, doc, errors: [...parser.err.dump(), ...ctx.err.dump()] }
	}
	async function check({ node, doc }: Awaited<ReturnType<typeof bind>>) {
		const ctx = core.CheckerContext.create(project, { doc })
		await meta.getChecker(node.type)(core.StateProxy.create(node), ctx)
		return ctx.err.dump().map(error => [doc.positionAt(error.range.start).line, error.message])
	}
	return { project, bind, check }
}

async function checkCalls(body: string, calls: string[]) {
	const { bind, check } = setup()
	await bind('target', body)
	return check(await bind('caller', calls.join('\n')))
}

describe('macro function calls', () => {
	it('infers required keys with unrestricted values without @macro', async t => {
		const errors = await checkCalls('$say $(x) $(x) $(y)', [
			'function demo:target {x:1,y:"ok"}',
			'function demo:target {x:1}',
			'function demo:target',
			'function #demo:target',
		])
		t.assert.deepEqual(errors, [
			[1, 'Missing key “y”'],
			[2, 'Function demo:target requires macro arguments'],
		])
	})
	it('uses only the @macro declaration when the body uses other keys', async t => {
		const errors = await checkCalls('#>function demo:target\n# @macro { x: int }\n$say $(y)', [
			'function demo:target {x:1}',
			'function demo:target {x:"wrong"}',
			'function demo:target {x:1,y:1}',
		])
		t.assert.deepEqual(errors, [
			[1, 'Expected an int'],
			[2, 'Unknown key “y”'],
		])
	})
	it('does not infer keys for an explicit empty @macro', async t => {
		const errors = await checkCalls('#>function demo:target\n# @macro {}\n$say $(y)', [
			'function demo:target',
			'function demo:target {}',
		])
		t.assert.deepEqual(errors, [])
	})
})

describe('minecraft:function_parameters', () => {
	const dispatch = 'dispatch minecraft:function_parameters[demo:target] to struct { x: int }'
	const call = 'function demo:target {x:"wrong"}'

	it('uses external dispatches for macro completion, diagnostics and calls', async t => {
		const { project, bind, check } = setup()
		const target = await bind('target', '$say $(y)')
		t.assert.deepEqual((await bind('mod.mcdoc', dispatch)).errors, [])
		t.assert.deepEqual(await check(target), [[0, 'Undeclared macro argument “y”']])
		const items = core.completer.file(
			target.node,
			core.CompleterContext.create(project, {
				doc: target.doc,
				offset: '$say $('.length,
			}),
		)
		t.assert.deepEqual(items.map(item => item.label), ['x'])
		t.assert.deepEqual(await check(await bind('caller', call + '\nfunction demo:target')), [
			[0, 'Expected an int'],
			[1, 'Function demo:target requires macro arguments'],
		])
	})
})
