import type { TextDocument } from 'vscode-languageserver-textdocument'
import { StateProxy } from '../common/StateProxy.js'
import type { AstNode } from '../node/index.js'
import {
	clearLocalSymbols,
	findLocalTable,
	LocalSymbol,
	type LocalSymbolContext,
	type LocalSymbolTable,
	type LocalSymbolVisibility,
	removeLocalUsages,
} from './local.js'
import { SymbolQuery } from './Query.js'
import { getSymbolResolution, type SymbolStorage } from './Storage.js'
import type {
	AllCategory,
	Symbol,
	SymbolLocation,
	SymbolLocationBuiltInContributor,
	SymbolMap,
	SymbolUsageType,
	SymbolView,
} from './Symbol.js'
import { createSymbolMap, SymbolPath } from './Symbol.js'
import { SymbolUtil } from './util.js'
import { canResolveDirectly, createSymbolView } from './util/resolution.js'
import { boundLocation, type BoundNode, hasUsages } from './util/table.js'

export type SymbolTableTarget =
	| { kind: 'local'; table: LocalSymbolTable }
	| { kind: 'global' }

export interface SymbolLocationEntry {
	symbol: Symbol
	type: SymbolUsageType
	location: SymbolLocation
}

export interface SymbolClearOptions {
	contributor?: string
	uri?: string
	predicate?: (this: void, data: SymbolLocationEntry) => boolean
}

/** A light weighted service for managing symbol contribution and pending edits.
 * Global queries always use the service's referenced {@link SymbolStorage}.
 */
export class SymbolService {
	#currentContributor: string | undefined
	#isDelayModeOn: boolean | undefined

	/** A list of pending operations.
	 * Operations in here are only applied when {@link applyDelayedEdits} is called.
	 */
	#pendingEdits: (() => void)[]

	constructor(readonly storage: SymbolStorage) {
		this.#pendingEdits = []
	}

	/**
	 * Clone a SymbolService referencing the same {@link SymbolStorage}.
	 * The clone will not copy the pending edits from the original.
	 */
	clone(): SymbolService {
		const clone = new SymbolService(this.storage)
		clone.#currentContributor = this.#currentContributor
		clone.#isDelayModeOn = this.#isDelayModeOn
		return clone
	}

	/**
	 * Clone a SymbolService referencing the same {@link SymbolStorage}.
	 * @returns A clone of this SymbolService that is in delay mode.
	 * In delay mode, operations applied through {@link runOrDefer} will
	 * not take effect until the {@link SymbolService.applyDelayedEdits} method is called on the clone.
	 * The clone owns its pending edits.
	 */
	cloneDelayed(): SymbolService {
		return this.clone().setDelayMode(true)
	}

	/**
	 * Execute the given operation immediately or queue it
	 * depending on whether delay mode is on.
	 * @param operation the operation to execute
	 */
	runOrDefer(operation: () => void): void {
		if (this.#isDelayModeOn) {
			this.#pendingEdits.push(operation)
		} else {
			operation()
		}
	}

	/**
	 * Apply edits done during the delay mode.
	 */
	applyDelayedEdits(): void {
		const edits = this.#pendingEdits
		this.#pendingEdits = []
		const originalDelayMode = this.#isDelayModeOn
		this.#isDelayModeOn = false
		try {
			for (const edit of edits) {
				edit()
			}
		} finally {
			this.#isDelayModeOn = originalDelayMode
		}
	}

	/** Set the delay mode.
	 * @param delayed Whether to enable delay mode.
	 */
	setDelayMode(delayed: boolean): SymbolService {
		this.#isDelayModeOn = delayed
		return this
	}

	/**
	 * All symbol locations added in `fn` will be contributed as `contributor`.
	 *
	 * @param contributor The name of the contributor. See {@link SymbolLocation.contributor}
	 * @param fn The operation
	 */
	contributeAs(contributor: SymbolLocationBuiltInContributor, fn: () => unknown): this
	contributeAs(contributor: string, fn: () => unknown): this
	contributeAs(contributor: string, fn: () => unknown): this {
		const originalValue = this.#currentContributor
		this.#currentContributor = contributor
		try {
			fn()
		} finally {
			this.#currentContributor = originalValue
		}
		return this
	}

