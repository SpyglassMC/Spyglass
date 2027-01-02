import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import * as mcdoc from '@spyglassmc/mcdoc'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { McdocDirective } from '../../lib/directive/abstract.js'
import { doc as parseDoc, initialize, registerDocDirective } from '../../lib/index.js'
import { root } from '../utils.ts'

function parse(text: string) {
	const project = mockProjectData()
	mcdoc.initialize(project)
	initialize(project)
	const doc = TextDocument.create(
		'file:///pack/data/demo/function/self.mcfunction',
		'mcfunction',
		0,
		text,
	)
	const ctx = core.ParserContext.create(project, { doc })
	const node = parseDoc(new core.Source(text), ctx)
	core.AstNode.setParents(node)
	return { project, doc, ctx, node }
}

describe('@type', () => {
	for (
		const [newline, value] of [
			['\n', 'int\n @ 19..'],
			['\r\n', 'struct {\n     number: int\n  }'],
		]
	) {
		it(
			'parses the longest type and leaves prose outside: ' + JSON.stringify([newline, value]),
			t => {
				const text = [
					'#>function demo:self',
					...('@type ' + value).split('\n').map(line => '# ' + line),
					'# This is not part of the mcdoc',
					'# @returns',
				].join(newline)
				const { node, ctx, doc } = parse(text)
				t.assert.deepEqual(ctx.err.errors, [])
				t.assert.deepEqual(node.docDirectives.map(d => d.identifier), ['type', 'returns'])
				const directive = node.docDirectives[0]
				t.assert.equal(
					directive.argumentNode?.type,
					value.startsWith('struct') ? 'mcdoc:struct' : 'mcdoc:type/numeric_type',
				)
				t.assert.equal(directive.arguments[0].includes('This is not part'), false)
				t.assert.equal(
					node.commentDescription?.includes('This is not part of the mcdoc'),
					true,
				)
				t.assert.equal(
					doc.getText().slice(directive.range.end).startsWith(newline + '# This is not'),
					true,
				)
			},
		)
	}
	it('reports malformed mcdoc at original comment positions', t => {
		const { node, ctx, doc } = parse('#>function demo:self\n# @type struct {\n# number int\n# }')
		t.assert.equal(ctx.err.errors.length > 0, true)
		t.assert.equal(
			ctx.err.errors.some(error => error.range.start === doc.getText().indexOf('int')),
			true,
		)
		t.assert.equal(node.docDirectives[0].argumentNode?.type, 'mcdoc:struct')
	})
	it('falls back to a complete type before an invalid continuation', t => {
		const { node, ctx } = parse('#>function demo:self\n# @type int\n# <\n# Explanation')
		t.assert.deepEqual(ctx.err.errors, [])
		t.assert.equal(node.docDirectives[0].arguments[0], 'int')
		t.assert.equal(node.commentDescription, ' <\n Explanation')
	})
	it('diagnoses trailing input on the directive line', t => {
		const { ctx, doc } = parse('#>function demo:self\n# @type int invalid')
		t.assert.equal(ctx.err.errors.length, 1)
		t.assert.equal(ctx.err.errors[0].range.start, doc.getText().indexOf('invalid'))
	})
	it('colors nested types at original comment positions', t => {
		const { node, project, doc } = parse(
			'#>function demo:self\n# @type struct {\n# number: int\n# }',
		)
		const tokens = core.colorizer.fallback(
			node,
			core.ColorizerContext.create(project, { doc, range: node.range }),
		)
		const start = doc.getText().indexOf('int')
		t.assert.equal(
			tokens.some(token =>
				token.range.start === start && token.range.end === start + 3 && token.type === 'type'
			),
			true,
		)
	})
})

