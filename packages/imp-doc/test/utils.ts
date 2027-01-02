import * as core from '@spyglassmc/core'
import { mockProjectData, mockResourceLocation } from '@spyglassmc/core/test/utils.ts'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { bindDoc, doc as parseDoc, type DocDirective, initialize } from '../lib/index.js'

export const root = 'file:///pack/data/demo/function/'

export function directive(identifier: string, options: Partial<DocDirective>): DocDirective {
	return {
		identifier,
		isAccessModifier: false,
		hasMandatoryArgument: false,
		allowDuplicates: false,
		modifyAccess: () => undefined,
		handleDirective: () => ({}),
		includeInSuggestion: (_ctx, input) => !input.possibleCallers.length,
		...options,
	}
}

export function setup() {
	const project = mockProjectData()
	project.meta.resolveResourceLocation = mockResourceLocation
	initialize(project)
	function declaration(uri: string, modifier = '@private', sourceText?: string) {
		const text = sourceText ?? `say hi\n#> ${modifier} objective coins 金币`
		const doc = TextDocument.create(uri, 'mcfunction', 0, text)
		const src = new core.Source(text).skip(text.indexOf('#>'))
		const parserCtx = core.ParserContext.create(project, { doc })
		const node = parseDoc(src, parserCtx)
		const ctx = core.BinderContext.create(project, { doc })
		ctx.symbols.contributeAs('binder', () => bindDoc(node, ctx))
		return { node, errors: [...parserCtx.err.errors, ...ctx.err.errors] }
	}
	function command(uri: string, type: 'implementation' | 'reference' = 'implementation') {
		const doc = TextDocument.create(uri, 'mcfunction', 0, 'coins')
		const node = core.SymbolNode.mock(0, { category: 'objective', usageType: type })
		node.value = 'coins'
		const ctx = core.BinderContext.create(project, { doc })
		ctx.symbols.contributeAs('binder', () => core.binder.symbol(node, ctx))
		return node
	}
	const raw = () => project.symbolStorage.global.objective!['coins']
	const symbols = new core.SymbolService(project.symbolStorage)
	const view = (uri: string) => symbols.resolve(raw(), uri)
	return { project, declaration, command, view }
}
