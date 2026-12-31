import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import { bindDoc, doc as parseDoc } from '@spyglassmc/imp-doc'
import * as mcf from '@spyglassmc/mcfunction'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { registerResourceLocationResolver, uriBinder } from '../../lib/binder/index.js'

const root = 'file:///pack/'
const privateDoc = root + 'data/demo/function/private/doc.mcfunction'
const secondDoc = root + 'data/demo/function/second/doc.mcfunction'
const outside = root + 'data/demo/function/outside.mcfunction'

function setup(category = 'function', ext = '.mcfunction') {
	const project = mockProjectData({ roots: [root], ctx: { loadedVersion: '1.21' } })
	registerResourceLocationResolver(project.meta)
	mcf.initialize(project)
	const symbols = new core.SymbolService(project.symbolStorage)
	const fileUri = root + `data/demo/${category}/example${ext}`
	const declare = (uri = privateDoc, modifier = '@private', header = false) => {
		const text = `${
			header ? '' : 'say hi\n'
		}#> ${modifier} ${category} demo:example Documentation`
		const doc = TextDocument.create(uri, 'mcfunction', 0, text)
		const source = new core.Source(text).skip(text.indexOf('#>'))
		const parserCtx = core.ParserContext.create(project, { doc })
		const node = parseDoc(source, parserCtx)
		const binderCtx = core.BinderContext.create(project, { doc, symbols })
		symbols.contributeAs('binder', () => bindDoc(node, binderCtx))
		return [...parserCtx.err.errors, ...binderCtx.err.errors]
	}
	const bindFile = () =>
		symbols.contributeAs(
			'uri_binder',
			() => uriBinder([fileUri], core.UriBinderContext.create(project, symbols)),
		)
	const view = (uri: string) => symbols.query(uri, category, 'demo:example').symbolView
	return {
		project,
		symbols,
		fileUri,
		declare,
		bindFile,
		view,
	}
}

describe('file-origin definitions and doc declarations', () => {
	for (
		const [category, ext] of [
			['function', '.mcfunction'],
			['predicate', '.json'],
			['structure', '.nbt'],
		]
	) {
		for (const docFirst of [false, true]) {
			it(`${category} ${ext} file definition follows a doc outside its URI scope (doc first: ${docFirst})`, t => {
				const env = setup(category, ext)
				if (docFirst) {
					t.assert.deepEqual(env.declare(), [])
				}
				env.bindFile()
				if (!docFirst) {
					t.assert.equal(env.view(outside)?.definition?.[0].uri, env.fileUri)
					t.assert.deepEqual(env.declare(), [])
				}
				t.assert.equal(env.view(outside), undefined)
				const scoped = env.view(privateDoc)!
				t.assert.equal(scoped.declaration?.length, 1)
				t.assert.equal(scoped.definition?.length, 1)
				t.assert.equal(scoped.definition?.[0].uri, env.fileUri)
			})
		}
	}
	it('reuses file definitions on both public and private declarations', t => {
		const env = setup()
		env.bindFile()
		env.declare()
		env.declare(outside, '@public')
		t.assert.equal(env.view(outside)?.definition?.length, 1)
		t.assert.equal(env.view(privateDoc)?.definition?.length, 1)
		env.symbols.clear({ uri: outside, contributor: 'binder' })
		t.assert.equal(env.view(outside), undefined)
		t.assert.equal(env.view(privateDoc)?.definition?.length, 1)
	})
	it('clears and rebinds the source file across every declaration owner', t => {
		const env = setup('structure', '.nbt')
		env.declare()
		env.declare(secondDoc)
		env.bindFile()
		env.symbols.clear({ uri: env.fileUri, contributor: 'uri_binder' })
		t.assert.equal(env.view(privateDoc)?.definition?.length ?? 0, 0)
		env.bindFile()
		t.assert.equal(env.view(privateDoc)?.definition?.length, 1)
		t.assert.equal(env.view(secondDoc)?.definition?.length, 1)
	})
	it('routes command implementations by URI while keeping the file definition scoped', t => {
		const env = setup()
		env.declare()
		env.bindFile()
		env.symbols.contributeAs('binder', () => {
			for (const uri of [privateDoc, outside]) {
				const node = core.ResourceLocationNode.mock(0, {
					category: 'function',
					usageType: 'implementation',
				})
				node.namespace = 'demo'
				node.path = ['example']
				const doc = TextDocument.create(uri, 'mcfunction', 0, 'demo:example')
				core.binder.resourceLocation(
					node,
					core.BinderContext.create(env.project, { doc, symbols: env.symbols }),
				)
			}
		})
		t.assert.equal(env.view(outside)?.definition?.length ?? 0, 0)
		t.assert.equal(env.view(outside)?.implementation?.[0].uri, outside)
		t.assert.equal(env.view(privateDoc)?.implementation?.[0].uri, privateDoc)
		t.assert.equal(env.view(privateDoc)?.definition?.[0].uri, env.fileUri)
	})
	it('binds a function header after another private doc has already claimed the file definition', t => {
		const env = setup()
		env.bindFile()
		env.declare()
		t.assert.deepEqual(env.declare(env.fileUri, '@private', true), [])
		t.assert.equal(env.view(env.fileUri)?.definition?.[0].uri, env.fileUri)
	})
	it('binds protected documentation using the registered resource resolver', t => {
		const env = setup()
		env.bindFile()
		t.assert.deepEqual(env.declare(privateDoc, '@protected'), [])
		t.assert.equal(env.view(outside)?.desc, ' Documentation')
		t.assert.equal(env.view(outside.replace('/demo/', '/other/')), undefined)
	})
})
