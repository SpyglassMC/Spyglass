import { localeQuote, localize } from '@spyglassmc/locales'
import type { AstNode } from '../../../node/index.js'
import { LinterSeverity, SymbolLinterConfig as Config } from '../../../service/index.js'
import type { LanguageErrorInfo } from '../../../source/LanguageError.js'
import { SymbolUtil } from '../../../symbol/index.js'
import type { Linter } from '../Linter.js'

export const undeclaredSymbol: Linter<AstNode> = (node, ctx) => {
	if (!node.symbol) {
		return
	}
	const resolvedSymbol = ctx.symbols.resolveAlias(node.symbol, ctx.doc.uri)
	const view = ctx.symbols.resolve(resolvedSymbol, ctx.doc.uri)
	if (view ? SymbolUtil.isDeclared(view) : SymbolUtil.isFromFile(resolvedSymbol)) {
		return
	}
	const action = Config.getAction(ctx.ruleValue as Config, node.symbol, ctx.logger)
	if (!ctx.isDependency && Config.Action.isReport(action)) {
		const info: LanguageErrorInfo = {}
		const uriBuilder = ctx.meta.getUriBuilder(node.symbol.category)
		if (uriBuilder) {
			const uri = uriBuilder(node.symbol.identifier, ctx)
			if (uri) {
				info.codeAction = {
					title: localize(
						'code-action.create-undeclared-file',
						node.symbol.category,
						localeQuote(node.symbol.identifier),
					),
					changes: [{ type: 'create', uri }],
				}
			}
		}
		const severityOverride = action.report === 'inherit'
			? undefined
			: LinterSeverity.toErrorSeverity(action.report)
		ctx.err.lint(
			localize(
				'linter.undeclared-symbol.message',
				node.symbol.category,
				localeQuote(node.symbol.identifier),
			),
			node,
			info,
			severityOverride,
		)
	}
}
