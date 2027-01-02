import type {
	GlobalSymbol,
	GlobalSymbolTable,
	SymbolContribution,
	SymbolLocation,
	SymbolMap,
	SymbolUsageType,
	UnlinkedSymbol,
} from './Symbol.js'
import {
	importedId,
	isSharedSymbolCategory,
	SymbolSourceType,
	SymbolUsageTypes,
	SymbolVisibility,
} from './Symbol.js'
import { cloneMetadata } from './util/link.js'
import { getInternalMetadata } from './util/location.js'
import { canResolveDirectly, type SymbolResolution, type SymbolVariant } from './util/resolution.js'

export interface DependencyExports {
	readonly checksum: string
	readonly symbols: Readonly<Record<string, ExportedSymbolMap>>
}

type ExportedSymbolMap = { [key: string]: ExportedSymbol }
type ExportedLocation = SymbolLocation & {
	readonly importedFrom: string
	readonly importedTargets?: readonly string[]
}
interface ExportedSymbol extends UnlinkedSymbol {
	readonly contributions: readonly (SymbolContribution & { readonly importedFrom: string })[]
	readonly usages: Partial<Record<SymbolUsageType, ExportedLocation[]>>
	members?: ExportedSymbolMap
}

export function exportDependency(
	table: GlobalSymbolTable,
	checksum: string,
	resolve: (symbol: GlobalSymbol) => SymbolResolution,
): DependencyExports {
	const projectMap = (map: SymbolMap<GlobalSymbol>): ExportedSymbolMap => {
		const result: ExportedSymbolMap = Object.create(null)
		for (const [name, symbol] of Object.entries(map)) {
			const resolution = canResolveDirectly(symbol) ? undefined : resolve(symbol)
			const exported = exportSymbol(symbol, checksum, resolution)
			if (!exported) {
				continue
			}
			result[name] = cloneMetadata(exported)
			if (symbol.members) {
				result[name].members = projectMap(symbol.members)
			}
		}
		return result
	}
	const symbols: Record<string, ExportedSymbolMap> = Object.create(null)
	for (const [category, map] of Object.entries(table)) {
		if (map && !isSharedSymbolCategory(category)) {
			symbols[category] = projectMap(map)
		}
	}
	return { checksum, symbols }
}

function exportSymbol(
	symbol: GlobalSymbol,
	checksum: string,
	resolution: SymbolResolution | undefined,
): ExportedSymbol | undefined {
	const contributions: (SymbolContribution & { readonly importedFrom: string })[] = []
	const targets = new Map<SymbolVariant, string>()
	function add(
		contribution: SymbolContribution | undefined,
		variant?: SymbolVariant,
		origin?: SymbolLocation,
	): void {
		const access = variant?.access ?? { visibility: SymbolVisibility.Public }
		const { visibility } = access
		if (visibility !== SymbolVisibility.Public && visibility !== SymbolVisibility.Protected) {
			return
		}
		const identifier = importedId(checksum, contribution?.identifier, visibility)
		const source = contribution?.origin ?? origin
		if (!source) {
			return
		}
		contributions.push({
			...contribution,
			identifier,
			importedFrom: checksum,
			source: contribution?.source ?? SymbolSourceType.Regular,
			origin: { uri: source.uri, contributor: source.contributor },
			access: [contribution?.access.find(a => a.visibility === visibility) ?? access],
		})
		if (variant && !targets.has(variant)) {
			targets.set(variant, identifier)
		}
	}
	for (const contribution of symbol.contributions) {
		if (contribution.importedFrom !== undefined) {
			continue
		}
		if (!resolution) {
			add(contribution)
		} else {
			for (const variant of resolution.getVariantsByContributionId(contribution.identifier)) {
				add(contribution, variant)
			}
		}
	}
	const publicVariant = resolution?.publicVariant
	if (resolution && publicVariant && !publicVariant.contribution) {
		const view = resolution.getView(publicVariant)
		add(undefined, publicVariant, view.definition?.[0] ?? view.implementation?.[0])
	} else if (!resolution && !symbol.contributions.length) {
		const { definition, implementation } = symbol.usages
		add(undefined, undefined, definition?.[0] ?? implementation?.[0])
	}
	if (!contributions.length) {
		return undefined
	}
	const usages: ExportedSymbol['usages'] = {}
	const selected = new Map<string, SymbolVariant | undefined>()
	for (const type of SymbolUsageTypes) {
		for (const location of symbol.usages[type] ?? []) {
			if (getInternalMetadata(location)?.importedFrom !== undefined) {
				continue
			}
			const importedTargets: string[] = []
			if (resolution) {
				resolution.forEachUsageVariant(location, variant => {
					const id = targets.get(variant)
					if (id !== undefined) {
						importedTargets.push(id)
					}
				}, selected)
			} else {
				importedTargets.push(contributions[0].identifier)
			}
			if (!importedTargets.length) {
				continue
			}
			const publicOnly = !resolution
				|| (importedTargets.length === 1 && publicVariant
					&& targets.get(publicVariant) === importedTargets[0])
			const stored = {
				...location,
				importedFrom: checksum,
				...(publicOnly ? {} : { importedTargets }),
			}
			;(usages[type] ??= []).push(stored)
		}
	}
	return { subcategory: symbol.subcategory, contributions, usages }
}
