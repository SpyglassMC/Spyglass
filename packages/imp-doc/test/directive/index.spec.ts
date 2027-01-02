import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { localeQuote, localize } from '@spyglassmc/locales'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { bindDoc, doc as parseDoc, initialize, registerDocDirective } from '../../lib/index.js'
import { directive, root } from '../utils.ts'

describe('directive controlled input', () => {
	function parseAndBind(
		text: string,
		configure?: (project: ReturnType<typeof mockProjectData>) => void,
	) {
		const project = mockProjectData()
		initialize(project)
		configure?.(project)
		const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
		const parserCtx = core.ParserContext.create(project, { doc })
		const node = parseDoc(new core.Source(text).skip(text.indexOf('#>')), parserCtx)
		const ctx = core.BinderContext.create(project, { doc })
		const bind = () => ctx.symbols.contributeAs('binder', () => bindDoc(node, ctx))
		bind()
		return { project, node, ctx, bind, errors: [...parserCtx.err.errors, ...ctx.err.errors] }
	}
	for (const newline of ['\n', '\r\n']) {
		it(`reads consecutive indented comments: ${JSON.stringify(newline)}`, t => {
			const env = parseAndBind([
				'say hi',
				'#> function demo:test',
				'# @input score @s foo.bar',
				'#  First line',
				'#    Deeper line',
				'#  ',
				'#\t\tLast line',
				'# Outside',
				'#  Still outside',
			].join(newline))
			t.assert.equal(
				env.node.docDirectives[0].inputComment,
				'First line\nDeeper line\n\nLast line',
			)
			t.assert.equal(
				env.node.description?.endsWith('First line\\\nDeeper line\n\nLast line'),
				true,
			)
			t.assert.equal(env.node.commentDescription?.includes('Outside'), true)
			t.assert.equal(env.node.commentDescription?.includes('Still outside'), true)
		})
	}
	for (
		const input of [
			'input score @s test',
			'reads storage demo:ram',
			'writes score @s test',
			'handles function demo:caller',
			'context player',
		]
	) {
		it('preserves line breaks in the symbol description for @' + input, t => {
			const env = parseAndBind([
				'say hi',
				'#> function demo:test',
				'# @' + input,
				'#  One',
				'#  Two',
				'#  Three',
			].join('\n'))
			t.assert.deepEqual(env.errors, [])
			const symbols = new core.SymbolService(env.project.symbolStorage)
			const view = symbols.query(root, 'function', 'demo:test').symbolView
			t.assert.equal(view?.desc?.endsWith('One\\\nTwo\\\nThree'), true)
		})
	}
	it('keeps explicit Markdown breaks in directive descriptions', t => {
		const { node } = parseAndBind(
			'say hi\n#> function demo:test\n# @input score @s test\n#  One\\\n#  Two  \n#  Three',
		)
		t.assert.equal(node.description?.endsWith('One\\\nTwo  \nThree'), true)
	})
	it('leaves an equally indented comment outside the input', t => {
		const { node } = parseAndBind('#>function demo:self\n#@input score @s counter\n#Description')
		t.assert.equal(node.docDirectives[0].inputComment, undefined)
		t.assert.equal(node.commentDescription, 'Description')
	})
	it('renders the return description and its nested results once', t => {
		const env = parseAndBind([
			'say hi',
			'#> function demo:test Intro',
			'# Continued',
			'# @returns score sometparam',
			'#    @success some   param',
			'#    @result other param',
		].join('\n'))
		t.assert.deepEqual(env.errors, [])
		const expected = ' Intro\\\n Continued\n\n*@returns* — score sometparam\\\n'
			+ '\u00a0\u00a0\u00a0\u00a0**result** — other param\\\n'
			+ '\u00a0\u00a0\u00a0\u00a0**success** — some   param'
		t.assert.equal(env.node.description, expected)
		const raw = env.project.symbolStorage.global.function!['demo:test']
		t.assert.equal(
			new core.SymbolService(env.project.symbolStorage).resolve(raw, root)?.desc,
			expected,
		)
		env.bind()
		t.assert.equal(env.node.description, expected)
	})
	for (
		const [children, expected] of [
			['\n#  @void no value', '*@returns* **void** — no value'],
			[
				'\n#  @result value\n#  @void otherwise',
				'*@returns*\\\n\u00a0\u00a0\u00a0\u00a0**result** — value\\\n'
				+ '\u00a0\u00a0\u00a0\u00a0**void** — otherwise',
			],
		]
	) {
		it('renders returns without losing child information: ' + JSON.stringify(children), t => {
			const env = parseAndBind('say hi\n#> function demo:test\n# @returns' + children)
			t.assert.deepEqual(env.errors, [])
			t.assert.equal(env.node.description, expected)
		})
	}
	it('warns and skips duplicate child execution', t => {
		const env = parseAndBind(
			'say hi\n#> function demo:test\n# @returns\n#    @result first\n#    @result second\n#    @success yes',
		)
		t.assert.equal(env.errors.length, 1)
		t.assert.equal(env.errors[0]?.severity, core.ErrorSeverity.Warning)
		t.assert.equal(env.node.description?.includes('**result** — first'), true)
		t.assert.equal(env.node.description?.includes('second'), false)
	})
	for (const identifier of ['result', 'success']) {
		it('reports a missing returns caller for ' + identifier, t => {
			const env = parseAndBind('say hi\n#> function demo:test\n# @' + identifier + ' some param')
			t.assert.equal(env.errors.length, 1)
			t.assert.equal(
				env.errors[0]?.message,
				localize(
					'mcfunction.doc.directive.diagnostic.wrong_context.reason',
					localeQuote(identifier),
					localeQuote('@returns'),
				),
			)
		})
	}
	it('passes nested arguments to custom directive handlers', (t: TestContext) => {
		const env = parseAndBind(
			'say hi\n#> function demo:test\n# @returns\n#    @success\n#       @more some param',
			project => {
				registerDocDirective(
					project.meta,
					directive('success', {
						parseArguments(_src, _directive, _ctx, input) {
							input.readDirective(id => id === 'more')
						},
						handleDirective(node, _doc, _ctx, input) {
							const child = input.handleDirective(node.docDirectives[0]!)
							return { desc: child?.desc }
						},
					}),
				)
				registerDocDirective(
					project.meta,
					directive('more', {
						parseArguments(src, node) {
							node.arguments.push(src.skipSpace().readLine())
						},
						handleDirective: node => ({ desc: [node.arguments[0]!] }),
					}),
				)
			},
		)
		t.assert.deepEqual(env.errors, [])
		t.assert.ok(env.node.description?.includes('**success** — some param'))
	})
})
