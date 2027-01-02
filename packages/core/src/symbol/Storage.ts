import type { TextDocument } from 'vscode-languageserver-textdocument'
import { StateProxy } from '../common/StateProxy.js'
import { type DependencyExports, exportDependency } from './dependencyExports.js'
import type { SymbolAddition, SymbolContributionInput } from './Query.js'
import type { SymbolClearOptions, SymbolLocationEntry } from './Service.js'
import type {
	GlobalSymbol,
	GlobalSymbolTable,
	MutableGlobalMap,
	MutableGlobalSymbol,
	MutableSymbolTable,
	MutableSymbolUsages,
	Symbol,
	SymbolAccess,
	SymbolAccessList,
	SymbolContribution,
	SymbolLocation,
	SymbolLookupResult,
	SymbolMap,
	SymbolUsages,
	SymbolUsageType,
	UnlinkedSymbolMap,
	UnlinkedSymbolTable,
} from './Symbol.js'
import {
	createSymbolMap,
	importedId,
	isSharedSymbolCategory,
	lookupSymbolInTable,
	SharedSymbolCategories,
	SymbolPath,
	SymbolSourceType,
	SymbolTable,
	SymbolUsageTypes,
	SymbolVisibility,
} from './Symbol.js'
import { cloneMetadata } from './util/link.js'
import {
	appendUsage,
	getInternalMetadata,
	hasDetachedUsages,
	importLocation,
	refreshDetachedUsages,
	setInternalMetadata,
	storeUsages,
} from './util/location.js'
import { SymbolResolution } from './util/resolution.js'
import {
	bindSymbol,
	createLocation,
	forEachLocationOfSymbol,
	forEachSymbolInMap,
	getWriteTarget,
	hasUsages,
	isTrimmable,
	mergeMetadata,
	removeUsages,
	toUri,
} from './util/table.js'
import type { ResourceLocationResolver } from './util/visibility.js'

const resolutionCache = new WeakMap<GlobalSymbol, SymbolResolution>()

export function getSymbolResolution(
	raw: GlobalSymbol,
	resolveResourceLocation?: ResourceLocationResolver,
): SymbolResolution {
	const symbol = StateProxy.dereference(raw)
	const parent = symbol.parentSymbol
		? getSymbolResolution(symbol.parentSymbol, resolveResourceLocation)
		: undefined
	let resolution = resolutionCache.get(symbol)
	if (
		!resolution || resolution.parent !== parent
		|| resolution.resolveResourceLocation !== resolveResourceLocation
	) {
		resolution = new SymbolResolution(symbol, parent, resolveResourceLocation)
		resolutionCache.set(symbol, resolution)
	}
	return resolution
}

interface UriSymbolCache {
	uris: Map<string, Map<string, number>>
}

/**
 * Owns a global table, its contribution and usage indexes, and its trim candidates.
 */
export class SymbolStorage {
	readonly #table: MutableSymbolTable<MutableGlobalSymbol>
	readonly #contributionsByUri = new Map<string, Set<MutableGlobalSymbol>>()
	#sharedOwner?: SymbolStorage
	readonly #trimCandidates = new Set<string>()
	readonly #usagesByContributor = new Map<string | undefined, UriSymbolCache>()
	changedSymbols?: Set<GlobalSymbol>

	constructor(
		readonly global: GlobalSymbolTable = SymbolTable.create(),
		readonly resolveResourceLocation?: ResourceLocationResolver,
	) {
		if (Object.getPrototypeOf(global)) {
			throw new TypeError(
				'Use SymbolTable.create() to create a global symbol table.',
			)
		}
		this.#table = global as MutableSymbolTable<MutableGlobalSymbol>
		this.rebuildIndex()
	}

	/** @returns true if this storage owns the given symbol. */
	owns(symbol: Symbol): boolean {
		while (symbol.parentSymbol) {
			symbol = symbol.parentSymbol
		}
		return symbol.parentMap === this.global[symbol.category]
	}

	/**
	 * Look up a global symbol and its parent without checking visibility.
	 */
	lookup(category: string, path: readonly string[]): SymbolLookupResult<GlobalSymbol> {
		return lookupSymbolInTable(this.global, category, path)
	}

