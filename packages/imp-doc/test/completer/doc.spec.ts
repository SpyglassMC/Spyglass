import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { localize } from '@spyglassmc/locales'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { completeDoc, doc as parseDoc, initialize, registerDocDirective } from '../../lib/index.js'
import { directive, root, setup } from '../utils.ts'

describe('symbol visibility in completions', () => {
	it('suggests a private declaration only inside its folder', t => {
		const env = setup()
		env.declaration(root + 'private/doc.mcfunction')
		const complete = (uri: string) => {
			const doc = TextDocument.create(uri, 'mcfunction', 0, '')
			return core.completer.symbol(
				core.SymbolNode.mock(0, { category: 'objective' }),
				core.CompleterContext.create(env.project, { doc, offset: 0 }),
			)
		}
		t.assert.equal(
			complete(root + 'private/sub/use.mcfunction').some(item => item.label === 'coins'),
			true,
		)
		t.assert.equal(
			complete(root + 'outside.mcfunction').some(item => item.label === 'coins'),
			false,
		)
	})
})

describe('function header completion', () => {
	function complete(marked: string) {
		const project = mockProjectData()
		const uri = root + 'folder/self.mcfunction'
		initialize(project)
		const offset = marked.indexOf('|')
		const text = marked.replace('|', '')
		const doc = TextDocument.create(uri, 'mcfunction', 0, text)
		const node = parseDoc(new core.Source(text), core.ParserContext.create(project, { doc }))
		return completeDoc(node, core.CompleterContext.create(project, { doc, offset }))
	}
	for (const marked of ['#>|', '#>@private |']) {
		it('puts THIS and function before usable inline directives: ' + marked, t => {
			const items = complete(marked)
			t.assert.deepEqual(items.slice(0, 2).map(item => item.label), ['THIS', 'function'])
			t.assert.equal(items[0].insertText, 'demo:folder/self')
			t.assert.equal(items.some(item => item.label === '@override'), true)
			t.assert.equal(items.some(item => item.label === '@private'), true)
			t.assert.equal(
				items.some(item => item.label === '@chatonly'),
				false,
			)
			t.assert.equal(items.some(item => item.label === '@result'), false)
		})
	}
	for (
		const marked of ['#>function |', '#>demo:|']
	) {
		it('only suggests the current function in header arguments: ' + marked, t => {
			const items = complete(marked)
			t.assert.deepEqual(items.map(item => item.label), ['THIS'])
			t.assert.equal(items[0].insertText, 'demo:folder/self')
		})
	}
	for (const marked of ['#>@pr|ivate', '#>@private @|']) {
		it('fills the implicit function header: ' + marked, t => {
			const item = complete(marked).find(item => item.label === '@protected')!
			const text = marked.replace('|', '')
			t.assert.equal(
				text.slice(0, item.range.start) + item.insertText + text.slice(item.range.end),
				(marked.includes('@private @') ? '#>@private ' : '#>')
					+ '@protected demo:folder/self',
			)
		})
	}
	for (
		const marked of [
			'#>@pr|ivate function demo:folder/self',
			'#>@pr|ivate @public',
		]
	) {
		it('preserves existing header content: ' + marked, t => {
			const item = complete(marked).find(item => item.label === '@protected')!
			t.assert.equal(item.insertText ?? item.label, '@protected')
		})
	}
})

describe('doc directive descriptions', () => {
	function setupDescriptions(t: { after: (fn: () => Promise<unknown>) => void }, text: string) {
		const project = mockProjectData({ logger: core.Logger.noop() })
		const service = new core.Service({
			logger: project.logger,
			project: { cacheRoot: project.cacheRoot, externals: project.externals, projectRoots: [] },
		})
		t.after(() => service.project.close())
		initialize(service.project)
		const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
		const parse = () => {
			const ctx = core.ParserContext.create(service.project, { doc })
			const node = parseDoc(new core.Source(text).skip(text.indexOf('#>')), ctx)
			const file: core.FileNode<core.AstNode> = {
				type: 'file',
				range: core.Range.create(0, text.length),
				children: [node],
				locals: core.LocalSymbol.createTable(),
				parserErrors: ctx.err.errors,
			}
			core.AstNode.setParents(file)
			return { node, file }
		}
		const complete = (node: core.DeepReadonly<core.AstNode>, offset: number) =>
			service.project.meta.getCompleter('impdoc:doc')(
				node,
				core.CompleterContext.create(service.project, { doc, offset }),
			)
		return { service, doc, parse, complete }
	}

	for (const inline of [true, false]) {
		const text = inline
			? 'say hi\n#> @private objective coins'
			: 'say hi\n#> objective coins\n# @private'
		it(`shows the actual built-in directive description in completion and hover (inline: ${inline})`, t => {
			const env = setupDescriptions(t, text)
			const { node, file } = env.parse()
			t.assert.deepEqual(file.parserErrors, [])
			const offset = text.indexOf('@private') + 2
			const expected = localize('mcfunction.doc.directive.desc.private')
			t.assert.notEqual(expected, 'mcfunction.doc.directive.desc.private')
			t.assert.equal(
				env.complete(node, offset).find(item => item.label === '@private')?.documentation,
				expected,
			)
			t.assert.equal(env.service.getHover(file, env.doc, offset)?.markdown, expected)
		})
	}
})

describe('inline doc completions', () => {
	for (
		const text of [
			'say hi\n#> @private ',
			'say hi\n#> @private @ch function demo:test',
		]
	) {
		it('completes targets and non-access directives after earlier directives: ' + text, t => {
			const env = setup()
			const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
			const node = parseDoc(
				new core.Source(text).skip(text.indexOf('#>')),
				core.ParserContext.create(env.project, { doc }),
			)
			const offset = text.includes('@ch') ? text.indexOf('@ch') + 3 : text.length
			const items = completeDoc(node, core.CompleterContext.create(env.project, { doc, offset }))
			t.assert.equal(items.some(item => item.label === '@chatonly'), false)
			t.assert.equal(items.some(item => item.label === '@override'), true)
			if (!text.includes('@ch')) {
				t.assert.equal(items.some(item => item.label === 'function'), true)
			}
		})
	}
})

