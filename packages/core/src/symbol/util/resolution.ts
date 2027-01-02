import type { DeepReadonly, ResourceLocation } from '../../common/index.js'
import type {
	GlobalSymbol,
	MutableSymbolUsages,
	Symbol,
	SymbolContribution,
	SymbolLocation,
	SymbolMetadata,
	SymbolUsages,
	SymbolUsageType,
	SymbolView,
} from '../Symbol.js'
import { isSharedSymbolCategory, SymbolSourceType, SymbolVisibility } from '../Symbol.js'
import { appendUsage, getInternalMetadata, hasDetachedUsages } from './location.js'
import { hasUsages } from './table.js'
import { matchesVisibility, type ResourceLocationResolver } from './visibility.js'

type AccessPolicy = SymbolContribution['access'][number]

interface MutableSymbolVariant {
	access: AccessPolicy
	contribution?: SymbolContribution
}

/** An access policy and its winning contribution, if any. Implicit variants have no contribution. */
export type SymbolVariant = Readonly<MutableSymbolVariant>

interface VariantState {
	usages: MutableSymbolUsages
	view?: SymbolView
}

/**
 * Prefer private, protected, internal, then public variants. Higher override levels win ties.
 * For internal and public variants, prefer the current project over dependencies,
 * then explicit declarations over regular contributions and builtins, in that order.
 * @returns A negative value if `a` wins, a positive value if `b` wins, or zero for a tie.
 */
function compareVariants(a: SymbolVariant, b: SymbolVariant): number {
	return a.access.visibility - b.access.visibility
		|| (b.contribution?.overrideLevel ?? 0) - (a.contribution?.overrideLevel ?? 0)
		|| (a.access.visibility >= SymbolVisibility.Internal && a.contribution && b.contribution
			? Number(a.contribution.importedFrom !== undefined)
					- Number(b.contribution.importedFrom !== undefined)
				|| a.contribution.source - b.contribution.source
			: 0)
}

/** Whether the symbol and its ancestors allow direct access without selecting a variant. */
export function canResolveDirectly(symbol: GlobalSymbol): boolean {
	let current: GlobalSymbol = symbol
	while (true) {
		const list = current.contributions
		if (
			hasDetachedUsages(current) || list.length > 1
			|| (list.length === 1 && (list[0].access.length !== 1
				|| list[0].access[0].visibility !== SymbolVisibility.Public))
		) {
			return false
		}
		if (current !== symbol && !list.length && !hasUsages(current.usages)) {
			return false
		}
		if (!current.parentSymbol) {
			return true
		}
		current = current.parentSymbol
	}
}

export function createSymbolView(
	symbol: Symbol,
	metadata: DeepReadonly<SymbolMetadata> | undefined,
	usages: SymbolUsages,
): SymbolView {
	return {
		symbol,
		category: symbol.category,
		path: symbol.path,
		identifier: symbol.identifier,
		subcategory: symbol.subcategory,
		relations: metadata?.relations,
		desc: metadata?.desc,
		data: metadata?.data,
		deprecated: metadata?.deprecated,
		declaration: usages.declaration,
		definition: usages.definition,
		implementation: usages.implementation,
		reference: usages.reference,
		typeDefinition: usages.typeDefinition,
	}
}

export class SymbolResolution {
	private readonly restrictedVariants: SymbolVariant[] = []
	private readonly variantsByContributionId = new Map<string, SymbolVariant[]>()
	private readonly explicitVariants = new Set<SymbolVariant>()
	private readonly indexedUsageCounts: Partial<Record<SymbolUsageType, number>> = {}
	private limitedVisibility?: boolean
	private fallbacksChecked = false
	private readonly canShareUsages: boolean
	private variantStates?: Map<SymbolVariant, VariantState>
	private publicCandidate?: MutableSymbolVariant
	private internalCandidate?: MutableSymbolVariant
	private unresolvedVariant?: SymbolVariant