	/** Create or amend a global symbol. */
	enter(
		category: string,
		path: readonly string[],
		addition: SymbolAddition,
		doc: TextDocument | string,
		contributor?: string,
	): GlobalSymbol {
		if (this.#sharedOwner && isSharedSymbolCategory(category)) {
			return this.#sharedOwner.enter(category, path, addition, doc, contributor)
		}
		if ('data' in addition && addition.data !== undefined) {
			throw new Error('Use contribution to write global symbol metadata.')
		}
		const { map, parentSymbol, identifier } = getWriteTarget(this.#table, category, path)
		const existing = map[identifier]
		const symbol: MutableGlobalSymbol = existing ?? {
			category,
			identifier,
			path: [...path],
			parentMap: map,
			contributions: [],
			usages: {},
			...(parentSymbol ? { parentSymbol } : {}),
		}
		const prepared = addition.contribution
			? prepareContribution(symbol, addition.contribution, toUri(doc), contributor)
			: undefined
		const location: SymbolLocation | undefined = addition.usage
			&& createLocation(doc, addition.usage, contributor)
		const subcategory = addition.subcategory
		if (subcategory !== undefined && subcategory !== symbol.subcategory) {
			symbol.subcategory = subcategory
			if (!prepared) {
				resolutionCache.delete(symbol)
			}
		}
		if (!existing) {
			map[identifier] = symbol
			if (!location) {
				this.#trimCandidates.add(SymbolPath.toString(symbol))
			}
		}
		if (prepared) {
			const { index, next } = prepared
			const previous = symbol.contributions[index]
			if (previous) {
				symbol.contributions[index] = next
			} else {
				symbol.contributions.push(next)
			}
			if (previous?.origin.uri !== next.origin.uri) {
				if (previous) {
					this.#unindexContribution(symbol, previous.origin.uri)
				}
				this.indexContribution(symbol, next)
			}
			this.#invalidate(symbol)
			this.changedSymbols?.add(symbol)
		}
		if (location) {
			if (prepared) {
				setInternalMetadata(location, { contributionId: prepared.next.identifier })
			}
			this.#append(symbol, addition.usage?.type ?? 'reference', location)
			if (addition.usage?.node) {
				bindSymbol(addition.usage.node, symbol, location)
			}
		}
		return symbol
	}

	#append(symbol: MutableGlobalSymbol, type: SymbolUsageType, location: SymbolLocation): void {
		appendUsage(symbol.usages, type, location)
		this.indexLocation(symbol, location)
		if (type !== 'reference') {
			this.changedSymbols?.add(symbol)
		}
		if (resolutionCache.get(symbol)?.needsFallbackCheck(type, location)) {
			resolutionCache.delete(symbol)
		}
	}

