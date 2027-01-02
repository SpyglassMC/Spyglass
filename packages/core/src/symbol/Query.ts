import type { TextDocument } from 'vscode-languageserver-textdocument'
import type { AstNode } from '../node/index.js'
import type { RangeLike } from '../source/index.js'
import { enterLocalSymbol, LocalSymbol } from './local.js'
import type { SymbolService, SymbolTableTarget } from './Service.js'
import type {
	MutableSymbolMap,
	Symbol,
	SymbolAccessList,
	SymbolContribution,
	SymbolLocation,
	SymbolMap,
	SymbolMetadata,
	SymbolUsageMetadata,
	SymbolUsageType,
	SymbolView,
} from './Symbol.js'
import {
	createSymbolMap,
	lookupSymbolInTable,
	SymbolSourceType,
	SymbolVisibility,
} from './Symbol.js'
import { canonicalContribution, SymbolUtil } from './util.js'

export type SymbolQueryScope = SymbolTableTarget | { kind: 'lexical'; node: AstNode }

export interface SymbolDeclaration {
	node: AstNode
	access?: SymbolAccessList
	overrideLevel?: number
	desc?: string
	deprecated?: boolean
	data?: unknown
}

export interface SymbolContributionInput extends SymbolMetadata {
	/** Omit to identify the contribution by source, document and contributor. */
	identifier?: string
	/** Replaces all policies if exists. */
	access?: SymbolAccessList
	overrideLevel?: number
	origin?: SymbolContribution['origin']
	sourceType?: SymbolSourceType
}

export interface SymbolAddition {
	/** Omit to preserve the symbol's current subcategory. */
	subcategory?: string
	/**
	 * For global symbols, create or update a contribution. Omit to resolve usage ownership dynamically.
	 * Local symbols merge metadata into their single contribution.
	 */
	contribution?: SymbolContributionInput
	usage?: SymbolAdditionUsage
}

export type SymbolAdditionUsage = SymbolAdditionUsageWithRange | SymbolAdditionUsageWithNode
interface SymbolAdditionUsageBase extends SymbolUsageMetadata {
	/**
	 * The type of this usage.
	 */
	type?: SymbolUsageType
	/**
	 * @see {@link SymbolLocation.fullRange}
	 */
	fullRange?: RangeLike
}
interface SymbolAdditionUsageWithRange extends SymbolAdditionUsageBase {
	/**
	 * The range of this symbol usage. It should contain exactly the symbol identifier itself, with no
	 * whitespaces whatsoever included.
	 *
	 * Prefer `node` when available. The range defaults to `[0, 0)`.
	 * @see {@link SymbolLocation.create} for how the document affects stored ranges.
	 */
	range?: RangeLike
	node?: undefined
}

export interface SymbolAdditionUsageWithNode extends SymbolAdditionUsageBase {
	/**
	 * The node associated with this symbol usage. It should contain exactly the symbol identifier itself, with no
	 * wrapper nodes whatsoever included.
	 *
	 * Supplying a node binds `node.symbol` even when its range cannot be recorded.
	 * @see {@link SymbolLocation.create} for how the document affects stored ranges.
	 */
	node?: AstNode
	range?: undefined
}
export namespace SymbolAdditionUsageWithNode {
	/* istanbul ignore next */
	export function is(
		usage: SymbolAdditionUsage | undefined,
	): usage is SymbolAdditionUsageWithNode {
		return !!usage?.node
	}
}

type QueryCallback<S extends SymbolView | undefined = SymbolView | undefined> = (
	this: SymbolQuery,
	symbol: S,
	query: SymbolQuery,
) => unknown
type QueryMemberCallback = (this: void, query: SymbolQuery) => unknown

/* istanbul ignore next */
/**
 * A handle for interacting with a specific symbol within a given context.
 *
 * Holds a reference to the {@link SymbolService} that created it.
 */
export class SymbolQuery {
	path: readonly string[]
	#category: string
	#scope: SymbolQueryScope
	#hasTriggeredIf = false
	readonly #doc: TextDocument | string
	readonly #currentContributor: string | undefined