describe('doc directive completion duplicates', () => {
	const cases: [string, string, boolean][] = [
		['new inline directive', 'say hi\n#> @internal @|', false],
		['inline to block', 'say hi\n#> @internal function demo:test\n# @|', false],
		['block to block', 'say hi\n#> function demo:test\n# @internal\n# @|', false],
		['editing inline occurrence', 'say hi\n#> @in|ternal function demo:test', true],
		['editing duplicate occurrence', 'say hi\n#> @internal @in|ternal function demo:test', false],
	]
	for (const [name, markedText, expected] of cases) {
		it(name, t => {
			const env = setup()
			registerDocDirective(env.project.meta, directive('repeatable', { allowDuplicates: true }))
			const offset = markedText.indexOf('|')
			const text = markedText.replace('|', '') + '\n# @repeatable'
			const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
			const node = parseDoc(
				new core.Source(text).skip(text.indexOf('#>')),
				core.ParserContext.create(env.project, { doc }),
			)
			const items = completeDoc(node, core.CompleterContext.create(env.project, { doc, offset }))
			t.assert.equal(items.some(item => item.label === '@internal'), expected)
			t.assert.equal(items.some(item => item.label === '@repeatable'), true)
			t.assert.equal(items.some(item => item.label === '@public'), true)
		})
	}
})

describe('directive suggestion policy', () => {
	it('dispatches argument completion to the directive instance', t => {
		const { labels } = complete('say hi\n#> function demo:test\n#@custom |', project => {
			registerDocDirective(
				project.meta,
				directive('custom', {
					completer: (
						_node,
						ctx,
					) => [core.CompletionItem.create('custom-argument', ctx.offset)],
				}),
			)
		})
		t.assert.deepEqual(labels, ['custom-argument'])
	})
	function complete(
		marked: string,
		configure?: (project: ReturnType<typeof mockProjectData>) => void,
	) {
		const project = mockProjectData()
		initialize(project)
		configure?.(project)
		const offset = marked.indexOf('|')
		const text = marked.replace('|', '')
		const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
		const node = parseDoc(
			new core.Source(text).skip(text.indexOf('#>')),
			core.ParserContext.create(project, { doc }),
		)
		return {
			node,
			labels: completeDoc(node, core.CompleterContext.create(project, { doc, offset })).map(
				item => item.label,
			),
		}
	}
	it('validates and suggests directives using their declared targets', t => {
		const configure = (project: ReturnType<typeof mockProjectData>) =>
			registerDocDirective(
				project.meta,
				directive('custom', {
					allowedTargets: ['function', 'objective'],
				}),
			)
		for (
			const [target, allowed] of [
				['function demo:test', true],
				['objective coins', true],
				['team red', false],
			] as const
		) {
			const { node, labels } = complete(`say hi\n#> ${target}\n# @custom|`, configure)
			t.assert.equal(node.docDirectives[0]?.valid, allowed, target)
			t.assert.equal(labels.includes('@custom'), allowed, target)
			const inline = complete(`say hi\n#> @custom| ${target}`, configure)
			t.assert.equal(inline.node.docDirectives[0]?.valid, allowed, target)
		}
	})
	it('restricts nested suggestions to unused children of @returns', (t: TestContext) => {
		const text = 'say hi\n#> function demo:test\n#@returns\n#  @result value\n#  @success true\n'
		t.assert.deepEqual(complete(text + '#  @|').labels, ['@void'])
		const { labels } = complete(text + '#@|')
		t.assert.ok(labels.includes('@chatonly'))
		t.assert.ok(!labels.some(label => ['@void', '@result', '@success'].includes(label)))
	})
	it('uses the same nested suggestions and duplicate rules for aliases', t => {
		const text = 'say hi\n#> @api function demo:test\n# @return\n#  @result value\n'
		t.assert.deepEqual(complete(text + '#  @|').labels, ['@success', '@void'])
		const { labels } = complete(text + '# @|')
		t.assert.equal(labels.includes('@reads'), true)
		for (const label of ['@returns', '@public', '@return', '@api']) {
			t.assert.equal(labels.includes(label), false, label)
		}
	})
	it('retains the child being edited and filters its used siblings', t => {
		const { labels } = complete(
			'say hi\n#> function demo:test\n# @returns\n#  @res|ult hello\n#  @success yes',
		)
		t.assert.deepEqual(labels, ['@result', '@void'])
	})
	it('suggests all returns argument directives in an empty parameter position', t => {
		t.assert.deepEqual(complete('say hi\n#> function demo:test\n#@returns\n#  @|').labels, [
			'@result',
			'@success',
			'@void',
		])
	})
	it('does not infer parameter ownership from indentation alone', t => {
		const { labels } = complete('say hi\n#> function demo:test\n#@chatonly\n#  @|')
		t.assert.equal(labels.includes('@void'), false)
		t.assert.equal(labels.includes('@public'), true)
	})
	it('does not alter validity for a directive hidden from suggestions', t => {
		const { node, labels } = complete('say hi\n#> @hidden function demo:test\n#@|', project => {
			registerDocDirective(
				project.meta,
				directive('hidden', {
					includeInSuggestion: () => false,
				}),
			)
		})
		t.assert.equal(node.docDirectives[0]?.valid, true)
		t.assert.equal(labels.includes('@hidden'), false)
	})
})