describe('@macro', () => {
	for (const newline of ['\n', '\r\n']) {
		it(
			'parses an implicit struct at its original comment positions ' + JSON.stringify(newline),
			t => {
				const text = [
					'#>function demo:self',
					'#@macro {',
					'#    value: int',
					'#}',
					'# Description',
					'#@returns',
				].join(newline)
				const { node, ctx, project, doc } = parse(text)
				t.assert.deepEqual(ctx.err.errors, [])
				t.assert.deepEqual(node.docDirectives.map(d => d.identifier), ['macro', 'returns'])
				const argument = node.docDirectives[0].argumentNode
				t.assert.equal(argument?.type, 'mcdoc:struct')
				t.assert.deepEqual(
					argument?.range,
					core.Range.create(text.indexOf('{'), text.indexOf('}') + 1),
				)
				t.assert.equal(node.commentDescription, ' Description')
				const start = text.indexOf('int')
				const tokens = core.colorizer.fallback(
					node,
					core.ColorizerContext.create(project, { doc, range: node.range }),
				)
				t.assert.equal(
					tokens.some(token =>
						token.type === 'type' && token.range.start === start
						&& token.range.end === start + 3
					),
					true,
				)
			},
		)
	}
	it('accepts an explicit struct and nested mcdoc types', t => {
		const { ctx } = parse(
			'#>function demo:self\n#@macro struct { nested: struct { list: [int] } }',
		)
		t.assert.deepEqual(ctx.err.errors, [])
	})
	for (const path of ['::java::world::item::ItemStack', 'LocalType']) {
		it('accepts the mcdoc path ' + path, t => {
			const { node, ctx } = parse('#>function demo:self\n#@macro ' + path)
			t.assert.deepEqual(ctx.err.errors, [])
			t.assert.equal(node.docDirectives[0].argumentNode?.type, 'mcdoc:type/reference')
		})
	}
	for (const value of ['int', '[int]', '{}[key]']) {
		it('rejects a non-struct root ' + value, t => {
			const { ctx } = parse('#>function demo:self\n#@macro ' + value)
			t.assert.equal(ctx.err.errors.length > 0, true)
		})
	}
})

describe('multiline mcdoc recovery', () => {
	class CountingTypeDirective extends McdocDirective {
		override readonly identifier = 'type'
		attempts = 0
		protected override parseType(input: core.Source, ctx: core.ParserContext) {
			this.attempts++
			return super.parseType(input, ctx)
		}
	}

	function parse(lines: string[]) {
		const project = mockProjectData()
		initialize(project)
		const type = new CountingTypeDirective()
		registerDocDirective(project.meta, type)
		const text = ['#> demo:doc', ...lines.map(line => '# ' + line)].join('\r\n')
		const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
		const ctx = core.ParserContext.create(project, { doc })
		const node = core.concatOnTrailingBackslash(parseDoc)(new core.Source(text), ctx)
		return { node, text, errors: ctx.err.errors, attempts: type.attempts }
	}

	for (
		const [kind, start, field] of [
			['struct', 'struct {', 'x: int,'],
			['enum', 'enum (int) {', 'x = 1,'],
			['list', '[struct {', 'x: int,'],
			['tuple', '[int,', 'string,'],
			['union', '(int', '| string'],
		]
	) {
		it('avoids retrying every line of an incomplete ' + kind, t => {
			const { attempts, errors, text, node } = parse([
				'@type ' + start,
				...Array.from({ length: 32 }, () => field),
			])
			t.assert.equal(attempts, 1)
			t.assert.equal(errors[0]?.range.start, text.length)
			t.assert.equal(node.docDirectives[0].range.end, text.length)
		})
	}

	it('keeps the longest complete prefix before a broken generic suffix', (t: TestContext) => {
		const { node, text, errors, attempts } = parse([
			'@type Foo',
			'<',
			'int',
			'>',
			'<',
			'struct {',
			'x: int,',
			'@returns',
		])
		t.assert.deepEqual(errors, [])
		t.assert.ok(attempts <= 2)
		t.assert.equal(node.docDirectives[0].range.end, text.indexOf('# >') + 3)
		t.assert.equal(node.commentDescription, ' <\n struct {\n x: int,')
		t.assert.equal(node.docDirectives[1].identifier, 'returns')
	})

	it('can drop a suffix after a complete multiline union', t => {
		const { node, errors } = parse(['@type (int', '| string)', '<', 'Explanation'])
		t.assert.deepEqual(errors, [])
		t.assert.equal(node.docDirectives[0].argumentNode?.type, 'mcdoc:type/union')
		t.assert.equal(node.commentDescription, ' <\n Explanation')
	})

	it('preserves macro ranges and prose after a line continuation', t => {
		const { node, text, errors } = parse([
			'@macro \\\r\n  {',
			'x: int',
			'Description',
			'@returns',
		])
		const end = text.indexOf('int') + 3
		t.assert.equal(errors[0]?.range.start, end)
		t.assert.equal(node.docDirectives[0].range.end, end)
		t.assert.equal(node.commentDescription, ' Description')
	})
})
