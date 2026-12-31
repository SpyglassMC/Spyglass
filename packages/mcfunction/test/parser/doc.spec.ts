import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { entry, initialize } from '../../lib/index.js'

const root = 'file:///pack/data/demo/function/'

describe('function header placement', () => {
	for (
		const [prefix, newline, expected] of [
			[['', ' \t', '\t# license', '# comment containing #>', ''], '\r\n', true],
			[['help', '', '# comment'], '\n', false],
			[['#> function demo:self', '', '# comment'], '\n', false],
		] as const
	) {
		it(`checks the header after ${JSON.stringify(prefix.join(newline))}`, (t: TestContext) => {
			const project = mockProjectData()
			initialize(project)
			const text = [...prefix, '  #> demo:self'].join(newline)
			const doc = TextDocument.create(root + 'self.mcfunction', 'mcfunction', 0, text)
			const parser = entry({
				type: 'root',
				children: { help: { type: 'literal', executable: true } },
			}, () => undefined)
			const file = parser(new core.Source(text), core.ParserContext.create(project, { doc }))
			t.assert.ok(file && file !== core.Failure)
			const block = file.children.at(-1)
			t.assert.ok(block?.type === 'impdoc:doc')
			t.assert.equal(block.isFunctionHeader, expected)
			t.assert.equal(block.isImplicitFunction, expected)
			t.assert.equal(block.valid, expected)
		})
	}
})