	/**
	 * An asynchronous version of {@link contributeAs}.
	 * Should use separate service instances for overlapping callbacks .
	 */
	async contributeAsAsync(
		contributor: SymbolLocationBuiltInContributor,
		fn: () => PromiseLike<unknown>,
	): Promise<this>
	async contributeAsAsync(contributor: string, fn: () => PromiseLike<unknown>): Promise<this>
	async contributeAsAsync(contributor: string, fn: () => PromiseLike<unknown>): Promise<this> {
		const originalValue = this.#currentContributor
		this.#currentContributor = contributor
		try {
			await fn()
		} finally {
			this.#currentContributor = originalValue
		}
		return this
	}

	/**
	 * Query from the nearest AST scope when given a node, or from the global table otherwise.
	 *
	 * @param doc A {@link TextDocument}, a {@link LocalSymbolContext}, or a string URI.
	 * It is used to both check the visibility of symbols and serve as the location of future entered symbol usages.
	 * With only a URI, file and archive usages have zero-width ranges at the start of the document.
	 */
	query(
		doc: LocalSymbolContext | TextDocument | string,
		category: AllCategory,
		...path: string[]
	): SymbolQuery
	query(
		doc: LocalSymbolContext | TextDocument | string,
		category: string,
		...path: string[]
	): SymbolQuery
	query(
		doc: LocalSymbolContext | TextDocument | string,
		category: string,
		...path: string[]
	): SymbolQuery {
		if (typeof doc !== 'string' && 'doc' in doc) {
			return new SymbolQuery(
				this,
				{ kind: 'lexical', node: doc.node },
				doc.doc,
				category,
				path,
				this.#currentContributor,
			)
		}
		return this.queryInTable({ kind: 'global' }, doc, category, ...path)
	}

	/**
	 * Query in only the nearest local scope
	 * @throws If the requested scope has no local table.
	 */
	queryLocal(
		{ doc, node }: LocalSymbolContext,
		scope: LocalSymbolVisibility,
		category: string,
		...path: string[]
	): SymbolQuery {
		const table = findLocalTable(node, scope)
		return this.queryInTable({ kind: 'local', table }, doc, category, ...path)
	}

	/** Query an explicit declared target without lexical fallback. */
	queryInTable(
		target: SymbolTableTarget,
		doc: TextDocument | string,
		category: string,
		...path: string[]
	): SymbolQuery {
		return new SymbolQuery(this, target, doc, category, path, this.#currentContributor)
	}

	/** Clear matching local usages and their bindings in this subtree. */
	clearLocal(node: AstNode, options: SymbolClearOptions): void {
		this.#clearScopes(node, options, 'local')
	}

	/** Clear a document's global and local contributions and their AST bindings. */
	clearDocument(node: AstNode, options: SymbolClearOptions & { uri: string }): void {
		this.#clearScopes(node, options, 'document')
	}

	#clearScopes(node: AstNode, options: SymbolClearOptions, scope: 'local' | 'document'): void {
		this.runOrDefer(() => {
			const removed = new Map<SymbolLocation, Symbol>()
			const root = StateProxy.dereference(node)
			try {
				if (scope === 'document') {
					this.storage.clear(options, removed)
				}
				clearLocalSymbols(root, options, removed)
			} finally {
				if (removed.size) {
					clearBindings(root)
				}
			}
			function clearBindings(current: BoundNode): void {
				const location = current[boundLocation]
				if (location && current.symbol && removed.get(location) === current.symbol) {
					delete current[boundLocation]
					delete current.symbol
				}
				for (const child of current.children ?? []) {
					clearBindings(child)
				}
			}
		})
	}

	/**
	 * Clear global contributions by origin and usages by location.
	 * Use `clearDocument` to also clear AST bindings.
	 */
	clear(options: SymbolClearOptions): void {
		this.runOrDefer(() => this.storage.clear(options))
	}

	/** Get all symbols visible in the current position
	 * Symbol from a nearer scope has higher precedence
	 * @param category the category of symbols to retrieve
	 * @param doc the local symbol context to start the search from
	 * @param path *Optional*. the path within the category to retrieve symbols from
	 */
	getScopedSymbols(
		category: string,
		doc: LocalSymbolContext,
		path: readonly string[] = [],
	): SymbolMap {
		return this.query(doc, category, ...path).visibleMembers
	}

