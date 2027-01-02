import * as core from '@spyglassmc/core'
import { mockProjectData, SimpleProject } from '@spyglassmc/core/test/utils.ts'
import { bindDoc, completeDoc, doc as parseDoc, type DocNode } from '@spyglassmc/imp-doc'
import * as je from '@spyglassmc/java-edition'
import * as mcdoc from '@spyglassmc/mcdoc'
import * as nbt from '@spyglassmc/nbt'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'

function parse(marked: string, project = mockProjectData()) {
	nbt.initialize(project)
	je.mcf.initialize(project, { type: 'root', children: {} }, '1.21.5')
	const offset = marked.indexOf('|')
	const text = marked.replace('|', '')
	const doc = TextDocument.create(
		'file:///pack/data/demo/function/self.mcfunction',
		'mcfunction',
		0,
		text,
	)
	const ctx = core.ParserContext.create(project, { doc })
	const node = parseDoc(new core.Source(text), ctx)
	core.AstNode.setParents(node)
	return { project, doc, ctx, node, offset }
}

describe('@writes', () => {
	for (
		const [args, expected] of [
			['score @s counter', '*@writes* *score* `@s counter` — Explanation'],
			['storage demo:ram foo', '*@writes* *storage* `demo:ram foo` — Explanation'],
			['block ~ ~ ~ foo', '*@writes* *block* `~ ~ ~ foo` — Explanation'],
			['entity @e[limit=1] foo', '*@writes* *entity* `@e[limit=1] foo` — Explanation'],
		]
	) {
		it('renders @writes documentation for ' + args, t => {
			const { node, ctx, project, doc } = parse(
				'#>function demo:self\n# @writes ' + args + '\n#  Explanation',
			)
			t.assert.equal(ctx.err.errors.length, 0)
			const binder = core.BinderContext.create(project, { doc })
			binder.symbols.contributeAs('binder', () => bindDoc(node, binder))
			t.assert.equal(node.description, expected)
		})
	}
})

describe('@input', () => {
	it('keeps selector parameters out of directive declaration highlighting', t => {
		const { node, project, doc } = parse('#>@public demo:self\n# @input score @s counter')
		const tokens = core.colorizer.fallback(
			node,
			core.ColorizerContext.create(project, { doc, range: node.range }),
		)
		const start = doc.getText().indexOf('@s ')
		const selector = tokens.find(token => token.range.start === start)
		t.assert.equal(selector?.range.end, start + 2)
		t.assert.equal(selector?.type, 'literal')
		t.assert.equal(selector?.modifiers?.includes('declaration'), false)
	})
	for (
		const [args, expected] of [
			['score @s counter', ' Other\n\n*@input* *score* `@s counter` — Description'],
			[
				'storage demo:ram foo.bar[0]',
				' Other\n\n*@input* *storage* `demo:ram foo.bar[0]` — Description',
			],
		]
	) {
		it('documents arguments and one indented comment: ' + args, t => {
			const { project, doc, node, ctx } = parse(
				'#>function demo:self\n# @input ' + args + '\n#  Description\n# Other',
			)
			const binder = core.BinderContext.create(project, { doc })
			binder.symbols.contributeAs('binder', () => bindDoc(node, binder))
			t.assert.equal(ctx.err.errors.length, 0)
			t.assert.equal(node.description, expected)
		})
	}
	it('completes the argument kinds', t => {
		const { node, project, doc, offset } = parse('#>function demo:self\n#@input |')
		const items = completeDoc(node, core.CompleterContext.create(project, { doc, offset }))
		t.assert.deepEqual(items.map(item => item.label), ['score', 'storage'])
	})
	for (
		const [args, category, identifier] of [
			['score @s ', 'objective', 'counter'],
			['storage ', 'storage', 'demo:ram'],
		]
	) {
		it('reuses symbol completion for ' + category, t => {
			const { node, project, doc, offset } = parse('#>function demo:self\n#@input ' + args + '|')
			new core.SymbolService(project.symbolStorage).query(doc.uri, category, identifier)
				.enter({
					contribution: {},
					usage: { type: 'definition' },
				})
			const items = completeDoc(node, core.CompleterContext.create(project, { doc, offset }))
			t.assert.deepEqual(
				items.map(item => item.label),
				category === 'storage' ? [identifier, 'THIS'] : [identifier],
			)
		})
	}
	for (const args of ['score @s', 'other foo bar', 'score @s counter extra']) {
		it('uses command argument diagnostics: ' + args, t => {
			const { ctx } = parse('#>function demo:self\n#@input ' + args)
			t.assert.equal(ctx.err.errors.length > 0, true)
		})
	}
})

describe('storage path completion', () => {
	for (const [directive, prefix] of [['input', ''], ['writes', 'f']]) {
		it(
			'completes storage paths from the mcdoc schema for @' + directive,
			async t => {
				const meta = new core.MetaRegistry()
				mcdoc.initialize({ meta })
				nbt.initialize(mockProjectData({ meta }))
				const schema = new SimpleProject(meta, [{
					uri: 'file:///schema.mcdoc',
					content: 'dispatch minecraft:storage[demo:ram] to struct { foo: int, bar: string }',
				}])
				schema.parse()
				await schema.bind()
				const { project, doc, offset } = parse(
					'#>function demo:self\n#@' + directive + ' storage demo:ram ' + prefix + '|',
					schema.projectData,
				)
				const ctx = core.CheckerContext.create(project, { doc })
				// Use the production file/entry checker path rather than checking the directive directly.
				const file = core.file(project.meta.getParserForLanguageId('mcfunction')!)(
					new core.Source(doc.getText()),
					core.ParserContext.create(project, { doc }),
				)
				await project.meta.getChecker(file.type)(file, ctx)
				const docNode = file.children[0].children![0] as DocNode
				const items = completeDoc(
					docNode,
					core.CompleterContext.create(project, { doc, offset }),
				)
				t.assert.deepEqual(items.map(item => item.label), ['foo', 'bar'])
			},
		)
	}
})
