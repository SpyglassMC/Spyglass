import * as core from '@spyglassmc/core'
import { localize } from '@spyglassmc/locales'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { doc as parseDoc, registerDocDirective } from '../../lib/index.js'
import { directive, root, setup } from '../utils.ts'

describe('multiple inline doc directives', () => {
	for (const prefix of ['', 'say hi\n']) {
		it(`parses multiple inline directives (prefix: ${JSON.stringify(prefix)})`, t => {
			const env = setup()
			const text = prefix + '#> @private @chatonly @override function demo:test Description'
			const doc = TextDocument.create(root + 'doc.mcfunction', 'mcfunction', 0, text)
			const ctx = core.ParserContext.create(env.project, { doc })
			const node = parseDoc(new core.Source(text).skip(prefix.length), ctx)
			const errors = ctx.err.errors
			t.assert.deepEqual(errors, [])
			t.assert.equal(node.valid, true)
			t.assert.equal(node.directive.value, 'function')
			t.assert.deepEqual(node.docDirectives.map(d => [d.identifier, d.arguments, d.valid]), [
				['private', [], true],
				['chatonly', [], true],
				['override', [], true],
			])
		})
	}
	it('rejects inline directives requiring arguments', t => {
		const env = setup()
		registerDocDirective(env.project.meta, directive('required', { hasMandatoryArgument: true }))
		const { node, errors } = env.declaration(
			root + 'doc.mcfunction',
			'',
			'say hi\n#> @private @required function demo:test',
		)
		t.assert.equal(node.valid, false)
		t.assert.equal(errors.length, 1)
		t.assert.equal(errors[0]?.message, localize('mcfunction.doc.directive.diagnostic.inline'))
	})
})