	/**
	 * Remove usages from a symbol based on a predicate.
	 *
	 * @param symbol The symbol to process
	 * @param predicate The predicate being checked
	 */
	removeLocationsFromSymbol(
		symbol: Symbol,
		predicate: (this: void, data: SymbolLocationEntry) => boolean,
	): void {
		this.runOrDefer(() => {
			if (LocalSymbol.is(symbol)) {
				removeLocalUsages(symbol, predicate)
			} else {
				this.storage.removeLocations(symbol, predicate)
			}
		})
	}

	/** @returns The symbols visible from the uri. */
	getVisibleSymbols(
		category: string,
		uri?: string,
	): SymbolMap {
		return this.filterVisibleSymbolsInMap(uri, this.storage.global[category])
	}

	/**
	 * Get existing global symbols whose paths are indexed for the given URI,
	 * @param uri The URI to look up for.
	 * @returns A new array of raw symbols, deduplicated by path.
	 */
	getSymbolsInFile(uri: string): Symbol[] {
		const paths = this.storage.getPaths(uri)
		const symbols: Symbol[] = []
		for (const key of paths) {
			const path = SymbolPath.fromString(key)
			const symbol = this.storage.lookup(path.category, path.path).symbol
			if (symbol) {
				symbols.push(symbol)
			}
		}
		return symbols
	}

	#selectedMetadata(raw: Symbol, uri: string | undefined) {
		const symbol = raw.isLocal ? raw : StateProxy.dereference(raw)
		if (symbol.isLocal || canResolveDirectly(symbol)) {
			return symbol.contributions[0]
		}
		const resolution = getSymbolResolution(symbol, this.storage.resolveResourceLocation)
		return resolution.selectVariant(uri)?.contribution
	}

	/**
	 * @returns The ultimate symbol being pointed by the passed-in `symbol`'s alias.
	 */
	resolveAlias(symbol: Symbol | undefined, uri?: string): Symbol | undefined {
		let visited: Set<Symbol> | undefined
		while (symbol) {
			const alias = this.#selectedMetadata(symbol, uri)?.relations?.aliasOf
			if (!alias) {
				return symbol
			}
			if (visited?.has(symbol)) {
				return undefined
			}
			;(visited ??= new Set()).add(symbol)
			symbol = this.storage.lookup(alias.category, alias.path).symbol
		}
		return undefined
	}

	/** Remove unused global symbols recorded by the global cache. */
	trim(): void {
		this.runOrDefer(() => this.storage.trim())
	}

	/** @returns A {@link SymbolMap} that contains symbols visible from the given URI. */
	filterVisibleSymbolsInMap(uri: string | undefined, map?: SymbolMap): SymbolMap {
		const ans = createSymbolMap()
		if (!map) {
			return ans
		}
		for (const identifier in map) {
			const symbol = map[identifier]
			if (this.isVisible(symbol, uri)) {
				ans[identifier] = symbol
			}
		}
		return ans
	}

	/** @returns A {@link SymbolView} representing the resolved symbol from the given URI, or `undefined` if it cannot be resolved or is not visible. */
	resolve(raw: Symbol | undefined, uri: string | undefined): SymbolView | undefined {
		if (!raw) {
			return undefined
		}
		const symbol = raw.isLocal ? raw : StateProxy.dereference(raw)
		if (symbol.isLocal || canResolveDirectly(symbol)) {
			return symbol.contributions.length || hasUsages(symbol.usages)
				? createSymbolView(raw, symbol.contributions[0], symbol.usages)
				: undefined
		}
		return getSymbolResolution(symbol, this.storage.resolveResourceLocation).selectView(uri)
	}

	/** @returns Whether the symbol is visible from the given URI. */
	isVisible(raw: Symbol, uri: string | undefined): boolean {
		if (raw.isLocal) {
			return true
		}
		const symbol = StateProxy.dereference(raw)
		if (canResolveDirectly(symbol)) {
			return !!symbol.contributions.length || hasUsages(symbol.usages)
		}
		return !!getSymbolResolution(symbol, this.storage.resolveResourceLocation).selectVariant(uri)
	}

	/** @returns Whether the file symbol exists but is inaccessible from the given URI. */
	hasNoAccessToFileSymbol(symbol: Symbol | undefined, uri: string): boolean {
		return !!symbol && !this.isVisible(symbol, uri) && SymbolUtil.isFromFile(symbol)
	}
}
