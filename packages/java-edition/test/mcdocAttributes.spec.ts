import * as core from '@spyglassmc/core'
import { mockProjectData } from '@spyglassmc/core/test/utils.ts'
import * as json from '@spyglassmc/json'
import * as assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import type { PackType } from '../lib/dependency/index.js'
import { validatePackMetadata } from '../lib/mcdocAttributes.js'

describe('validatePackMetadata', () => {
	const cases: {
		packType?: PackType
		pack: Record<string, unknown>
	}[] = [
		{
			packType: 'assets',
			pack: { pack_format: 64 },
		},
		{
			pack: { pack_format: 80, supported_formats: [79, 81] },
		},
		{
			pack: {
				pack_format: 80,
				supported_formats: [79, 81],
				min_format: [79, 1],
				max_format: 81,
			},
		},
		{
			packType: 'assets',
			pack: {
				pack_format: 63,
				supported_formats: [62, 64],
				min_format: [62, 1],
				max_format: 64,
			},
		},
		{
			pack: { min_format: 88, max_format: [88, 2] },
		},
		{
			pack: { pack_format: 88, min_format: 88, max_format: 88 },
		},
		{
			pack: { pack_format: 81 },
		},
		{
			pack: {
				pack_format: 80,
				supported_formats: { min_inclusive: 79, max_inclusive: 81 },
			},
		},
		{
			pack: { min_format: 65, max_format: 66 },
		},
		{
			packType: 'assets',
			pack: { min_format: 65, max_format: 66 },
		},
		{
			pack: {
				pack_format: 65,
				supported_formats: [65, 66],
				min_format: 65,
				max_format: 66,
			},
		},
		{
			packType: 'assets',
			pack: {
				pack_format: 65,
				supported_formats: [65, 66],
				min_format: 65,
				max_format: 66,
			},
		},
		{
			pack: {},
		},
		{
			pack: { min_format: 88 },
		},
		{
			pack: { max_format: 88 },
		},
		{
			pack: { min_format: 89, max_format: 88 },
		},
		{
			pack: { supported_formats: [88, 89], min_format: 88, max_format: 89 },
		},
		{
			pack: { min_format: 80, max_format: 81 },
		},
		{
			pack: { supported_formats: [79, 81], min_format: 80, max_format: 81 },
		},
		{
			pack: { supported_formats: [80, 80], min_format: 80, max_format: 81 },
		},
		{
			pack: { supported_formats: [80, 81], min_format: 80, max_format: 81 },
		},
		{
			pack: {
				pack_format: 80,
				supported_formats: [81, 81],
				min_format: 81,
				max_format: 81,
			},
		},
		{
			pack: {
				pack_format: 14,
				supported_formats: [14, 14],
				min_format: 14,
				max_format: 14,
			},
		},
		{
			pack: { pack_format: 14, supported_formats: [14, 81] },
		},
		{
			pack: { pack_format: 81, supported_formats: [80, 82] },
		},
		{
			pack: { pack_format: 82 },
		},
		{
			pack: { pack_format: 82, supported_formats: [80, 81] },
		},
		{
			pack: { pack_format: 80, supported_formats: [81, 80] },
		},
		{
			pack: { pack_format: 15 },
		},
		{
			pack: { pack_format: 16, supported_formats: [17, 19] },
		},
	]

	for (const { packType = 'data', pack } of cases) {
		it(JSON.stringify(pack), (t) => {
			const project = mockProjectData()
			const content = JSON.stringify(pack)
			const doc = TextDocument.create('file:///pack/pack.mcmeta', 'mcmeta', 0, content)
			const node = json.parser.entry(
				new core.Source(content),
				core.ParserContext.create(project, { doc }),
			)
			if (node === core.Failure) {
				assert.fail('Failed to parse JSON test input')
			}
			assert.ok(json.JsonObjectNode.is(node), 'test input should be a JSON object')

			const checkerCtx = core.CheckerContext.create(project, { doc })
			validatePackMetadata(node, packType, checkerCtx)

			t.assert.snapshot(checkerCtx.err.dump())
		})
	}
})