	constructor(
		private readonly symbol: GlobalSymbol,
		readonly parent: SymbolResolution | undefined,
		readonly resolveResourceLocation: ResourceLocationResolver | undefined,
	) {
		const publicOnly = isSharedSymbolCategory(symbol.category)
		let skippedAccess = false
		for (const contribution of symbol.contributions) {
			const targets: SymbolVariant[] = []
			for (const access of contribution.access) {
				if (publicOnly && access.visibility !== SymbolVisibility.Public) {
					skippedAccess = true
					continue
				}
				const variant = this.registerVariant(access, contribution)
				targets.push(variant)
				if (
					contribution.source === SymbolSourceType.Explicit
					&& contribution.importedFrom === undefined
				) {
					this.explicitVariants.add(variant)
				}
			}
			this.variantsByContributionId.set(contribution.identifier, targets)
		}
		this.restrictedVariants.sort(compareVariants)
		this.canShareUsages = !hasDetachedUsages(symbol) && !parent?.hasLimitedVisibility
			&& !this.restrictedVariants.length
			&& !(this.internalCandidate && this.publicCandidate)
			&& !skippedAccess
	}

	get publicContribution(): SymbolContribution | undefined {
		return this.publicCandidate?.contribution
	}

	/** The public variant, including one implied by a definition or implementation. */
	get publicVariant(): SymbolVariant | undefined {
		if (!this.fallbacksChecked && !this.internalCandidate && !this.publicCandidate) {
			const { definition, implementation, reference } = this.symbol.usages
			const checked = new Set<string>()
			const needsImplicitPublicVariant = (l: SymbolLocation) =>
				this.needsImplicitPublicVariant(l, checked)
			if (
				definition?.some(needsImplicitPublicVariant)
				|| implementation?.some(needsImplicitPublicVariant)
			) {
				this.publicCandidate = { access: { visibility: SymbolVisibility.Public } }
			} else if (
				!this.restrictedVariants.length
				&& reference?.some(l => !getInternalMetadata(l) && this.isParentVisible(l.uri))
			) {
				this.unresolvedVariant = {
					access: { visibility: SymbolVisibility.Public },
				}
			}
			this.fallbacksChecked = true
		}
		return this.publicCandidate
	}

	/** Whether the symbol or one of its ancestors can be invisible to a reader. */
	private get hasLimitedVisibility(): boolean {
		return this.limitedVisibility ??= !!this.parent?.hasLimitedVisibility
			|| !(this.internalCandidate || this.publicVariant || this.unresolvedVariant)
	}

	private registerVariant(access: AccessPolicy, contribution: SymbolContribution): SymbolVariant {
		const candidate = { access, contribution }
		if (access.visibility < SymbolVisibility.Internal) {
			this.restrictedVariants.push(candidate)
			return candidate
		}
		const isPublic = access.visibility === SymbolVisibility.Public
		const existing = isPublic ? this.publicCandidate : this.internalCandidate
		if (!existing) {
			if (isPublic) {
				this.publicCandidate = candidate
			} else {
				this.internalCandidate = candidate
			}
			return candidate
		}
		// Keep the shared variant so earlier contribution IDs still point to the winner.
		if (compareVariants(candidate, existing) < 0) {
			existing.access = access
			existing.contribution = contribution
		}
		return existing
	}

	private isParentVisible(uri: string | undefined): boolean {
		return !this.parent?.hasLimitedVisibility || !!this.parent.selectVariant(uri)
	}

	/** Whether a definition or implementation needs a public variant of its own. */
	private needsImplicitPublicVariant(location: SymbolLocation, checked?: Set<string>): boolean {
		if (getInternalMetadata(location)) {
			return false
		}
		if ((location.fromFile && this.explicitVariants.size) || checked?.has(location.uri)) {
			return false
		}
		checked?.add(location.uri)
		return this.isParentVisible(location.uri) && !this.matchRestrictedVariant(location.uri)
	}

	private matchRestrictedVariant(uri: string | undefined): SymbolVariant | undefined {
		if (!uri) {
			return undefined
		}
		let location: ResourceLocation | undefined
		let resolved = false
		for (const variant of this.restrictedVariants) {
			const rules = variant.access.visibleWithin
			if (!rules?.length) {
				continue
			}
			if (
				!resolved && rules.some(rule => rule.namespace !== undefined || rule.path !== undefined)
			) {
				location = this.resolveResourceLocation?.(uri)
				resolved = true
			}
			if (matchesVisibility(rules, uri, location)) {
				return variant
			}
		}
		return undefined
	}

