import { bigintJsonNumberReplacer, type DeepReadonly, StateProxy } from '../common/index.js'
import { getSymbolResolution } from './Storage.js'
import type {
	GlobalSymbol,
	Symbol,
	SymbolLocation,
	SymbolLookupResult,
	SymbolMap,
	SymbolTable,
	SymbolUsages,
	SymbolView,
} from './Symbol.js'
import { SymbolPath, SymbolUsageTypes, SymbolVisibility } from './Symbol.js'
import { activeUsages, storeUsages } from './util/location.js'
import { canResolveDirectly } from './util/resolution.js'
import * as tableOps from './util/table.js'

/** The public contribution used for both reading and amending canonical data. */
export function canonicalContribution(symbol: DeepReadonly<Symbol> | undefined) {
	if (!symbol || symbol.isLocal) {
		return undefined
	}
	const first = symbol.contributions[0]
	if (symbol.contributions.length <= 1) {
		return first?.access.some(a => a.visibility === SymbolVisibility.Public)
			? first
			: undefined
	}
	return getSymbolResolution(symbol as GlobalSymbol).publicContribution
}

/** Stateless operations on symbol data. */
export namespace SymbolUtil {
	export const toUri = tableOps.toUri
	export const isTrimmable = tableOps.isTrimmable
	export const forEachSymbolInMap = tableOps.forEachSymbolInMap
	export const forEachSymbol = tableOps.forEachSymbol
	export const forEachLocationOfSymbol = tableOps.forEachLocationOfSymbol

	export function getActiveUsages(symbol: Symbol): SymbolUsages {
		return symbol.isLocal ? symbol.usages : activeUsages(symbol)
	}

	export function isFromFile(symbol: Symbol | undefined): boolean {
		if (!symbol) {
			return false
		}
		const usages = getActiveUsages(symbol)
		return !!(usages.definition?.some(l => l.fromFile)
			|| usages.implementation?.some(l => l.fromFile))
	}

	function locationsFor(
		symbol: DeepReadonly<Symbol | SymbolView> | undefined,
	): SymbolUsages {
		if (!symbol) {
			return {}
		}
		if ('symbol' in symbol) {
			return symbol
		}
		if (symbol.isLocal) {
			return symbol.usages
		}
		const raw = StateProxy.dereference(symbol)
		if (canResolveDirectly(raw)) {
			return raw.usages
		}
		return getSymbolResolution(raw).selectView(undefined) ?? {}
	}

	/**
	 * @returns If the symbol has declarations, definitions, or implementations.
	 */
	export function isDeclared(symbol: DeepReadonly<Symbol | SymbolView> | undefined): boolean {
		const view = locationsFor(symbol)
		return !!(view.declaration?.length || view.definition?.length || view.implementation?.length)
	}

	/**
	 * @returns If the symbol has definitions, or declarations and implementations.
	 */
	export function isDefined<T extends DeepReadonly<Symbol | SymbolView>>(
		symbol: T | undefined,
	): symbol is T {
		const view = locationsFor(symbol)
		return !!(view.definition?.length
			|| (view.declaration?.length && view.implementation?.length))
	}

	/**
	 * @returns If the symbol has implementations or definitions.
	 */
	export function isImplemented<T extends DeepReadonly<Symbol | SymbolView>>(
		symbol: T | undefined,
	): symbol is T {
		const view = locationsFor(symbol)
		return !!(view.implementation?.length || view.definition?.length)
	}

	/**
	 * @returns If the symbol has references.
	 */
	export function isReferenced<T extends DeepReadonly<Symbol | SymbolView>>(
		symbol: T | undefined,
	): symbol is T {
		return !!locationsFor(symbol).reference?.length
	}

	/**
	 * @returns If the symbol has type definitions.
	 */
	export function isTypeDefined<T extends DeepReadonly<Symbol | SymbolView>>(
		symbol: T | undefined,
	): symbol is T {
		return !!locationsFor(symbol).typeDefinition?.length
	}

	/**
	 * @throws If the symbol has no declarations, definitions, or implementations.
	 */
	export function getDeclaredLocation(symbol: DeepReadonly<Symbol | SymbolView>): SymbolLocation {
		const view = locationsFor(symbol)
		return (view.declaration?.[0] ?? view.definition?.[0] ?? view.implementation?.[0] ?? (() => {
			throw new Error(
				`Cannot get declared location of ${JSON.stringify(SymbolPath.fromSymbol(symbol))}`,
			)
		})())
	}

	/** Lookup context-independent data */
	export function getCanonicalData(symbol: DeepReadonly<Symbol> | undefined): unknown {
		return canonicalContribution(symbol)?.data
	}
}

/* istanbul ignore next */
/**
 * A series of methods for converting symbol structures to human-readable outputs. Mostly for debug purposes.
 */
export namespace SymbolFormatter {
	const IndentChar = '+ '

	function assertEqual<T>(a: T, b: T): void {
		if (a !== b) {
			throw new Error(`Assertion error: ${a} !== ${b}`)
		}
	}

	export function stringifySymbolTable(table: SymbolTable, indent = ''): string {
		const ans: [string, string][] = []
		for (const category in table) {
			const map = table[category]!
			ans.push([category, stringifySymbolMap(map, `${indent}${IndentChar}`)])
		}
		return (ans.map((v) => `CATEGORY ${v[0]}\n${v[1]}`).join(`\n${indent}------------\n`)
			|| 'EMPTY TABLE')
	}

	export function stringifySymbolMap(map: SymbolMap | undefined, indent = ''): string {
		if (!map) {
			return 'undefined'
		}
		const ans: string[] = []
		for (const identifier in map) {
			const symbol: Symbol = map[identifier]!
			assertEqual(identifier, symbol.identifier)
			ans.push(stringifySymbol(symbol, indent))
		}
		return ans.join(`\n${indent}------------\n`)
	}

	export function stringifySymbol(symbol: Symbol | SymbolView | undefined, indent = ''): string {
		if (!symbol) {
			return 'undefined'
		}
		if ('symbol' in symbol) {
			symbol = symbol.symbol
		}
		const ans: string[] = []
		assertEqual(symbol.path[symbol.path.length - 1], symbol.identifier)
		ans.push(
			`SYMBOL ${symbol.path.join('.')}`
				+ ` {${symbol.category}${symbol.subcategory ? ` (${symbol.subcategory})` : ''}}`,
		)

		const { contributions, usages } = symbol
		if (contributions.length) {
			ans.push(
				IndentChar + 'contributions: '
					+ JSON.stringify(contributions, bigintJsonNumberReplacer),
			)
		}
		if (SymbolUsageTypes.some(type => Object.hasOwn(usages, type))) {
			ans.push(
				IndentChar + 'usages: ' + JSON.stringify(storeUsages(usages), bigintJsonNumberReplacer),
			)
		}
		if (symbol.members) {
			ans.push(
				`${IndentChar}members:\n${
					stringifySymbolMap(symbol.members, `${indent}${IndentChar.repeat(2)}`)
				}`,
			)
		}
		return ans.map((v) => `${indent}${v}`).join('\n')
	}

	export function stringifyLookupResult(result: SymbolLookupResult): string {
		return `parentSymbol:
${stringifySymbol(result.parentSymbol, IndentChar)}
parentMap:
${stringifySymbolMap(result.parentMap, IndentChar)}
symbol:
${stringifySymbol(result.symbol, IndentChar)}`
	}
}
