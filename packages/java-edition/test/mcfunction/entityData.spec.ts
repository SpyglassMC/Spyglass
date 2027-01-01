import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import * as mcdoc from '@spyglassmc/mcdoc'
import * as mcf from '@spyglassmc/mcfunction'
import * as nbt from '@spyglassmc/nbt'
import * as assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { command } from '../../lib/mcfunction/checker/index.js'
import { getMockNodes } from '../../lib/mcfunction/completer/index.js'
import { argument } from '../../lib/mcfunction/parser/index.js'
import { getPatch } from '../../lib/mcfunction/tree/patch.js'

describe('entity data completions', async () => {
	const project = mockProjectData({ ctx: { loadedVersion: '1.21.5' } })
	nbt.initialize(project)
	const schema = TextDocument.create(
		'test.mcdoc',
		'',
		0,
		`
		dispatch minecraft:entity[player] to struct { SelectedItem?: string }
		dispatch minecraft:entity[pig] to struct { Saddle?: boolean }
		dispatch minecraft:entity[cow] to struct { Milk?: int }
	`,
	)
	const module = mcdoc.module_(
		new core.Source(schema.getText()),
		core.ParserContext.create(project, { doc: schema }),
	)
	assert.ok(module !== core.Failure)
	project.symbols.query(schema, 'mcdoc', '::test').enter({
		data: { data: { nextAnonymousIndex: 0 } },
		usage: { type: 'definition' },
	})
	await mcdoc.binder.module_(module, {
		...core.BinderContext.create(project, { doc: schema }),
		moduleIdentifier: '::test',
	})

	// Build just this command branch with the real Java Edition argument options.
	function complete(path: string, input: string) {
		const tree: mcf.RootTreeNode = { type: 'root' }
		let parent: mcf.TreeNode = tree
		let patch: mcf.PartialTreeNode = getPatch('1.21.5')
		for (const key of path.split(' ')) {
			patch = patch.children![key]!
			const child: mcf.TreeNode = key === 'target' || key === 'source'
				? { type: 'argument', argument: { type: 'minecraft:entity', single_result: true } }
				: 'argument' in patch
				? {
					type: 'argument',
					argument: {
						...patch.argument,
						type: key === 'nbt' ? 'minecraft:nbt_compound_tag' : 'minecraft:nbt_path',
					},
				}
				: { type: 'literal' }
			parent.children = { [key]: child }
			parent = child
		}
		const offset = input.indexOf('|')
		const content = input.replace('|', '')
		const doc = TextDocument.create('test.mcfunction', '', 0, content)
		const ast = mcf.command(tree, argument)(
			new core.Source(content),
			core.ParserContext.create(project, { doc }),
		)
		command(ast, core.CheckerContext.create(project, { doc }))
		const ctx = core.CompleterContext.create(project, { doc, offset })
		return mcf.completer.command(tree, getMockNodes)(ast, ctx).map(item => item.label).sort()
	}

	for (
		const [path, input] of [
			['data merge entity target nbt', 'data merge entity @s {|}'],
			['data modify entity target targetPath', 'data modify entity @s |'],
			['data remove entity target path', 'data remove entity @s |'],
			['execute store result entity target path', 'execute store result entity @s |'],
			['execute store success entity target path', 'execute store success entity @s |'],
		]
	) {
		it(`excludes player fields from ${input}`, () => {
			assert.deepEqual(complete(path, input), ['Milk', 'Saddle'])
		})
	}

	it('preserves selector restrictions on writes', () => {
		const merge = 'data merge entity target nbt'
		assert.deepEqual(complete(merge, 'data merge entity @s[type=pig] {|}'), ['Saddle'])
		assert.deepEqual(complete(merge, 'data merge entity @s[type=player] {|}'), [])
		assert.deepEqual(complete('data remove entity target path', 'data remove entity @p |'), [])
	})

	it('still suggests writable fields for unresolved entity tags', () => {
		assert.deepEqual(
			complete('data remove entity target path', 'data remove entity @s[type=#test:animals] |'),
			['Milk', 'Saddle'],
		)
	})

	it('keeps player fields for reads, including the source of a modification', () => {
		assert.deepEqual(complete('data get entity target path', 'data get entity @s |'), [
			'Milk',
			'Saddle',
			'SelectedItem',
		])
		assert.deepEqual(
			complete('execute if data entity source path', 'execute if data entity @p |'),
			['SelectedItem'],
		)
		assert.deepEqual(
			complete(
				'data modify entity target targetPath set from entity source sourcePath',
				'data modify entity @s[type=pig] Saddle set from entity @p |',
			),
			['SelectedItem'],
		)
	})
})
