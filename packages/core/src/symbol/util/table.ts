import type { TextDocument } from 'vscode-languageserver-textdocument'
import { StateProxy } from '../../common/StateProxy.js'
import type { AstNode } from '../../node/index.js'
import type { MutableLocalSymbol } from '../local.js'
import type { SymbolAdditionUsage } from '../Query.js'
import type { SymbolLocationEntry } from '../Service.js'
import type {
	MutableGlobalSymbol,
	MutableSymbolMap,
	MutableSymbolTable,
	MutableSymbolUsages,
	Symbol,
	SymbolMap,
	SymbolMetadata,
	SymbolTable,
	SymbolUsages,
	SymbolUsageType,
} from '../Symbol.js'
import { createSymbolMap, SymbolLocation, SymbolUsageTypes } from '../Symbol.js'
import { cloneMetadata } from './link.js'

export const boundLocation = globalThis.Symbol('boundLocation')
export type BoundNode = AstNode & { [boundLocation]?: SymbolLocation }

export function bindSymbol(node: BoundNode, symbol: Symbol, location: SymbolLocation): void {
	node.symbol = StateProxy.dereference(symbol)
	node[boundLocation] = location
}

export function createLocation(
	doc: TextDocument | string,
	usage: SymbolAdditionUsage,
	contributor?: string,
): SymbolLocation {
	return SymbolLocation.create(
		doc,
		usage.node ?? usage.range ?? 0,
		usage.fullRange,
		contributor,
		usage,
	)
}

export function removeUsages(
	symbol: MutableLocalSymbol | MutableGlobalSymbol,
	predicate: (entry: SymbolLocationEntry) => boolean,
	removedUsages?: Map<SymbolLocation, Symbol>,
	count?: number,
): { removed: SymbolLocation[]; onlyReferences: boolean } {
	const removed: SymbolLocation[] = []
	const replacements: MutableSymbolUsages = {}
	let onlyReferences = true
	for (const type of SymbolUsageTypes) {
		if (removed.length === count) {
			break
		}
		const locations = symbol.usages[type]
		if (!locations) {
			continue
		}
		if (count !== undefined) {
			let first = -1
			let last = -1
			let matches = 0
			for (let i = locations.length - 1; i >= 0 && removed.length + matches < count; i--) {
				if (predicate({ location: locations[i], symbol, type })) {
					if (last === -1) {
						last = i
					}
					first = i
					matches++
				}
			}
			if (!matches) {
				continue
			}
			if (last - first + 1 === matches) {
				for (let i = first; i <= last; i++) {
					removed.push(locations[i])
				}
				const prefix = locations.slice(0, first)
				replacements[type] = last === locations.length - 1
					? prefix
					: prefix.concat(locations.slice(last + 1))
				continue
			}
		}
		const retained = locations.filter(location => {
			if (!predicate({ location, symbol, type })) {
				return true
			}
			removed.push(location)
			return false
		})
		if (retained.length !== locations.length) {
			replacements[type] = retained
		}
	}
	if (removed.length) {
		for (const type of SymbolUsageTypes) {
			const retained = replacements[type]
			if (retained && type !== 'reference') {
				onlyReferences = false
			}
			if (retained?.length) {
				symbol.usages[type] = retained
			} else if (retained) {
				delete symbol.usages[type]
			}
		}
		if (removedUsages) {
			const owner = StateProxy.dereference(symbol)
			for (const location of removed) {
				removedUsages.set(StateProxy.dereference(location), owner)
			}
		}
	}
	return { removed, onlyReferences }
}

export function mergeMetadata(target: SymbolMetadata, input: SymbolMetadata): void {
	if (input.relations) {
		target.relations = { ...target.relations, ...cloneMetadata(input.relations) }
	}
	if ('desc' in input) {
		target.desc = input.desc
	}
	if ('deprecated' in input) {
		target.deprecated = input.deprecated
	}
	if ('data' in input) {
		target.data = input.data
	}
}

export function getWriteTarget<S extends Symbol & { members?: MutableSymbolMap<S> }>(
	table: MutableSymbolTable<S>,
	category: string,
	path: readonly string[],
) {
	let map = table[category]
	let parentSymbol: S | undefined
	if (path.length === 1) {
		map = table[category] ??= createSymbolMap<S>()
	} else if (path.length) {
		for (let i = 0; i < path.length - 1; i++) {
			parentSymbol = map?.[path[i]]
			map = parentSymbol?.members
		}
		if (parentSymbol) {
			const parent: { members?: MutableSymbolMap<S> } = parentSymbol
			map = parent.members ??= createSymbolMap<S>()
		}
	}
	if (!map || !path.length) {
		throw new Error('Could not find the map for “' + category + '.' + path.join('/') + '”')
	}
	return { map, parentSymbol, identifier: path[path.length - 1] }
}

export function hasUsages(usages: SymbolUsages): boolean {
	for (const type of SymbolUsageTypes) {
		if (usages[type]?.length) {
			return true
		}
	}
	return false
}

export function toUri(uri: TextDocument | string): string {
	if (typeof uri === 'string') {
		return uri
	}
	return uri.uri
}

/** @returns `true` if the symbol can be safely removed */
export function isTrimmable(symbol: Symbol): boolean {
	if ((!symbol.isLocal && symbol.contributions.length) || hasUsages(symbol.usages)) {
		return false
	}
	for (const _ in symbol.members) {
		return false
	}
	return true
}

/** Do something for each symbol in the given map. */
export function forEachSymbolInMap<S extends Symbol & { members?: SymbolMap<S> }>(
	map: SymbolMap<S>,
	fn: (symbol: S) => unknown,
): void {
	for (const symbol of Object.values(map!)) {
		fn(symbol)
		if (symbol.members) {
			forEachSymbolInMap<S>(symbol.members, fn)
		}
	}
}

/** Do something for each symbol in the given table. */
export function forEachSymbol<S extends Symbol & { members?: SymbolMap<S> }>(
	table: SymbolTable<S>,
	fn: (symbol: S) => unknown,
): void {
	for (const map of Object.values(table)) {
		forEachSymbolInMap(map!, fn)
	}
}

/** Do something for each usage location of the given symbol. */
export function forEachLocationOfSymbol(
	symbol: Symbol,
	fn: (data: { type: SymbolUsageType; location: SymbolLocation }) => unknown,
): void {
	for (const type of SymbolUsageTypes) {
		symbol.usages[type]?.forEach(location => fn({ type, location }))
	}
}
