import * as core from '@spyglassmc/core'
import * as json from '@spyglassmc/json'
import { localeQuote, localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import type * as mcf from '@spyglassmc/mcfunction'
import { getCurrentFunctionID, LiteralCommandChildNode, MacroNode } from '@spyglassmc/mcfunction'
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

const entry: core.Checker<mcf.McfunctionNode> = (node, ctx) => {
	const parts = dissectUri(ctx.doc.uri, ctx)
	if (parts?.ok === false) {
		reportDissectError(parts.path, parts.expected, ctx)
	}
	checkMacroLines(node, ctx)
	for (const child of node.children) {
		core.checker.fallbackSync(child, ctx)
	}
}

function getDeclaredMacroType(
	id: string,
	ctx: core.CheckerContext,
): mcdoc.McdocType | undefined {
	const registry = 'minecraft:function_parameters'
	const entries = ctx.symbols.query(ctx.doc, 'mcdoc/dispatcher', registry).symbol?.members
	const getType = (key: string) => {
		const data = core.SymbolUtil.getCanonicalData(entries?.[key])
		return mcdoc.binder.TypeDefSymbolData.is(data) ? data.typeDef : undefined
	}
	const type = getType(core.ResourceLocation.shorten(id)) ?? getType('%unknown')
	if (!type) {
		return undefined
	}
	return mcdoc.runtime.attribute.shouldKeepAccordingToAttributeFilters(type.attributes, ctx)
		? type
		: { kind: 'union', members: [] }
}

function checkMacroLines(node: mcf.McfunctionNode, ctx: core.CheckerContext) {
	node.macroParameters = undefined
	const macroLines = node.children.filter(MacroNode.is)
	if (!macroLines.length) {
		return
	}
	const id = getCurrentFunctionID(ctx)
	const type = id && getDeclaredMacroType(id, ctx)
	if (!type) {
		return
	}
	const keys = mcdoc.runtime.getRootKeys(type, node, macroTypeContext(ctx))
	if (!keys) {
		return
	}
	const { docByName, dynamicKeys } = keys
	node.macroParameters = [...docByName]
		.filter(([name]) => /^[a-zA-Z0-9_]+$/.test(name))
		.map(([name, documentation]) => ({ name, documentation }))
	const text = ctx.doc.getText()
	for (const line of macroLines) {
		for (const arg of line.children) {
			if (
				arg.type !== 'mcfunction:macro/argument'
				|| !arg.value
				|| docByName.has(arg.value)
				|| !/^[a-zA-Z0-9_]+$/.test(arg.value) || text[arg.range.end - 1] !== ')'
			) {
				continue
			}
			const value: mcdoc.LiteralType = {
				kind: 'literal',
				value: { kind: 'string', value: arg.value },
			}
			if (!dynamicKeys.some(key => mcdoc.runtime.checker.isAssignable(value, key, ctx))) {
				ctx.err.report(
					localize('mcfunction.checker.undeclared-macro-argument', localeQuote(arg.value)),
					arg,
					core.ErrorSeverity.Warning,
				)
			}
		}
	}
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
		if (core.ResourceLocationNode.is(node) && node.options.category === 'function') {
			const previous = nodes[i - 1]?.children[0]
			// avoid targeting /schedule clear, although it is not possible
			// to schedule a macro function
			if (LiteralCommandChildNode.is(previous) && previous.value === 'function') {
				checkFunctionCall(node, nodes[i + 1]?.children[0], ctx)
			}
		} else if (BlockNode.is(node)) {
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
function getMacroType(node: core.ResourceLocationNode, ctx: core.CheckerContext) {
	if (node.isTag) {
		return undefined
	}
	const symbol = ctx.symbols.resolveAlias(node.symbol, ctx.doc.uri)
	const id = symbol?.identifier ?? core.ResourceLocationNode.toString(node, 'full')
	return getDeclaredMacroType(id, ctx)
		?? inferMacroType(ctx.symbols.resolve(symbol, ctx.doc.uri)?.symbol, ctx)
}

function checkFunctionCall(
	node: core.ResourceLocationNode,
	next: core.AstNode | undefined,
	ctx: core.CheckerContext,
) {
	if (
		(next && NbtNode.is(next) && next.properties?.dispatcher === 'minecraft:function_parameters')
		|| (LiteralCommandChildNode.is(next) && next.value === 'with')
	) {
		return
	}
	const type = getMacroType(node, ctx)
	if (!type) {
		return
	}
	const keys = mcdoc.runtime.getRootKeys(type, node, macroTypeContext(ctx))
	if (keys && (keys.docByName.size || keys.dynamicKeys.length)) {
		ctx.err.report(
			localize(
				'mcfunction.checker.missing-macro-arguments',
				core.ResourceLocationNode.toString(node),
			),
			node,
			core.ErrorSeverity.Error,
		)
	}
}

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

function macroTypeContext(ctx: core.CheckerContext): core.CheckerContext {
	return ctx.config.env.enableMcdocCaching
		? { ...ctx, config: { ...ctx.config, env: { ...ctx.config.env, enableMcdocCaching: false } } }
		: ctx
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
			case 'minecraft:function_parameters': {
				const type = nbt.NbtCompoundNode.is(tag) && core.ResourceLocationNode.is(dispatchedBy)
					&& getMacroType(dispatchedBy, ctx)
				if (type) {
					nbt.checker.typeDefinition(type, {
						isPredicate: node.properties.isPredicate,
						isMerge: node.properties.isMerge,
					})(tag, macroTypeContext(ctx))
				}
				break
			}
			case 'minecraft:entity':
				if (nbt.NbtCompoundNode.is(tag)) {
					const types =
						(EntityNode.is(dispatchedBy) || core.ResourceLocationNode.is(dispatchedBy))
							? getTypesFromEntity(dispatchedBy, ctx)
							: undefined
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
						allowUnknownKeys: ctx.isDependency,
						isPredicate: node.properties.isPredicate,
						isMerge: node.properties.isMerge,
					})(tag, ctx)
				}
				break
		}
	}
}

function inferMacroType(
	functionSymbol: core.Symbol | undefined,
	ctx: core.CheckerContext,
): mcdoc.McdocType | undefined {
	const macroArguments = Object.values(functionSymbol?.members ?? {})
		.filter(symbol =>
			symbol.subcategory === 'macro'
			&& ctx.symbols.resolve(symbol, ctx.doc.uri)?.definition?.length
		)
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
				const types =
					(EntityNode.is(dispatchedBy) || core.ResourceLocationNode.is(dispatchedBy))
						? getTypesFromEntity(dispatchedBy, ctx)
						: undefined
				nbt.checker.path('minecraft:entity', types)(path, ctx)
				break
			case 'minecraft:block':
				nbt.checker.path('minecraft:block', undefined)(path, ctx)
				break
			case 'minecraft:storage':
				const storage = core.ResourceLocationNode.is(dispatchedBy)
					? core.ResourceLocationNode.toString(dispatchedBy)
					: undefined
				nbt.checker.path('minecraft:storage', storage, {
					allowUnknownKeys: ctx.isDependency,
				})(path, ctx)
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
	meta.registerChecker('impdoc:callby_arguments', core.checker.noop)
}
