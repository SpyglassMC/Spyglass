import { StateProxy } from '../../common/StateProxy.js'
import type {
	GlobalSymbol,
	MutableGlobalSymbol,
	MutableSymbolUsages,
	SymbolLocation,
	SymbolUsages,
	SymbolUsageType,
} from '../Symbol.js'

export function appendUsage(
	usages: MutableSymbolUsages,
	type: SymbolUsageType,
	location: SymbolLocation,
): void {
	;(usages[type] ??= []).push(location)
}

type InternalUsageMetadata =
	// contribution within this project
	| { contributionId: string; importedFrom?: never; importedTargets?: never }
	// from a dependency
	| { contributionId?: never; importedFrom: string; importedTargets?: readonly string[] }

const internalMetadata = new WeakMap<SymbolLocation, InternalUsageMetadata>()

const detached = new WeakSet<GlobalSymbol>()

export function hasDetachedUsages(symbol: GlobalSymbol): boolean {
	return detached.has(symbol)
}

function contributionLookup(symbol: GlobalSymbol) {
	const contributions = symbol.contributions
	if (contributions.length <= 1) {
		return (id: string) => contributions[0]?.identifier === id
	}
	const ids = new Set(contributions.map(c => c.identifier))
	return (id: string) => ids.has(id)
}

export function refreshDetachedUsages(symbol: GlobalSymbol): void {
	const hasContribution = contributionLookup(symbol)
	for (const locations of Object.values(symbol.usages)) {
		for (const location of locations) {
			const id = getInternalMetadata(location)?.contributionId
			if (id !== undefined && !hasContribution(id)) {
				detached.add(symbol)
				return
			}
		}
	}
	detached.delete(symbol)
}

export function activeUsages(raw: GlobalSymbol): SymbolUsages {
	const symbol = StateProxy.dereference(raw)
	if (!hasDetachedUsages(symbol)) {
		return raw.usages
	}
	const hasContribution = contributionLookup(symbol)
	const result: MutableSymbolUsages = {}
	for (const [type, locations] of Object.entries(symbol.usages)) {
		const active = locations.filter(location => {
			const id = getInternalMetadata(location)?.contributionId
			return id === undefined || hasContribution(id)
		})
		if (active.length) {
			result[type as keyof SymbolUsages] = active
		}
	}
	return result
}

export function setInternalMetadata(
	location: SymbolLocation,
	metadata: InternalUsageMetadata,
): void {
	internalMetadata.set(StateProxy.dereference(location), metadata)
}

export function getInternalMetadata(location: SymbolLocation): InternalUsageMetadata | undefined {
	return internalMetadata.get(StateProxy.dereference(location))
}

type StoredSymbolLocation = SymbolLocation & Partial<InternalUsageMetadata>

export function importLocation(stored: StoredSymbolLocation): SymbolLocation {
	const { importedFrom, importedTargets, ...location } = stored
	if (importedFrom === undefined) {
		throw new TypeError('Expected an exported dependency location.')
	}
	setInternalMetadata(location, { importedFrom, importedTargets })
	return location
}

export function storeLocation(
	location: SymbolLocation,
	metadata: InternalUsageMetadata,
): StoredSymbolLocation {
	return { ...location, ...metadata }
}

export function storeUsages(usages: SymbolUsages): SymbolUsages {
	return Object.fromEntries(
		Object.entries(usages).map(([type, locations]) => [
			type,
			locations.map((location): StoredSymbolLocation => {
				const metadata = getInternalMetadata(location)
				return metadata ? storeLocation(location, metadata) : location
			}),
		]),
	)
}

export function restoreUsages(symbol: MutableGlobalSymbol): void {
	const { usages } = symbol
	const hasContribution = contributionLookup(symbol)
	for (const locations of Object.values(usages)) {
		for (let i = 0; i < locations.length; i++) {
			const stored: StoredSymbolLocation = locations[i]
			if (
				!('contributionId' in stored || 'importedFrom' in stored || 'importedTargets' in stored)
			) {
				continue
			}
			const { contributionId, importedFrom, importedTargets, ...location } = stored
			if (contributionId !== undefined) {
				setInternalMetadata(location, { contributionId })
				if (!hasContribution(contributionId)) {
					detached.add(symbol)
				}
			} else if (importedFrom !== undefined) {
				setInternalMetadata(location, { importedFrom, importedTargets })
			}
			locations[i] = location
		}
	}
}
