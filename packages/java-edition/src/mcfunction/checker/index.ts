import * as core from '@spyglassmc/core'
import * as json from '@spyglassmc/json'
import { localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import type * as mcf from '@spyglassmc/mcfunction'
import * as nbt from '@spyglassmc/nbt'
import { dissectUri, reportDissectError } from '../../binder/index.js'
import { getTagValues } from '../../common/index.js'
import { ReleaseVersion } from '../../dependency/common.js'
import type { EntitySelectorInvertableArgumentValueNode } from '../node/index.js'
import {
	BlockNode,
	ComponentTestExactNode,
	ComponentTestExistsNode,
	ComponentTestSubpredicateNode,
	EntityNode,
	ItemPredicateNode,
	ItemStackNode,
	NbtNode,
	NbtPathNode,
	NbtResourceNode,
	ParticleNode,
} from '../node/index.js'
import type { NbtParserOptions } from '../tree/index.js'

const entry: core.Checker<mcf.McfunctionNode> = (node, ctx) => {
	const parts = dissectUri(ctx.doc.uri, ctx)
	if (parts?.ok === false) {
		reportDissectError(parts.path, parts.expected, ctx)
	}
	core.checker.dispatchSync(node, ctx)
}

export const command: core.Checker<mcf.CommandNode> = (node, ctx) => {
	rootCommand(node.children, 0, ctx)
}

export function getEarlierNode(
	nodes: mcf.CommandNode['children'],
	before: number,
	name: string | undefined,
): core.AstNode | undefined {
	if (name === undefined) {
		return undefined
	}
	for (let i = before - 1; i > 0; i -= 1) {
		if (nodes[i].path[nodes[i].path.length - 1] === name) {
			return nodes[i].children[0]
		}
	}
	return undefined
}

const rootCommand = (
	nodes: mcf.CommandNode['children'],
	index: number,
	ctx: core.CheckerContext,
) => {
	for (let i = 0; i < nodes.length; i += 1) {
		const node = nodes[i].children[0]
		if (BlockNode.is(node)) {
			block(node, ctx)
		} else if (EntityNode.is(node)) {
			entity(node, ctx)
		} else if (ItemPredicateNode.is(node)) {
			itemPredicate(node, ctx)
		} else if (ItemStackNode.is(node)) {
			itemStack(node, ctx)
		} else if (ParticleNode.is(node)) {
			particle(node, ctx)
		} else if (NbtResourceNode.is(node)) {
			nbtResource(node, ctx)
		} else if (json.TypedJsonNode.is(node)) {
			json.checker.typed(node, ctx)
		} else if (nbt.TypedNbtNode.is(node)) {
			nbt.checker.typed(node, ctx)
		} else if (NbtNode.is(node) && node.properties) {
			const dispatchedBy = getEarlierNode(nodes, i, node.properties.dispatchedBy)
			const indexedBy = getEarlierNode(nodes, i, node.properties.indexedBy)
			nbtChecker(dispatchedBy, indexedBy)(node, ctx)
		} else if (NbtPathNode.is(node) && node.properties) {
			const dispatchedBy = getEarlierNode(nodes, i, node.properties.dispatchedBy)
			nbtPathChecker(dispatchedBy)(node, ctx)
		}
	}
}

// #region Checkers for argument nodes
const block: core.SyncChecker<BlockNode> = (node, ctx) => {
	if (!node.nbt) {
		return
	}

	const type = core.ResourceLocationNode.toString(node.id, 'full')
	nbt.checker.index('minecraft:block', type, { isPredicate: node.isPredicate })(node.nbt, ctx)
}

const entity: core.SyncChecker<EntityNode> = (node, ctx) => {
	if (node.uuid !== undefined) {
		core.checker.dispatchSync(node, ctx)
	}
	for (const pair of node.selector?.arguments?.children ?? []) {
		if (pair.key?.value !== 'nbt' || !pair.value) {
			continue
		}
		const types = getTypesFromEntity(node, ctx)
		if (!nbt.NbtCompoundNode.is(pair.value.value)) {
			continue
		}
		nbt.checker.index('minecraft:entity', types, { isPredicate: true })(pair.value.value, ctx)
	}
}

const itemPredicate: core.SyncChecker<ItemPredicateNode> = (node, ctx) => {
	if (node.nbt) {
		const type = core.ResourceLocationNode.toString(node.id, 'full')
		nbt.checker.index('minecraft:item', type, { isPredicate: true })(node.nbt, ctx)
	}
	if (!node.tests?.children) {
		return
	}
	const anyOfTest = node.tests.children[0]
	for (const allOfTest of anyOfTest.children) {
		for (const test of allOfTest.children) {
			const key = core.ResourceLocationNode.toString(test.key, 'full')
			// count is a special case that's only valid in item predicate arguments, not json
			// note: basically all errors checked here are otherwise accepted by vanilla, but it's good to report them
			if (key === 'minecraft:count' && !ComponentTestExistsNode.is(test) && test.value) {
				const type: mcdoc.McdocType = mcdoc.typeRef('item_count_predicate')
				nbt.checker.typeDefinition(type)(test.value, ctx)
			} else if (ComponentTestExactNode.is(test) && test.value) {
				nbt.checker.index('minecraft:data_component', key)(test.value, ctx)
			} else if (ComponentTestSubpredicateNode.is(test) && test.value) {
				nbt.checker.index('minecraft:data_component_predicate', key)(test.value, ctx)
			}
		}
	}
}

const itemStack: core.SyncChecker<ItemStackNode> = (node, ctx) => {
	const itemId = core.ResourceLocationNode.toString(node.id, 'full')
	if (node.nbt) {
		nbt.checker.index('minecraft:item', itemId)(node.nbt, ctx)
	}
	if (!node.components) {
		return
	}
	const groupedComponents = new Map<string, core.AstNode[]>()
	for (const child of node.components.children) {
		if (!child.key) {
			continue
		}
		const componentId = core.ResourceLocationNode.toString(child.key, 'full')
		if (!groupedComponents.has(componentId)) {
			groupedComponents.set(componentId, [])
		}
		groupedComponents.get(componentId)!.push(child.key)
		if (child.type === 'mcfunction:component' && child.value) {
			nbt.checker.index('minecraft:data_component', componentId)(child.value, ctx)
		}
	}
	for (const [_, group] of groupedComponents) {
		if (group.length > 1) {
			for (const node of group) {
				ctx.err.report(
					localize('mcfunction.parser.duplicate-components'),
					node.range,
					core.ErrorSeverity.Warning,
				)
			}
		}
	}
}

const nbtResource: core.SyncChecker<NbtResourceNode> = (node, ctx) => {
	const type: mcdoc.McdocType = {
		kind: 'dispatcher',
		registry: 'minecraft:resource',
		parallelIndices: [{ kind: 'static', value: core.ResourceLocation.lengthen(node.category) }],
	}
	nbt.checker.typeDefinition(type)(node.children[0], ctx)
}

function nbtChecker(
	dispatchedBy?: core.AstNode,
	indexedBy?: core.AstNode,
): core.SyncChecker<NbtNode> {
	return (node, ctx) => {
		if (!node.properties) {
			return
		}
		const tag = node.children[0]
		if (indexedBy) {
			if (NbtPathNode.is(indexedBy)) {
				const indexedByTypedef = indexedBy.children[0].endTypeDef
				const typeDef = indexedByTypedef && node.properties.isListIndex
					? getListLikeChild(indexedByTypedef)
					: indexedBy.children[0].endOriginalTypeDef ?? indexedByTypedef
				if (typeDef) {
					nbt.checker.typeDefinition(typeDef, node.properties)(tag, ctx)
				}
			}
			return
		}
		switch (node.properties.dispatcher) {
			case 'minecraft:entity':
				if (nbt.NbtCompoundNode.is(tag)) {
					const types = getEntityDataTypes(dispatchedBy, node.properties, ctx)
					if (types?.length === 0) {
						core.checker.fallbackSync(tag, ctx)
						break
					}
					nbt.checker.index('minecraft:entity', types, {
						isPredicate: node.properties.isPredicate,
						isMerge: node.properties.isMerge,
					})(tag, ctx)
				}
				break
			case 'minecraft:block':
				if (nbt.NbtCompoundNode.is(tag)) {
					nbt.checker.index('minecraft:block', undefined, {
						isPredicate: node.properties.isPredicate,
						isMerge: node.properties.isMerge,
					})(tag, ctx)
				}
				break
			case 'minecraft:storage':
				if (nbt.NbtCompoundNode.is(tag)) {
					const storage = core.ResourceLocationNode.is(dispatchedBy)
						? core.ResourceLocationNode.toString(dispatchedBy)
						: undefined
					nbt.checker.index('minecraft:storage', storage, {
						isPredicate: node.properties.isPredicate,
						isMerge: node.properties.isMerge,
					})(tag, ctx)
				}
				break
			case 'minecraft:macro_function':
				if (
					nbt.NbtCompoundNode.is(tag)
					&& core.ResourceLocationNode.is(dispatchedBy)
					&& !dispatchedBy.isTag
				) {
					const functionId = core.ResourceLocationNode.toString(dispatchedBy, 'full')
					const functionSymbol = ctx.symbols.query(ctx.doc, 'function', functionId).symbol
					const typeDef = getMacroFunctionTypeDef(functionSymbol)
					if (typeDef) {
						nbt.checker.typeDefinition(typeDef, {
							isPredicate: node.properties.isPredicate,
							isMerge: node.properties.isMerge,
						})(tag, ctx)
					}
				}
				break
		}
	}
}

function getMacroFunctionTypeDef(
	functionSymbol: core.Symbol | undefined,
): mcdoc.McdocType | undefined {
	const macroArguments = Object.values(functionSymbol?.members ?? {})
		.filter((symbol) => symbol.subcategory === 'macro')
	if (macroArguments.length === 0) {
		return undefined
	}
	return {
		kind: 'struct',
		fields: macroArguments.map((symbol) => ({
			kind: 'pair',
			key: symbol.identifier,
			type: { kind: 'any' },
		})),
	}
}

function getListLikeChild(
	typeDef: mcdoc.runtime.checker.SimplifiedMcdocType,
): mcdoc.McdocType | undefined {
	switch (typeDef.kind) {
		case 'list':
			return typeDef.item
		case 'byte_array':
			return { kind: 'byte' }
		case 'int_array':
			return { kind: 'int' }
		case 'long_array':
			return { kind: 'long' }
		case 'union':
			const members = typeDef.members
				.map(m => getListLikeChild(m))
				.filter((m): m is mcdoc.McdocType => m !== undefined)

			if (members.length === 0) {
				return undefined
			}
			if (members.length === 1) {
				return members[0]
			}
			return { kind: 'union', members }
		default:
			return undefined
	}
}

export function nbtPathChecker(dispatchedBy?: core.AstNode): core.SyncChecker<NbtPathNode> {
	return (node, ctx) => {
		if (!node.properties) {
			return
		}
		const path = node.children[0]
		switch (node.properties.dispatcher) {
			case 'minecraft:entity':
				const types = getEntityDataTypes(dispatchedBy, node.properties, ctx)
				if (types?.length === 0) {
					core.checker.fallbackSync(path, ctx)
					break
				}
				nbt.checker.path('minecraft:entity', types)(path, ctx)
				break
			case 'minecraft:block':
				nbt.checker.path('minecraft:block', undefined)(path, ctx)
				break
			case 'minecraft:storage':
				const storage = core.ResourceLocationNode.is(dispatchedBy)
					? core.ResourceLocationNode.toString(dispatchedBy)
					: undefined
				nbt.checker.path('minecraft:storage', storage)(path, ctx)
				break
		}
	}
}

const particle: core.SyncChecker<ParticleNode> = (node, ctx) => {
	const id = core.ResourceLocationNode.toString(node.id, 'short')
	const release = ctx.project['loadedVersion'] as ReleaseVersion | undefined
	if (!release || ReleaseVersion.cmp(release, '1.20.5') < 0) {
		return
	}
	const options = node.children?.find(nbt.NbtCompoundNode.is)
	if (options) {
		// Even if particle isn't explicitly marked as requiring options,
		// run the type checker anyways to allow an empty compound
		nbt.checker.index('minecraft:particle', core.ResourceLocation.lengthen(id))(options, ctx)
	} else if (ParticleNode.requiresOptions(id, release)) {
		ctx.err.report(
			localize('expected', localize('nbt.node.compound')),
			core.Range.create(node.id.range.end, node.id.range.end + 1),
		)
	}
}
// #endregion

function getEntityDataTypes(
	entity: core.AstNode | undefined,
	options: NbtParserOptions,
	ctx: core.CheckerContext,
): core.FullResourceLocation[] | undefined {
	let types = EntityNode.is(entity) || core.ResourceLocationNode.is(entity)
		? getTypesFromEntity(entity, ctx)
		: undefined
	if (
		ctx.config.env.allowPlayerNbtWrites === true
		|| (!options.isMerge && options.accessType !== core.SymbolAccessType.Write)
	) {
		return types?.length ? types : undefined
	}

	// Player NBT is read-only in vanilla. Expand unresolved selectors before filtering.
	// The NBT checker treats [] as all types, so callers must handle an empty result.
	if (!types?.length) {
		const dispatcher = ctx.symbols.query(ctx.doc, 'mcdoc/dispatcher', 'minecraft:entity').symbol
		types = Object.entries(dispatcher?.members ?? {})
			.filter(([, member]) => mcdoc.binder.TypeDefSymbolData.is(member.data))
			.map(([key]) => core.ResourceLocation.lengthen(key))
	}
	return types.filter(type => type !== 'minecraft:player')
}

function getTypesFromEntity(
	entity: EntityNode | core.ResourceLocationNode,
	ctx: core.CheckerContext,
): core.FullResourceLocation[] | undefined {
	if (core.ResourceLocationNode.is(entity)) {
		const value = core.ResourceLocationNode.toString(entity, 'full', true)
		if (value.startsWith(core.ResourceLocation.TagPrefix)) {
			return getTagValues('tag/entity_type', value.slice(1), ctx) as core.FullResourceLocation[]
		} else {
			return [value as core.FullResourceLocation]
		}
	} else if (entity.playerName !== undefined || entity.selector?.playersOnly) {
		return ['minecraft:player']
	} else if (entity.selector) {
		const argumentsNode = entity.selector.arguments
		if (!argumentsNode) {
			return undefined
		}
		let types: core.FullResourceLocation[] | undefined = undefined
		for (const pairNode of argumentsNode.children) {
			if (pairNode.key?.value !== 'type') {
				continue
			}
			const valueNode = pairNode.value as
				| EntitySelectorInvertableArgumentValueNode<core.ResourceLocationNode>
				| undefined
			if (!valueNode || valueNode.inverted) {
				continue
			}
			const value = core.ResourceLocationNode.toString(valueNode.value, 'full', true)
			if (value.startsWith(core.ResourceLocation.TagPrefix)) {
				const tagValues = getTagValues('tag/entity_type', value.slice(1), ctx)
				if (types === undefined) {
					types = tagValues.map(core.ResourceLocation.lengthen)
				} else {
					types = types.filter((t) => tagValues.includes(t))
				}
			} else {
				types = [value as core.FullResourceLocation]
			}
		}
		return types
	}

	return undefined
}

export function register(meta: core.MetaRegistry) {
	meta.registerChecker<mcf.McfunctionNode>('mcfunction:entry', entry)
	meta.registerChecker<mcf.CommandNode>('mcfunction:command', command)
	meta.registerChecker<BlockNode>('mcfunction:block', block)
	meta.registerChecker<EntityNode>('mcfunction:entity', entity)
	meta.registerChecker<ItemStackNode>('mcfunction:item_stack', itemStack)
	meta.registerChecker<ItemPredicateNode>('mcfunction:item_predicate', itemPredicate)
	meta.registerChecker<ParticleNode>('mcfunction:particle', particle)
}