	#invalidate(symbol: MutableGlobalSymbol, contributionsRemoved = false): void {
		if (contributionsRemoved || hasDetachedUsages(symbol)) {
			refreshDetachedUsages(symbol)
		}
		resolutionCache.delete(symbol)
	}

	clear(
		{ uri, contributor, predicate }: SymbolClearOptions,
		removedUsages?: Map<SymbolLocation, Symbol>,
	): void {
		const counts = new Map<string, number>()
		this.#forEachPath(uri, contributor, (count, key) => {
			counts.set(key, (counts.get(key) ?? 0) + count)
		})
		for (const [key, count] of counts) {
			const { category, path } = SymbolPath.fromString(key)
			const { symbol } = lookupSymbolInTable(this.#table, category, path)
			if (symbol) {
				this.#removeLocations(
					symbol,
					entry =>
						(uri === undefined || entry.location.uri === uri)
						&& (contributor === undefined || entry.location.contributor === contributor)
						&& (!predicate || predicate(entry)),
					predicate !== undefined,
					removedUsages,
					uri !== undefined && !predicate ? count : undefined,
				)
			}
		}
		if (!predicate) {
			this.#clearContributions(uri, contributor)
		}
		this.trim()
	}

	removeLocations(raw: GlobalSymbol, predicate: (entry: SymbolLocationEntry) => boolean): void {
		if (this.#sharedOwner && isSharedSymbolCategory(raw.category)) {
			this.#sharedOwner.removeLocations(raw, predicate)
			return
		}
		const { symbol } = lookupSymbolInTable(this.#table, raw.category, raw.path)
		if (!symbol || symbol !== StateProxy.dereference(raw)) {
			throw new Error('Cannot remove locations from a symbol outside this storage.')
		}
		this.#removeLocations(symbol, predicate, true)
	}

	#removeLocations(
		symbol: MutableGlobalSymbol,
		predicate: (entry: SymbolLocationEntry) => boolean,
		removeLinked: boolean,
		removedUsages?: Map<SymbolLocation, Symbol>,
		count?: number,
	): void {
		const { removed: removedLocations, onlyReferences } = removeUsages(
			symbol,
			predicate,
			removedUsages,
			count,
		)
		if (!removedLocations.length) {
			return
		}
		if (!onlyReferences) {
			this.changedSymbols?.add(symbol)
		}
		const removed = removeLinked ? new Set<string>() : undefined
		for (const location of removedLocations) {
			this.unindexLocation(symbol, location)
			const id = removed && getInternalMetadata(location)?.contributionId
			if (id !== undefined) {
				removed?.add(id)
			}
		}
		if (removed?.size) {
			// A predicate only removes a contribution with its last linked usage.
			for (const locations of Object.values(symbol.usages)) {
				for (const location of locations) {
					const id = getInternalMetadata(location)?.contributionId
					if (id !== undefined) {
						removed.delete(id)
					}
				}
			}
			if (removed.size) {
				this.#removeContributions(
					symbol,
					c => c.importedFrom === undefined && removed.has(c.identifier),
				)
			}
		}
		this.#trimCandidates.add(SymbolPath.toString(symbol))
		this.#invalidate(symbol)
	}

	/**
	 * Find the symbol paths of global symbols with at least one indexed usage matching all
	 * supplied filters.
	 *
	 * @param uri Limit matches to usages in this file. Omit to search all files.
	 * @param contributor Only include usages from this contributor. Defaults to all contributors.
	 * @returns A new set of distinct symbol paths serialized by {@link SymbolPath.toString}.
	 */
	getPaths(uri?: string, contributor?: string): Set<string> {
		const paths = new Set<string>()
		this.#forEachPath(uri, contributor, (_, path) => paths.add(path))
		return paths
	}

	#forEachPath(
		uri: string | undefined,
		contributor: string | undefined,
		visit: (count: number, path: string) => void,
	): void {
		const selected = this.#usagesByContributor.get(contributor)
		const caches = contributor === undefined
			? this.#usagesByContributor.values()
			: selected
			? [selected]
			: []
		for (const cache of caches) {
			for (const set of uri !== undefined ? [cache.uris.get(uri)] : cache.uris.values()) {
				set?.forEach(visit)
			}
		}
	}

	getContributedSymbols(uri: string): Iterable<GlobalSymbol> {
		return this.#contributionsByUri.get(uri) ?? []
	}

	private indexContribution(symbol: MutableGlobalSymbol, contribution: SymbolContribution): void {
		if (contribution.importedFrom !== undefined) {
			return
		}
		const { uri } = contribution.origin
		let set = this.#contributionsByUri.get(uri)
		if (!set) {
			this.#contributionsByUri.set(uri, set = new Set())
		}
		set.add(symbol)
	}

	#unindexContribution(symbol: MutableGlobalSymbol, uri: string): void {
		if (symbol.contributions.some(c => c.importedFrom === undefined && c.origin.uri === uri)) {
			return
		}
		const set = this.#contributionsByUri.get(uri)
		if (set && set.delete(symbol) && !set.size) {
			this.#contributionsByUri.delete(uri)
		}
	}

	#removeContributions(
		symbol: MutableGlobalSymbol,
		matches: (c: SymbolContribution) => boolean,
	): void {
		const removed: SymbolContribution[] = []
		const retained = symbol.contributions.filter(c => {
			if (!matches(c)) {
				return true
			}
			removed.push(c)
			return false
		})
		if (!removed.length) {
			return
		}
		symbol.contributions = retained
		this.changedSymbols?.add(symbol)
		for (const c of removed) {
			if (c.importedFrom === undefined) {
				this.#unindexContribution(symbol, c.origin.uri)
			}
		}
		this.#trimCandidates.add(SymbolPath.toString(symbol))
		this.#invalidate(symbol, true)
	}

	#clearContributions(uri?: string, contributor?: string): void {
		for (const key of uri === undefined ? this.#contributionsByUri.keys() : [uri]) {
			const set = this.#contributionsByUri.get(key)
			if (!set) {
				continue
			}
			for (const symbol of set) {
				const matches = (c: SymbolContribution) =>
					c.importedFrom === undefined && c.origin.uri === key
					&& (contributor === undefined || c.origin.contributor === contributor)
				this.#removeContributions(symbol, matches)
			}
		}
	}

	/** Remove unused candidates in #trimCandidates */
	trim(): void {
		const trimSymbol = (symbol: MutableGlobalSymbol | undefined): void => {
			if (symbol && isTrimmable(symbol)) {
				delete symbol.parentMap[symbol.identifier]
				this.#trimCandidates.delete(SymbolPath.toString(symbol))
				trimSymbol(symbol.parentSymbol)
			}
		}
		for (const key of this.#trimCandidates) {
			this.#trimCandidates.delete(key)
			const path = SymbolPath.fromString(key)
			trimSymbol(lookupSymbolInTable(this.#table, path.category, path.path).symbol)
		}
	}

	private rebuildIndex(): void {
		this.#usagesByContributor.clear()
		this.#contributionsByUri.clear()
		this.#trimCandidates.clear()
		for (const [category, map] of Object.entries(this.#table)) {
			if (this.#sharedOwner && isSharedSymbolCategory(category)) {
				continue
			}
			if (map) {
				forEachSymbolInMap(map, symbol => this.indexSymbol(symbol))
			}
		}
	}

	createView(uri: string, dependency?: string): SymbolStorage {
		const view = new SymbolStorage(undefined, this.resolveResourceLocation)
		for (const [category, source] of Object.entries(this.global)) {
			if (source) {
				const checksum = isSharedSymbolCategory(category) ? undefined : dependency
				const map = createViewMap(source, symbol => view.indexSymbol(symbol), checksum)
				view.#table[category] = map
			}
		}
		for (const symbol of this.getContributedSymbols(uri)) {
			view.lookup(symbol.category, symbol.path)
		}
		for (const key of this.getPaths(uri)) {
			const { category, path } = SymbolPath.fromString(key)
			view.lookup(category, path)
		}
		return view
	}

	createDependencyStorage(): SymbolStorage {
		const dependency = new SymbolStorage(undefined, this.resolveResourceLocation)
		dependency.#sharedOwner = this
		for (const category of SharedSymbolCategories) {
			const shared = this.#table[category] ??= createSymbolMap<MutableGlobalSymbol>()
			dependency.#table[category] = shared
		}
		return dependency
	}

	/** Capture the exportable portion of this table. */
	exportDependency(checksum: string): DependencyExports {
		return exportDependency(
			this.global,
			checksum,
			symbol => getSymbolResolution(symbol, this.resolveResourceLocation),
		)
	}

	/** Merge exported symbols from another storage into this one */
	importDependency(snapshot: DependencyExports): void {
		const merge = (
			category: string,
			source: UnlinkedSymbolMap,
			target: MutableGlobalMap,
			parent?: MutableGlobalSymbol,
		): void => {
			for (const [identifier, entry] of Object.entries(source)) {
				const symbol: MutableGlobalSymbol = target[identifier] ??= {
					category,
					identifier,
					path: parent ? [...parent.path, identifier] : [identifier],
					parentMap: target,
					parentSymbol: parent,
					contributions: [],
					usages: {},
				}
				symbol.subcategory ??= entry.subcategory
				if (symbol.contributions.some(c => c.importedFrom === snapshot.checksum)) {
					this.#removeImportedName(symbol, snapshot.checksum)
				}
				symbol.contributions.push(...cloneMetadata(entry.contributions))
				if (entry.contributions.length) {
					this.changedSymbols?.add(symbol)
				}
				this.#invalidate(symbol)
				for (const type of SymbolUsageTypes) {
					for (const stored of entry.usages[type] ?? []) {
						this.#append(symbol, type, importLocation(cloneMetadata(stored)))
					}
				}
				if (entry.members) {
					merge(
						category,
						entry.members,
						symbol.members ??= createSymbolMap<MutableGlobalSymbol>(),
						symbol,
					)
				}
			}
		}
		for (const [category, map] of Object.entries(snapshot.symbols)) {
			if (map && !isSharedSymbolCategory(category)) {
				merge(category, map, this.#table[category] ??= createSymbolMap<MutableGlobalSymbol>())
			}
		}
		this.trim()
	}

	/** Return the project usages of a foreign imported symbol */
	getImportedUsageContainer(symbol: Symbol, uri: string): SymbolUsages | undefined {
		if (symbol.isLocal || this.owns(symbol)) {
			return undefined
		}
		const { resolveResourceLocation } = this
		const sourceResolution = getSymbolResolution(symbol, resolveResourceLocation)
		const source = sourceResolution.selectVariant(uri)
		if (
			!source || (source.access.visibility !== SymbolVisibility.Public
				&& source.access.visibility !== SymbolVisibility.Protected)
		) {
			return undefined
		}
		const imported = this.lookup(symbol.category, symbol.path).symbol
		if (!imported || imported === symbol) {
			return undefined
		}
		const contribution = source.contribution
		let origin = contribution?.origin
		if (!origin) {
			const view = sourceResolution.getView(source)
			origin = view.definition?.[0] ?? view.implementation?.[0]
		}
		if (!origin) {
			return undefined
		}
		const candidate = imported.contributions.find(c =>
			c.importedFrom !== undefined && c.origin.uri === origin.uri
			&& c.origin.contributor === origin.contributor
			&& c.identifier === (contribution?.importedFrom !== undefined
					? contribution.identifier
					: importedId(c.importedFrom, contribution?.identifier, source.access.visibility))
		)
		if (!candidate) {
			return undefined
		}
		const resolution = getSymbolResolution(imported, resolveResourceLocation)
		const variant = resolution.getVariantsByContributionId(candidate.identifier).find(v =>
			v.access.visibility === source.access.visibility
		)
		return variant && resolution.getView(variant)
	}

	#removeImportedName(symbol: MutableGlobalSymbol, checksum?: string): void {
		const matches = (source?: string) =>
			source !== undefined && (checksum === undefined || source === checksum)
		this.#removeLocations(
			symbol,
			({ location }) => matches(getInternalMetadata(location)?.importedFrom),
			false,
		)
		this.#removeContributions(symbol, c => matches(c.importedFrom))
	}

	removeDependencySymbols(checksum?: string, shouldTrim = true): void {
		for (const [category, map] of Object.entries(this.#table)) {
			if (map && !isSharedSymbolCategory(category)) {
				forEachSymbolInMap(map, symbol => this.#removeImportedName(symbol, checksum))
			}
		}
		if (shouldTrim) {
			this.trim()
		}
	}

	/** @returns An unlinked table that does not contain symbols from dependencies (for caching) */
	getProjectSymbols(isDependency: (uri: string) => boolean): UnlinkedSymbolTable {
		const copyMap = (map: SymbolMap<GlobalSymbol>): UnlinkedSymbolMap | undefined => {
			let result: UnlinkedSymbolMap | undefined
			for (const [name, symbol] of Object.entries(map)) {
				const contributions = symbol.contributions.filter(c =>
					c.importedFrom === undefined && !isDependency(c.origin.uri)
				)
				const usages: MutableSymbolUsages = {}
				for (const type of SymbolUsageTypes) {
					const locations = symbol.usages[type]?.filter(l =>
						getInternalMetadata(l)?.importedFrom === undefined && !isDependency(l.uri)
					)
					if (locations?.length) {
						usages[type] = locations
					}
				}
				const members = symbol.members && copyMap(symbol.members)
				if (contributions.length || hasUsages(usages) || members) {
					result ??= Object.create(null) as UnlinkedSymbolMap
					result[name] = {
						subcategory: symbol.subcategory,
						contributions,
						usages: storeUsages(usages),
						members,
					}
				}
			}
			return result
		}
		const result: UnlinkedSymbolTable = Object.create(null)
		for (const [category, map] of Object.entries(this.global)) {
			if (map) {
				result[category] = copyMap(map)
			}
		}
		return result
	}

	private indexLocation(symbol: Symbol, location: SymbolLocation): void {
		let cache = this.#usagesByContributor.get(location.contributor)
		if (!cache) {
			this.#usagesByContributor.set(location.contributor, cache = { uris: new Map() })
		}
		let paths = cache.uris.get(location.uri)
		if (!paths) {
			cache.uris.set(location.uri, paths = new Map())
		}
		const path = SymbolPath.toString(symbol)
		paths.set(path, (paths.get(path) ?? 0) + 1)
		this.#trimCandidates.delete(path)
	}

	private unindexLocation(symbol: Symbol, location: SymbolLocation): void {
		const cache = this.#usagesByContributor.get(location.contributor)
		const paths = cache?.uris.get(location.uri)
		const path = SymbolPath.toString(symbol)
		const count = paths?.get(path)
		if (count === undefined) {
			return
		}
		if (count > 1) {
			paths!.set(path, count - 1)
		} else {
			paths!.delete(path)
			if (!paths!.size) {
				cache!.uris.delete(location.uri)
				if (!cache!.uris.size) {
					this.#usagesByContributor.delete(location.contributor)
				}
			}
		}
	}

	private indexSymbol(symbol: MutableGlobalSymbol): void {
		this.#invalidate(symbol)
		for (const contribution of symbol.contributions) {
			this.indexContribution(symbol, contribution)
		}
		this.#trimCandidates.add(SymbolPath.toString(symbol))
		forEachLocationOfSymbol(symbol, ({ location }) => {
			this.indexLocation(symbol, location)
		})
	}
}

function normalizeAccess(access: SymbolAccessList): SymbolAccessList {
	const copy = cloneMetadata(access)
	if (copy.length === 1) {
		return copy
	}
	const result: [SymbolAccess, ...SymbolAccess[]] = [copy[0]]
	for (let i = 1; i < copy.length; i++) {
		const policy = copy[i]
		const previous = result.find(a => a.visibility === policy.visibility)
		if (!previous) {
			result.push(policy)
		} else if (previous.visibleWithin && policy.visibleWithin) {
			previous.visibleWithin = [...previous.visibleWithin, ...policy.visibleWithin]
		}
	}
	return result
}

function prepareContribution(
	symbol: GlobalSymbol,
	input: SymbolContributionInput,
	uri: string,
	contributor?: string,
): { index: number; next: SymbolContribution } {
	const source = input.sourceType ?? (contributor?.startsWith('symbol_registrar/')
		? SymbolSourceType.Builtin
		: SymbolSourceType.Regular)
	const identifier = input.identifier ?? JSON.stringify([source, uri, contributor])
	const index = symbol.contributions.findIndex(c => c.identifier === identifier)
	const existing = symbol.contributions[index]
	const next = {
		...existing,
		identifier,
		source: input.sourceType ?? existing?.source ?? source,
		access: input.access
			? normalizeAccess(input.access)
			: existing?.access ?? [{ visibility: SymbolVisibility.Public }],
		...('overrideLevel' in input ? { overrideLevel: input.overrideLevel } : {}),
		origin: input.origin ? { ...input.origin } : existing?.origin ?? { uri, contributor },
	} satisfies SymbolContribution
	mergeMetadata(next, input)
	return { index, next }
}

function limitToDependency(map: MutableGlobalMap, checksum: string): void {
	for (const symbol of Object.values(map)) {
		symbol.contributions = symbol.contributions.filter(c => c.importedFrom === checksum)
		if (!symbol.contributions.length) {
			delete map[symbol.identifier]
			continue
		}
		removeUsages(
			symbol,
			({ location }) => getInternalMetadata(location)?.importedFrom !== checksum,
		)
		if (symbol.members) {
			limitToDependency(symbol.members, checksum)
		}
	}
}

function createViewMap(
	source: SymbolMap<GlobalSymbol>,
	indexSymbol: (symbol: MutableGlobalSymbol) => void,
	checksum?: string,
): MutableGlobalMap {
	const includes = (key: string | symbol) =>
		typeof key === 'string' && Object.hasOwn(source, key)
		&& (checksum === undefined
			|| source[key].contributions.some(c => c.importedFrom === checksum))
	const deleted = new Set<string | symbol>()
	const map: MutableGlobalMap = new Proxy<MutableGlobalMap>(
		createSymbolMap<MutableGlobalSymbol>(),
		{
			get(target, key, receiver) {
				if (
					typeof key !== 'string' || Object.hasOwn(target, key) || deleted.has(key)
					|| !includes(key)
				) {
					return Reflect.get(target, key, receiver)
				}
				const copied = SymbolTable.copyForView(source[key]) as MutableGlobalMap
				if (checksum !== undefined) {
					limitToDependency(copied, checksum)
				}
				const symbol = target[key] = copied[key]
				symbol.parentMap = map
				forEachSymbolInMap(copied, indexSymbol)
				return symbol
			},
			set: (target, key, value) => Reflect.set(target, key, value),
			has: (target, key) => Reflect.has(target, key) || !deleted.has(key) && includes(key),
			ownKeys: target => [
				...new Set([
					...Reflect.ownKeys(source).filter(key => !deleted.has(key) && includes(key)),
					...Reflect.ownKeys(target),
				]),
			],
			getOwnPropertyDescriptor(target, key) {
				const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
				if (descriptor || deleted.has(key) || !includes(key)) {
					return descriptor
				}
				return {
					configurable: true,
					enumerable: true,
					get: () => Reflect.get(map, key),
					set: (value: unknown) => {
						Reflect.set(map, key, value)
					},
				}
			},
			deleteProperty(target, key) {
				deleted.add(key)
				return Reflect.deleteProperty(target, key)
			},
		},
	)
	return map
}
