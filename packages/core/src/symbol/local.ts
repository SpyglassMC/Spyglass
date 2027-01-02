import type { TextDocument } from 'vscode-languageserver-textdocument'
import type { DeepReadonly } from '../common/index.js'
import { StateProxy } from '../common/StateProxy.js'
import type { AstNode } from '../node/index.js'
import type { SymbolAddition } from './Query.js'
import type { SymbolClearOptions, SymbolLocationEntry } from './Service.js'
import type {
	MutableSymbolMap,
	MutableSymbolTable,
	MutableSymbolUsages,
	Symbol,
	SymbolBase,
	SymbolLocation,
	SymbolMetadata,
	SymbolTable,
} from './Symbol.js'
import { appendUsage } from './util/location.js'
import {
	bindSymbol,
	createLocation,
	forEachSymbol,
	getWriteTarget,
	isTrimmable,
	mergeMetadata,
	removeUsages,
} from './util/table.js'

export interface LocalSymbolContext {
	doc: TextDocument
	node: AstNode
}

export type LocalSymbolTable = SymbolTable<LocalSymbol>
export type LocalSymbol = DeepReadonly<MutableLocalSymbol>

type MutableLocalSymbolTable = MutableSymbolTable<MutableLocalSymbol>

/** @internal */
export interface MutableLocalSymbol
	extends SymbolBase<MutableLocalSymbol, MutableSymbolMap<MutableLocalSymbol>>
{
	isLocal: true
	contributions: [SymbolMetadata]
	usages: MutableSymbolUsages
}

export const enum LocalSymbolVisibility {
	Block,
	File,
}

export namespace LocalSymbol {
	export function is(symbol: Symbol | undefined): symbol is LocalSymbol {
		return symbol?.isLocal === true
	}

	/** Create an empty table for an AST scope. */
	export function createTable(): LocalSymbolTable {
		return Object.create(null)
	}

	/** Traverse the local symbol tables from the given AST node up to the root. */
	export function* getLocalsToRoot(node: AstNode): Generator<LocalSymbolTable> {
		let current: AstNode | undefined = node
		while (current) {
			if (current.locals) {
				yield current.locals
			}
			current = current.parent
		}
	}

	/** Traverse the local symbol tables from the given AST node down to the leaves. */
	export function* getLocalsToLeaves(node: AstNode): Generator<LocalSymbolTable> {
		if (node.locals) {
			yield node.locals
		}
		for (const child of node.children ?? []) {
			yield* getLocalsToLeaves(child)
		}
	}
}

export function findLocalTable(node: AstNode, visibility: LocalSymbolVisibility): LocalSymbolTable {
	let current: AstNode | undefined = node
	while (
		current && (visibility === LocalSymbolVisibility.File
			? current.type !== 'file'
			: !current.locals)
	) {
		current = current.parent
	}
	if (!current?.locals) {
		throw new Error('Local symbol requires a node with locals.')
	}
	return current.locals
}

export function enterLocalSymbol(
	table: LocalSymbolTable,
	category: string,
	path: readonly string[],
	addition: SymbolAddition,
	doc: TextDocument | string,
	contributor: string | undefined,
): void {
	const metadata = addition.contribution
	const { map, parentSymbol, identifier } = getWriteTarget(
		table as MutableLocalSymbolTable,
		category,
		path,
	)
	const symbol: MutableLocalSymbol = map[identifier] ??= {
		isLocal: true,
		category,
		identifier,
		path: [...path],
		parentMap: StateProxy.dereference(map),
		contributions: [{}],
		usages: {},
		...(parentSymbol ? { parentSymbol: StateProxy.dereference(parentSymbol) } : {}),
	}
	if (metadata) {
		mergeMetadata(symbol.contributions[0], metadata)
	}
	if (addition.subcategory !== undefined) {
		symbol.subcategory = addition.subcategory
	}
	const usage = addition.usage
	if (usage) {
		const location = createLocation(doc, usage, contributor)
		appendUsage(symbol.usages, usage.type ?? 'reference', location)
		if (usage.node) {
			bindSymbol(usage.node, symbol, location)
		}
	}
}

export function removeLocalUsages(
	symbol: LocalSymbol,
	predicate: (entry: SymbolLocationEntry) => boolean,
	removedUsages?: Map<SymbolLocation, Symbol>,
): void {
	removeUsages(symbol as MutableLocalSymbol, predicate, removedUsages)
}

export function clearLocalSymbols(
	node: AstNode,
	{ uri, contributor, predicate }: SymbolClearOptions,
	removedUsages: Map<SymbolLocation, Symbol>,
): void {
	for (const table of LocalSymbol.getLocalsToLeaves(node)) {
		forEachSymbol(table, symbol => {
			removeLocalUsages(
				symbol,
				entry =>
					(uri === undefined || entry.location.uri === uri)
					&& (contributor === undefined || entry.location.contributor === contributor)
					&& (!predicate || predicate(entry)),
				removedUsages,
			)
		})
		trim(table as MutableLocalSymbolTable)
	}
}

function trim(table: MutableLocalSymbolTable): void {
	const trimMap = (map: MutableSymbolMap<MutableLocalSymbol>) => {
		for (const symbol of Object.values(map)) {
			if (symbol.members) {
				trimMap(symbol.members)
			}
			if (isTrimmable(symbol)) {
				delete map[symbol.identifier]
			}
		}
	}
	for (const map of Object.values(table)) {
		if (map) {
			trimMap(map)
		}
	}
}
