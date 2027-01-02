import type * as core from '@spyglassmc/core'

export function getCurrentFunctionID(ctx: core.ProcessorContext): string | undefined {
	const privateIdentifier = ctx.meta.getCustom<Map<string, string>>('impdoc:private_function')
		?.get('uris')?.get(ctx.doc.uri)
	if (privateIdentifier) {
		return privateIdentifier
	}
	for (const symbol of ctx.symbols.getSymbolsInFile(ctx.doc.uri)) {
		if (symbol.category !== 'function') {
			continue
		}
		const { usages } = symbol
		const isCurrentFile = (location: core.SymbolLocation) =>
			location.uri === ctx.doc.uri
			&& (location.fromFile || location.contributor === 'uri_binder')
		if (usages.definition?.some(isCurrentFile) || usages.implementation?.some(isCurrentFile)) {
			return symbol.identifier
		}
	}
	const match = /\/data\/([^/]+)\/functions?\/(.+)\.mcfunction$/.exec(ctx.doc.uri)
	return match ? `${decodeURIComponent(match[1])}:${decodeURIComponent(match[2])}` : undefined
}

/** Restore the file definition before rebinding a function that was previously local. */
export function restoreFunctionDefinition(ctx: core.BinderContext): void {
	const privateFunctions = ctx.meta.getCustom<Map<string, string>>(
		'impdoc:private_function',
	)!.get('uris')!
	const identifier = privateFunctions.get(ctx.doc.uri)
	if (identifier) {
		const symbol = ctx.symbols.storage.lookup('function', [identifier]).symbol
		const restored = symbol
			&& symbol.usages.definition?.some(location =>
				location.uri === ctx.doc.uri && location.contributor === 'uri_binder'
				&& location.fromFile
			)
		if (!restored) {
			ctx.symbols.contributeAs('uri_binder', () => {
				ctx.symbols.query(ctx.doc.uri, 'function', identifier).enter({
					usage: { type: 'definition', fromFile: true },
				})
			})
		}
		privateFunctions.delete(ctx.doc.uri)
	}
}