	needsFallbackCheck(type: SymbolUsageType, location: SymbolLocation): boolean {
		if (!this.fallbacksChecked || this.publicCandidate || this.internalCandidate) {
			return false
		}
		if (type === 'reference') {
			return !this.unresolvedVariant && !this.restrictedVariants.length
				&& this.isParentVisible(location.uri)
		}
		return (type === 'definition' || type === 'implementation')
			&& this.needsImplicitPublicVariant(location)
	}

	getVariantsByContributionId(id: string): readonly SymbolVariant[] {
		return this.variantsByContributionId.get(id) ?? []
	}

	/** The variant visible to a reader at this URI, if any. */
	selectVariant(uri: string | undefined): SymbolVariant | undefined {
		if (!this.isParentVisible(uri)) {
			return undefined
		}
		return this.matchRestrictedVariant(uri) ?? this.internalCandidate ?? this.publicVariant
			?? this.unresolvedVariant
	}

	/**
	 * Visit the variants that own this usage. A physical file can serve several explicit variants.
	 * Resolve ordinary usages from their own URI, independently of the reader.
	 */
	forEachUsageVariant(
		location: SymbolLocation,
		append: (variant: SymbolVariant) => void,
		selected?: Map<string, SymbolVariant | undefined>,
	): void {
		const source = getInternalMetadata(location)
		if (source) {
			const ids = source.contributionId === undefined
				? source.importedTargets
				: [source.contributionId]
			if (ids) {
				for (const id of ids) {
					for (const variant of this.variantsByContributionId.get(id) ?? []) {
						append(variant)
					}
				}
			} else if (this.publicCandidate) {
				append(this.publicCandidate)
			}
		} else if (location.fromFile && this.explicitVariants.size) {
			for (const variant of this.explicitVariants) {
				append(variant)
			}
		} else {
			let target: SymbolVariant | undefined
			if (selected?.has(location.uri)) {
				target = selected.get(location.uri)
			} else {
				target = this.selectVariant(location.uri)
				selected?.set(location.uri, target)
			}
			if (target) {
				append(target)
			}
		}
	}

	private getVariantState(variant: SymbolVariant): VariantState {
		const states = this.variantStates ??= new Map()
		let state = states.get(variant)
		if (!state) {
			state = { usages: {} }
			states.set(variant, state)
		}
		return state
	}

	private getUsageLocations(
		state: VariantState,
		type: SymbolUsageType,
	): SymbolUsages[SymbolUsageType] {
		const list = this.symbol.usages[type]
		if (!list?.length) {
			return list
		}
		let offset = this.indexedUsageCounts[type] ?? 0
		if (offset === list.length) {
			return state.usages[type]
		}
		const selected = list.length - offset > 1
			? new Map<string, SymbolVariant | undefined>()
			: undefined
		while (offset < list.length) {
			const location = list[offset++]
			this.forEachUsageVariant(location, target => {
				appendUsage(this.getVariantState(target).usages, type, location)
			}, selected)
		}
		this.indexedUsageCounts[type] = offset
		return state.usages[type]
	}

	selectView(uri: string | undefined): SymbolView | undefined {
		const variant = this.selectVariant(uri)
		return variant && this.getView(variant)
	}

	getView(variant: SymbolVariant): SymbolView {
		if (this.canShareUsages) {
			return createSymbolView(this.symbol, variant.contribution, this.symbol.usages)
		}
		const state = this.getVariantState(variant)
		if (!state.view) {
			const resolution = this
			const symbol = this.symbol
			const contribution = variant.contribution
			state.view = {
				symbol,
				category: symbol.category,
				path: symbol.path,
				identifier: symbol.identifier,
				subcategory: symbol.subcategory,
				relations: contribution?.relations,
				desc: contribution?.desc,
				data: contribution?.data,
				deprecated: contribution?.deprecated,
				get declaration() {
					return resolution.getUsageLocations(state, 'declaration')
				},
				get definition() {
					return resolution.getUsageLocations(state, 'definition')
				},
				get implementation() {
					return resolution.getUsageLocations(state, 'implementation')
				},
				get reference() {
					return resolution.getUsageLocations(state, 'reference')
				},
				get typeDefinition() {
					return resolution.getUsageLocations(state, 'typeDefinition')
				},
			}
		}
		return state.view
	}
}
