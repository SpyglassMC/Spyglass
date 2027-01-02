import * as core from '@spyglassmc/core'
import { mockProjectData, SimpleProject } from '@spyglassmc/core/test/utils.ts'
import * as mcdoc from '@spyglassmc/mcdoc'
import { describe, it } from 'node:test'
import { doc as parseDoc, initialize } from '../../lib/index.js'

async function bind(
	uri: string,
	content: string,
	schemas: { uri: string; content: string }[] = [],
) {
	const project = mockProjectData()
	mcdoc.initialize(project)
	initialize(project)
	project.meta.registerLanguage('mcfunction', { extensions: ['.mcfunction'], parser: parseDoc })
	const files = new SimpleProject(project.meta, [{ uri, content }, ...schemas])
	files.parse()
	await files.bind()
	return files.dumpState(['nodes']).nodes[uri].binderErrors ?? []
}

describe('embedded mcdoc references', () => {
	it('binds embedded type paths from the root', async t => {
		const uri = 'file:///data/demo/function/self.mcfunction'
		const content = [
			'#>function demo:self',
			'#@type ::java::util::text::Textd',
			'#@type RootType',
			'#@type java::util::text::Text',
			'#@type ::java::util::text::Text',
			'#@type RootType<MissingArg>',
			'#@type missing::Thing',
			'#@macro {',
			'#  valid: ::RootType,',
			'#  nested: [java::util::text::Typo],',
			'#}',
		].join('\r\n')
		const errors = await bind(uri, content, [
			{ uri: 'file:///java/util/text.mcdoc', content: 'struct Text {}' },
			{ uri: 'file:///mod.mcdoc', content: 'struct RootType {}' },
		])
		const diagnostics = errors.map(
			e => [e.severity, content.slice(e.range.start, e.range.end)],
		)
		t.assert.deepEqual(diagnostics, [
			[core.ErrorSeverity.Warning, 'java::util::text::Textd'],
			[core.ErrorSeverity.Warning, 'MissingArg'],
			[core.ErrorSeverity.Warning, 'missing::Thing'],
			[core.ErrorSeverity.Warning, 'java::util::text::Typo'],
		])
	})
	it('reports repeated @macro directives through the same dispatcher warning', async t => {
		const errors = await bind(
			'file:///data/demo/function/target.mcfunction',
			'#>function demo:target\n# @macro {}\n# @macro {}',
		)
		t.assert.deepEqual(errors.map(e => e.message), [
			'Duplicated dispatcher case “demo:target”',
		])
	})
})
