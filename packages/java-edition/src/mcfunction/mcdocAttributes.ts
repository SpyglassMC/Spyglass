import * as core from '@spyglassmc/core'
import * as json from '@spyglassmc/json'
import { localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import * as mcf from '@spyglassmc/mcfunction'
import { getItemSlotsArgumentValues } from './common/index.js'
import {
	BlockNode,
	EntitySelectorAtVariable,
	EntitySelectorNode,
	ScoreHolderNode,
} from './node/argument.js'
import * as parser from './parser/index.js'

const validator = mcdoc.runtime.attribute.validator

interface CommandConfig {
	slash?: 'allowed' | 'required' | 'chat'
	macro?: 'implicit'
	max_length?: number
	empty?: 'allowed'
	incomplete?: 'allowed'
}
const commandValidator = validator.alternatives<CommandConfig>(
	validator.tree({
		slash: validator.optional(validator.options('allowed', 'required', 'chat')),
		macro: validator.optional(validator.options('implicit')),
		max_length: validator.optional(validator.number),
		empty: validator.optional(validator.options('allowed')),
		incomplete: validator.optional(validator.options('allowed')),
	}),
	() => ({}),
)

interface EntityConfig {
	amount: 'multiple' | 'single'
	type: 'entities' | 'players'
}
const entityValidator = validator.alternatives<EntityConfig>(
	validator.tree({
		amount: validator.options('multiple', 'single'),
		type: validator.options('entities', 'players'),
	}),
	() => ({ amount: 'multiple', type: 'entities' }),
)

interface ScoreHolderConfig {
	amount: 'multiple' | 'single'
}
const scoreHolderValidator = validator.alternatives<ScoreHolderConfig>(
	validator.tree({
		amount: validator.options('multiple', 'single'),
	}),
	() => ({ amount: 'multiple' }),
)

export function registerMcdocAttributes(meta: core.MetaRegistry, rootTreeNode: mcf.RootTreeNode) {
	mcdoc.runtime.registerAttribute(meta, 'command', commandValidator, {
		// TODO: fix completer inside commands
		stringParser: ({ slash, macro, max_length, empty, incomplete }) => {
			return (src, ctx) => {
				if (macro) {
					return mcf.macro(false)(src, ctx)
				}
				if ((empty && !src.canRead()) || (slash === 'chat' && src.peek() !== '/')) {
					return core.string({
						unquotable: { blockList: new Set(), allowEmpty: true },
					})(src, ctx)
				}
				const tmpCtx = { ...ctx, err: new core.ErrorReporter(ctx.err.source) }
				const result = mcf.command(rootTreeNode, parser.argument, {
					slash: slash === 'chat' ? 'allowed' : slash,
					maxLength: max_length,
				})(src, tmpCtx)
				if (incomplete) {
					tmpCtx.err.errors = tmpCtx.err.errors.filter(e => e.range.end < result.range.end)
				}
				ctx.err.absorb(tmpCtx.err)
				return result
			}
		},
	})
	mcdoc.runtime.registerAttribute(meta, 'text_component', () => undefined, {
		stringParser: () =>
			makeInfallible(
				core.map(json.parser.entry, (res) => ({
					type: 'json:typed',
					range: res.range,
					children: [res],
					targetType: mcdoc.typeRef('text_component'),
				} satisfies json.TypedJsonNode)),
				localize('text-component'),
			),
	})
	mcdoc.runtime.registerAttribute(meta, 'objective', () => undefined, {
		stringParser: () => parser.objective('reference'),
		stringMocker: (_, __, ctx) => core.SymbolNode.mock(ctx.offset, { category: 'objective' }),
	})
	mcdoc.runtime.registerAttribute(meta, 'team', () => undefined, {
		stringParser: () => parser.team('reference'),
		stringMocker: (_, __, ctx) => core.SymbolNode.mock(ctx.offset, { category: 'team' }),
	})
	mcdoc.runtime.registerAttribute(meta, 'score_holder', scoreHolderValidator, {
		stringParser: (config) =>
			makeInfallible(parser.scoreHolder('reference', config.amount), localize('score-holder')),
		stringMocker: (config, _, ctx) =>
			ScoreHolderNode.mock(ctx.offset, config.amount === 'multiple'),
	})
	mcdoc.runtime.registerAttribute(meta, 'tag', () => undefined, {
		stringParser: () => parser.tag('reference'),
		stringMocker: (_, __, ctx) => core.SymbolNode.mock(ctx.offset, { category: 'tag' }),
	})
	mcdoc.runtime.registerAttribute(meta, 'block_predicate', () => undefined, {
		stringParser: () => parser.blockPredicate,
		stringMocker: (_, __, ctx) => BlockNode.mock(ctx.offset, true),
	})
	mcdoc.runtime.registerAttribute(meta, 'entity', entityValidator, {
		stringParser: (config) =>
			makeInfallible(parser.entity(config.amount, config.type), localize('selector')),
		stringMocker: (_, __, ctx) =>
			EntitySelectorNode.mock(ctx.offset, {
				pool: EntitySelectorAtVariable.filterAvailable(ctx),
			}),
	})
	mcdoc.runtime.registerAttribute(meta, 'item_slots', () => undefined, {
		stringParser: (_, __, ctx) => core.literal({ pool: getItemSlotsArgumentValues(ctx) }),
		stringMocker: (_, __, ctx) =>
			core.LiteralNode.mock(ctx.offset, { pool: getItemSlotsArgumentValues(ctx) }),
	})
	mcdoc.runtime.registerAttribute(meta, 'uuid', () => undefined, {
		stringParser: () => parser.uuid,
	})
}

function makeInfallible(
	parser: core.Parser,
	message: string,
): core.InfallibleParser<core.AstNode | undefined> {
	return (src, ctx) => {
		const start = src.cursor
		const res = parser(src, ctx)
		if (res === core.Failure) {
			ctx.err.report(
				localize('expected', message),
				core.Range.create(start, src.skipRemaining()),
			)
			return undefined
		}
		return res
	}
}
