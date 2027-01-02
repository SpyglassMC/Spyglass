import * as core from '@spyglassmc/core'
import { mockResourceLocation } from '@spyglassmc/core/test/utils.ts'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { registerDocDirective } from '../../lib/index.js'
import { directive, root, setup } from '../utils.ts'

describe('doc declarations and visibility', () => {
	for (const newline of ['\n', '\r\n']) {
		it('preserves description lines and paragraphs: ' + JSON.stringify(newline), t => {
			const env = setup()
			const text = [
				'say hi',
				'#> objective coins First',
				'# Second',
				'# ',
				'# Third',
				'# Fourth',
			].join(newline)
			const { node } = env.declaration(root + 'doc.mcfunction', '', text)
			t.assert.equal(node.commentDescription, ' First\n Second\n \n Third\n Fourth')
			t.assert.equal(env.view(root)?.desc, ' First\\\n Second\n \n Third\\\n Fourth')
		})
	}
	it('keeps fenced code intact in descriptions', t => {
		const env = setup()
		const code = ' ~~~mcfunction\n say hi\n say bye\n ~~~'
		const text = 'say hi\n#> objective coins\n#' + code.replaceAll('\n', '\n#')
		env.declaration(root + 'doc.mcfunction', '', text)
		t.assert.equal(env.view(root)?.desc, code)
	})
	it('shares usages between public doc overrides and restores metadata after deleting the winning doc', t => {
		const env = setup()
		env.declaration(root + 'first.mcfunction', '')
		const second = root + 'second.mcfunction'
		env.declaration(
			second,
			'',
			'say hi\n#> @override objective coins Override documentation',
		)
		env.command(root + 'command.mcfunction')
		t.assert.equal(env.view(root)?.desc, ' Override documentation')
		t.assert.equal(env.view(root)?.declaration?.length, 2)
		t.assert.equal(env.view(root)?.implementation?.length, 1)
		new core.SymbolService(env.project.symbolStorage).clear({
			uri: second,
			contributor: 'binder',
		})
		t.assert.equal(env.view(root)?.desc, ' 金币')
		t.assert.equal(env.view(root)?.declaration?.length, 1)
		t.assert.equal(env.view(root)?.implementation?.length, 1)
	})
	for (const argument of ['abc', '2 extra', '2.5']) {
		it(`reports an invalid override level: ${argument}`, t => {
			const env = setup()
			const { errors } = env.declaration(
				root + 'doc.mcfunction',
				'',
				`say hi\n#> objective coins\n# @override ${argument}`,
			)
			t.assert.equal(errors.length, 1)
		})
	}
	it('prefers internal declarations over public declarations', t => {
		const env = setup()
		env.declaration(root + 'public.mcfunction', '@public')
		env.declaration(root + 'internal1.mcfunction', '@internal')
		env.declaration(root + 'internal2.mcfunction', '@internal')
		env.command(root + 'command.mcfunction')
		t.assert.equal(env.view(root)?.declaration?.length, 2)
		t.assert.equal(env.view(root)?.implementation?.length, 1)
	})
	for (const docFirst of [false, true]) {
		it(`routes JSON references to their doc facet independent of binding order (doc first: ${docFirst})`, t => {
			const env = setup()
			const doc = TextDocument.create(root + 'private/use.json', 'json', 0, 'demo:value')
			const reference = () => {
				const node = core.ResourceLocationNode.mock(core.Range.create(0, 10), {
					category: 'function',
					usageType: 'reference',
				})
				node.namespace = 'demo'
				node.path = ['value']
				core.binder.resourceLocation(node, core.BinderContext.create(env.project, { doc }))
			}
			const declaration = () =>
				env.declaration(
					root + 'private/doc.mcfunction',
					'@private',
					'say hi\n#> @private function demo:value Documentation',
				)
			if (docFirst) {
				declaration()
				reference()
			} else {
				reference()
				declaration()
			}
			const raw = env.project.symbolStorage.global.function!['demo:value']
			const symbols = new core.SymbolService(env.project.symbolStorage)
			t.assert.equal(
				symbols.resolve(raw, doc.uri)?.reference?.length,
				1,
			)
			t.assert.equal(
				symbols.resolve(raw, root + 'outside.json'),
				undefined,
			)
		})
	}
	it('uses directive-provided visibility alternatives instead of deriving a folder in the target', t => {
		const env = setup()
		registerDocDirective(
			env.project.meta,
			directive('private', {
				isAccessModifier: true,
				modifyAccess: () => ({
					visibility: core.SymbolVisibility.Private,
					overrideLevel: 7,
					visibleWithin: [{ glob: '**/allowed/**' }, { glob: '**/second/**' }],
				}),
			}),
		)
		t.assert.deepEqual(env.declaration(root + 'source/doc.mcfunction').errors, [])
		t.assert.notEqual(env.view(root + 'allowed/use.mcfunction'), undefined)
		t.assert.notEqual(env.view(root + 'second/use.mcfunction'), undefined)
		t.assert.equal(env.view(root + 'source/use.mcfunction'), undefined)
	})
	it('keeps a protected declaration inaccessible without a resource namespace', t => {
		const env = setup()
		const uri = 'file:///outside.mcfunction'
		t.assert.deepEqual(env.declaration(uri, '@protected').errors, [])
		t.assert.equal(env.view(uri), undefined)
		t.assert.equal(env.view(root + 'consumer.mcfunction'), undefined)
	})
	it('exports protected declarations while restricting consumers to the declaring namespace', t => {
		const env = setup()
		t.assert.deepEqual(env.declaration(root + 'doc.mcfunction', '@protected').errors, [])
		const exported = env.project.symbolStorage.exportDependency('dependency')
		const storage = new core.SymbolStorage(undefined, mockResourceLocation)
		storage.importDependency(exported)
		const symbol = storage.global.objective!['coins']
		const service = new core.SymbolService(storage)
		t.assert.notEqual(
			service.resolve(
				symbol,
				'file:///consumer/data/demo/function/use.mcfunction',
			),
			undefined,
		)
		t.assert.equal(
			service.resolve(
				symbol,
				'file:///consumer/data/other/function/use.mcfunction',
			),
			undefined,
		)
	})
	for (const commandsFirst of [false, true]) {
		it(`private declaration scopes commands to its folder (commands first: ${commandsFirst})`, t => {
			const env = setup()
			const inside = root + 'private/one.mcfunction'
			const child = root + 'private/sub/two.mcfunction'
			const outside = root + 'private_other/three.mcfunction'
			const commands = () => {
				env.command(inside)
				env.command(child)
				env.command(outside)
			}
			if (commandsFirst) {
				commands()
			}
			t.assert.deepEqual(env.declaration(root + 'private/doc.mcfunction').errors, [])
			if (!commandsFirst) {
				commands()
			}
			t.assert.equal(env.view(inside)?.declaration?.length, 1)
			t.assert.equal(env.view(inside)?.implementation?.length, 2)
			t.assert.equal(env.view(inside)?.definition, undefined)
			t.assert.equal(env.view(outside)?.implementation?.length, 1)
			t.assert.equal(env.view(outside)?.declaration?.length ?? 0, 0)
		})
	}
	it('hides a private-only declaration outside its folder and binds references inside', t => {
		const env = setup()
		env.declaration(root + 'private/doc.mcfunction')
		env.command(root + 'private/ref.mcfunction', 'reference')
		t.assert.equal(env.view(root + 'private/sub/file.mcfunction')?.reference?.length, 1)
		t.assert.equal(env.view(root + 'outside.mcfunction'), undefined)
		t.assert.equal(
			new core.SymbolService(env.project.symbolStorage).getVisibleSymbols(
				'objective',
				root + 'outside.mcfunction',
			)['coins'],
			undefined,
		)
	})
	it('restores public implementations after deleting the doc source even when references remain', t => {
		const env = setup()
		const source = root + 'private/doc.mcfunction'
		env.declaration(source)
		env.command(root + 'private/command.mcfunction')
		env.command(root + 'private/ref.mcfunction', 'reference')
		new core.SymbolService(env.project.symbolStorage).clear({
			uri: source,
			contributor: 'binder',
		})
		t.assert.equal(env.view(root)?.definition?.length ?? 0, 0)
		t.assert.equal(env.view(root)?.reference?.length, 1)
		t.assert.equal(env.view(root)?.implementation?.length, 1)
	})
	it('private function headers declare the name and hide the file definition outside', t => {
		const env = setup()
		const uri = root + 'private/doc.mcfunction'
		const symbols = new core.SymbolService(env.project.symbolStorage)
		symbols.contributeAs('uri_binder', () => {
			symbols.query(uri, 'function', 'demo:private/doc').enter({
				usage: { type: 'definition', fromFile: true },
			})
		})
		t.assert.deepEqual(
			env.declaration(uri, '@private', '#> @private function demo:private/doc description')
				.errors,
			[],
		)
		const symbol = env.project.symbolStorage.global.function!['demo:private/doc']
		t.assert.equal(symbols.resolve(symbol, uri)?.declaration?.length, 1)
		t.assert.equal(symbols.resolve(symbol, uri)?.definition?.length, 1)
		t.assert.equal(
			symbols.resolve(symbol, root + 'outside.mcfunction'),
			undefined,
		)
		new core.SymbolService(env.project.symbolStorage).clear({
			uri,
			contributor: 'binder',
		})
		t.assert.equal(symbols.resolve(symbol, uri)?.definition?.length, 1)
	})

	it('private folder matching treats glob punctuation literally', t => {
		const env = setup()
		env.declaration(root + 'part[1]/doc.mcfunction')
		t.assert.notEqual(env.view(root + 'part[1]/sub/command.mcfunction'), undefined)
		t.assert.equal(env.view(root + 'part1/command.mcfunction'), undefined)
	})
})
