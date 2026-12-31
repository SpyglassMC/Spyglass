import * as core from '@spyglassmc/core'
import { mockProjectData, mockResourceLocation } from '@spyglassmc/core/test/utils.ts'
import { describe, it, type TestContext } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { colorizer, completeDoc, doc as parseDoc, initialize } from '../../lib/index.js'
import { root, setup } from '../utils.ts'

describe('within visibility parameters', () => {
	it('resolves repeated %parent segments up to the namespace root', (t: TestContext) => {
		const env = setup()
		env.project.meta.resolveResourceLocation = uri => {
			const match = /\/data\/([^/]+)\/[^/]+\/(.+)\.[^.]+$/.exec(uri)
			return match
				? { isTag: false, namespace: match[1], path: match[2].split('/') }
				: undefined
		}
		const { errors } = env.declaration(
			root + 'folder/self.mcfunction',
			'',
			'say hi\n#> objective coins\n#@private within %parent/%parent',
		)
		t.assert.deepEqual(errors, [])
		t.assert.ok(env.view('file:///other-pack/data/demo/predicate/nested/test.json'))
		t.assert.equal(env.view('file:///pack/data/other/function/test.mcfunction'), undefined)
	})
	for (const modifier of ['private', 'protected']) {
		for (
			const [scope, allowed, denied] of [
				[
					'other',
					'file:///pack/data/other/function/any.mcfunction',
					root + 'outside.mcfunction',
				],
				['demo:bar', root + 'bar.mcfunction', root + 'barley.mcfunction'],
				['"**/allowed/**"', root + 'allowed/child.mcfunction', root + 'outside.mcfunction'],
				[
					'%parent/sub',
					root + 'folder/sub/child.mcfunction',
					root + 'folder/submarine.mcfunction',
				],
			]
		) {
			it(`${modifier} within ${scope} replaces the default scope and retains self`, (t: TestContext) => {
				const env = setup()
				env.project.meta.resolveResourceLocation = uri =>
					mockResourceLocation(uri.replace(/\.mcfunction$/, ''))
				const self = root + 'folder/self.mcfunction'
				const { errors } = env.declaration(
					self,
					'',
					`say hi\n#> objective coins\n#@${modifier} within ${scope}`,
				)
				t.assert.deepEqual(errors, [])
				t.assert.ok(env.view(self))
				t.assert.ok(env.view(allowed))
				t.assert.equal(env.view(denied), undefined)
			})
		}
		for (
			const scope of [
				'foo:bar/%parent',
				'"unterminated',
				'',
			]
		) {
			it(`${modifier} rejects ${JSON.stringify(scope)}`, (t: TestContext) => {
				const env = setup()
				const self = root + 'folder/self.mcfunction'
				const { errors } = env.declaration(
					self,
					'',
					`say hi\n#> objective coins\n#@${modifier} within ${scope}`,
				)
				t.assert.ok(errors.length)
				t.assert.ok(env.view(self))
				t.assert.equal(env.view(root + 'folder/other.mcfunction'), undefined)
			})
		}
		it(`${modifier} completes and colors scopes`, (t: TestContext) => {
			const project = mockProjectData()
			initialize(project)
			project.meta.resolveResourceLocation = mockResourceLocation
			const inspect = (argument: string) => {
				const text = `#>function demo:folder/self\n#@${modifier} ${argument}`
				const doc = TextDocument.create(
					root + 'folder/self.mcfunction',
					'mcfunction',
					0,
					text,
				)
				const node = parseDoc(
					new core.Source(text),
					core.ParserContext.create(project, { doc }),
				)
				return {
					items: completeDoc(
						node,
						core.CompleterContext.create(project, { doc, offset: text.length }),
					),
					tokens: colorizer.docDirective(
						node.docDirectives[0],
						core.ColorizerContext.create(project, { doc }),
					).map(token => [text.slice(token.range.start, token.range.end), token.type]),
				}
			}
			t.assert.deepEqual(inspect('').items.map(item => item.label), ['within'])
			const items = inspect('within ').items
			t.assert.deepEqual(items.map(item => item.label), ['""', '%parent', 'THIS NAMESPACE'])
			t.assert.equal(items[2].insertText, 'demo:')
			t.assert.ok(
				inspect('within %parent/%parent').tokens.some(([text, type]) =>
					text === '%parent' && type === 'literal'
				),
			)
			t.assert.ok(
				inspect('within "**/foo/**"').tokens.some(([text, type]) =>
					text === '"**/foo/**"' && type === 'string'
				),
			)
			t.assert.deepEqual(inspect('within %parent/').items.map(item => item.label), [
				'""',
				'%parent/%parent',
			])
		})
	}
})