	constructor(
		readonly service: SymbolService,
		scope: SymbolQueryScope,
		doc: TextDocument | string,
		category: string,
		path: readonly string[],
		contributor: string | undefined,
	) {
		if (scope.kind === 'local' && Object.getPrototypeOf(scope.table)) {
			throw new TypeError('Use LocalSymbol.createTable() to create a local symbol table.')
		}
		this.#scope = scope
		this.#category = category
		this.path = path
		this.#doc = doc
		this.#currentContributor = contributor
	}

	/** The category of the queried symbol */
	get category(): string {
		return this.#category
	}

	/** The URI of the document from which the query is made */
	get #uri(): string {
		return SymbolUtil.toUri(this.#doc)
	}

	/** The symbol table in which the queried symbol is looked up or created */
	get #target(): SymbolTableTarget {
		if (this.#scope.kind !== 'lexical') {
			return this.#scope
		}
		if (this.path.length) {
			for (const table of LocalSymbol.getLocalsToRoot(this.#scope.node)) {
				if (table[this.category]?.[this.path[0]]) {
					return { kind: 'local', table }
				}
			}
		}
		return { kind: 'global' }
	}

	/** The symbol at the queried path, regardless of visibility*/
	get #rawSymbol(): Symbol | undefined {
		const target = this.#target
		return target.kind === 'local'
			? lookupSymbolInTable(target.table, this.category, this.path).symbol
			: this.service.storage.lookup(this.category, this.path).symbol
	}

	/** The entire symbol at the queried path if it is visible from the query's context*/
	get symbol(): Symbol | undefined {
		const raw = this.#rawSymbol
		return raw && this.service.isVisible(raw, this.#uri) ? raw : undefined
	}

	heyGimmeDaSymbol() {
		return this.symbol
	}

	/** The symbol's view from this query's context */
	get symbolView(): SymbolView | undefined {
		return this.service.resolve(this.#rawSymbol, this.#uri)
	}

	get #candidates(): SymbolMap {
		if (this.path.length) {
			return this.symbol?.members ?? createSymbolMap()
		}
		const table = this.#scope.kind === 'local' ? this.#scope.table : this.service.storage.global
		const base = table[this.category] ?? createSymbolMap()
		if (this.#scope.kind !== 'lexical') {
			return base
		}
		let result: MutableSymbolMap<Symbol> | undefined
		for (const local of [...LocalSymbol.getLocalsToRoot(this.#scope.node)].reverse()) {
			const members = local[this.category]
			if (members) {
				result ??= Object.assign(createSymbolMap(), base)
				Object.assign(result, members)
			}
		}
		return result ?? base
	}

	/**
	 * @returns Member symbols visible from the query's context, keyed by identifier.
	 */
	get visibleMembers(): SymbolMap {
		return this.service.filterVisibleSymbolsInMap(this.#uri, this.#candidates)
	}

	/**
	 * The contextual views of {@link visibleMembers}, keyed by identifier.
	 */
	get visibleMemberViews(): Record<string, SymbolView> {
		const result: Record<string, SymbolView> = Object.create(null)
		this.forEachVisibleMemberView((key, view) => {
			result[key] = view
		})
		return result
	}

	/** Visit visible members in key's order. Return `false` from the callback to stop early. */
	forEachVisibleMemberView(
		fn: (this: void, identifier: string, view: SymbolView) => boolean | void,
	): this {
		const candidates = this.#candidates
		const uri = this.#uri
		// TODO: resolve() called repeatedly for each candidate with the same uri
		// should be optimized to avoid reapting some of its work
		// which should help improve performance for the completer
		for (const key in candidates) {
			const view = this.service.resolve(candidates[key], uri)
			if (view && fn(key, view) === false) {
				break
			}
		}
		return this
	}

	/**
	 * @returns the data of the target symbol from the query's context.
	 * Returns `undefined` if the symbol does not exist or the data does not match the predicate.
	 */
	getData<T>(predicate: (this: void, value: unknown) => value is T): T | undefined {
		const data = this.symbolView?.data
		return predicate(data) ? data : undefined
	}

	with(fn: QueryMemberCallback): this {
		fn(this)
		return this
	}

	if(
		predicate: (this: void, symbol: SymbolView | undefined) => symbol is undefined,
		fn: QueryCallback<undefined>,
	): this
	if(
		predicate: (this: void, symbol: SymbolView | undefined) => symbol is SymbolView,
		fn: QueryCallback<SymbolView>,
	): this
	if(predicate: QueryCallback, fn: QueryCallback): this
	if(predicate: QueryCallback, fn: QueryCallback<any>): this {
		const view = this.symbolView
		if (predicate.call(this, view, this)) {
			fn.call(this, view, this)
			this.#hasTriggeredIf = true
		}
		return this
	}

	/**
	 * Calls `fn` if the queried symbol does not exist.
	 */
	ifUnknown(fn: QueryCallback<undefined>): this {
		return this.if((s) => s === undefined, fn as QueryCallback)
	}

	/**
	 * Calls `fn` if the queried symbol exists (i.e. has any of declarations/definitions/implementations/references/typeDefinitions).
	 */
	ifKnown(fn: QueryCallback<SymbolView>): this {
		return this.if((s) => s !== undefined, fn as QueryCallback)
	}

	/**
	 * Calls `fn` if the queried symbol has declarations, definitions, or implementations.
	 */
	ifDeclared(fn: QueryCallback<SymbolView>): this {
		return this.if((s): s is SymbolView => SymbolUtil.isDeclared(s), fn)
	}

	/**
	 * Calls `fn` if the queried symbol has definitions, or both declarations and implementations.
	 */
	ifDefined(fn: QueryCallback<SymbolView>): this {
		return this.if(SymbolUtil.isDefined, fn)
	}

	/**
	 * Calls `fn` if the queried symbol has implementations or definitions.
	 */
	ifImplemented(fn: QueryCallback<SymbolView>): this {
		return this.if(SymbolUtil.isImplemented, fn)
	}

	/**
	 * Calls `fn` if the queried symbol has references.
	 */
	ifReferenced(fn: QueryCallback<SymbolView>): this {
		return this.if(SymbolUtil.isReferenced, fn)
	}

	/**
	 * Calls `fn` if the queried symbol has type definitions.
	 */
	ifTypeDefined(fn: QueryCallback<SymbolView>): this {
		return this.if(SymbolUtil.isTypeDefined, fn)
	}

	/**
	 * Calls `fn` if none of the former `if` conditions are met.
	 */
	else(fn: QueryCallback): this {
		if (!this.#hasTriggeredIf) {
			fn.call(this, this.symbolView, this)
		}
		return this
	}

	/**
	 * Enters the target symbol if none of the former `if` conditions are met.
	 */
	elseEnter(symbol: SymbolAddition): this {
		return this.else(() => this.enter(symbol))
	}

	/**
	 * Resolves the queried symbol if it is an alias and if none of the former `if` conditions are met.
	 *
	 * @throws If the current symbol points to an non-existent symbol.
	 */
	elseResolveAlias(): this {
		return this.else(() => this.resolveAlias())
	}

	/**
	 * Create or update the symbol and bind the supplied usage node to it.
	 *
	 * @throws If the path is empty or the parent is missing.
	 */
	enter(addition: SymbolAddition): this {
		this.service.runOrDefer(() => this.#enter(addition))
		return this
	}

	#enter(addition: SymbolAddition): void {
		const target = this.#target
		if (target.kind === 'local') {
			enterLocalSymbol(
				target.table,
				this.category,
				this.path,
				addition,
				this.#doc,
				this.#currentContributor,
			)
		} else {
			this.service.storage.enter(
				this.category,
				this.path,
				addition,
				this.#doc,
				this.#currentContributor,
			)
		}
	}

	declare({ node, access, ...metadata }: SymbolDeclaration): this {
		return this.enter({
			contribution: {
				identifier: JSON.stringify([
					'doc',
					this.#uri,
					this.#currentContributor,
					node.range.start,
				]),
				...metadata,
				sourceType: SymbolSourceType.Explicit,
				access: access ?? [{ visibility: SymbolVisibility.Public }],
			},
			usage: { type: 'declaration', node },
		})
	}

	/**
	 * Replaces the data returned by {@link SymbolUtil.getCanonicalData} while preserving
	 * its owner. Does nothing if the symbol has no visible public contribution.
	 */
	amendCanonicalData(data: unknown): this {
		this.service.runOrDefer(() => {
			const contribution = canonicalContribution(this.symbol)
			if (contribution) {
				this.#enter({ contribution: { identifier: contribution.identifier, data } })
			}
		})
		return this
	}

	/**
	 * Amends the queried symbol if the queried symbol exists
	 * (i.e. has any of declarations/definitions/implementations/references/typeDefinitions) and is visible at the current scope.
	 *
	 * This is equivalent to calling
	 * ```typescript
	 * query.ifKnown(function () {
	 * 	this.enter(symbol)
	 * })
	 * ```
	 *
	 * Therefore, if the symbol is successfully amended, `elseX` methods afterwards will **not** be executed.
	 */
	amend(symbol: SymbolAddition): this {
		return this.ifKnown(() => this.enter(symbol))
	}

	/**
	 * Resolves this symbol if it exists and is an alias.
	 *
	 * @throws If the current symbol points to an non-existent symbol. The state of this object will not be changed
	 * after the error is thrown.
	 */
	resolveAlias(): this {
		const symbol = this.symbol
		if (symbol) {
			const result = this.service.resolveAlias(symbol, this.#uri)
			if (!result) {
				throw new Error('Cannot resolve alias.')
			}
			if (result === symbol) {
				return this
			}
			this.#scope = { kind: 'global' }
			this.path = result.path
			this.#category = result.category
		}
		return this
	}

	/**
	 * Creates a query for a member of the current symbol and passes it to the callback.
	 * The member query inherits the current document context unless another document is provided.
	 * The member does not need to exist.
	 *
	 * @param identifier The member's identifier.
	 * @param fn The callback that receives the member query.
	 * @returns The current query.
	 * @throws If the current path is not empty and the parent symbol does not exist or is not visible.
	 */
	member(identifier: string, fn: QueryMemberCallback): this
	member(doc: TextDocument | string, identifier: string, fn: QueryMemberCallback): this
	member(): this {
		let doc: TextDocument | string
		let identifier: string
		let fn: QueryMemberCallback
		if (arguments.length === 2) {
			doc = this.#doc
			identifier = arguments[0]
			fn = arguments[1]
		} else {
			doc = arguments[0]
			identifier = arguments[1]
			fn = arguments[2]
		}
		if (this.path.length && this.symbol === undefined) {
			throw new Error(
				`Tried to query member symbol “${identifier}” from an undefined symbol (path “${
					this.path.join('.')
				}”)`,
			)
		}
		const memberDoc = doc === this.#uri ? this.#doc : doc
		fn(
			new SymbolQuery(
				this.service,
				this.#scope,
				memberDoc,
				this.category,
				[...this.path, identifier],
				this.#currentContributor,
			),
		)
		return this
	}

	/**
	 * Do something with this query on each value in a given iterable. The query itself will be included
	 * in the callback function as the second parameter.
	 */
	onEach<T>(values: Iterable<T>, fn: (this: this, value: T, query: this) => unknown): this {
		for (const value of values) {
			fn.call(this, value, this)
		}
		return this
	}

	/** Do something with each visible member of the current symbol. */
	forEachVisibleMember(fn: (this: void, identifier: string, query: SymbolQuery) => unknown): this {
		for (const identifier in this.visibleMembers) {
			this.member(identifier, query => fn(identifier, query))
		}
		return this
	}

	get representation() {
		return `${this.category}.${this.path.join('/')}`
	}
}
