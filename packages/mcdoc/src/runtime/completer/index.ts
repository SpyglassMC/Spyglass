import { SymbolUtil } from '@spyglassmc/core'
import type * as core from '@spyglassmc/core'
import { TypeDefSymbolData } from '../../binder/index.js'
import type {
	EnumType,
	LiteralType,
	LongType,
	McdocType,
	NumericType,
	StringType,
	StructTypePairField,
} from '../../type/index.js'
import { handleAttributes, shouldKeepAccordingToAttributeFilters } from '../attribute/index.js'
import { McdocCheckerContext, type SimplifiedMcdocType, simplify } from '../checker/index.js'

export type SimpleCompletionField = { key: string; field: core.DeepReadonly<StructTypePairField> }

export interface McdocCompleterContext extends core.CompleterContext {
	requireCanonical?: boolean
}

export function getFields(
	typeDef: core.DeepReadonly<SimplifiedMcdocType>,
	ctx: McdocCompleterContext,
): SimpleCompletionField[] {
	switch (typeDef.kind) {
		case 'union':
			const allFields = new Map<string, SimpleCompletionField>()
			for (const member of typeDef.members) {
				for (const field of getFields(member, ctx)) {
					allFields.set(field.key, field)
				}
			}
			return [...allFields.values()]
		case 'struct':
			return typeDef.fields.flatMap(field => {
				if (typeof field.key === 'string') {
					return [{ key: field.key, field }]
				}
				if (
					field.key.kind === 'string'
					|| (field.key.kind === 'literal' && field.key.value.kind === 'string')
					|| (field.key.kind === 'enum' && field.key.enumKind === 'string')
				) {
					const ans = getStringCompletions(field.key, ctx)
					if (ans.length > 0) {
						return ans.map(c => ({ key: c.value, field }))
					}
				}
				if (field.key.kind === 'literal') {
					return [{ key: `${field.key.value.value}`, field }]
				}
				if (field.key.kind === 'string') {
					return getStringCompletions(field.key, ctx)
						.map(c => ({ key: c.value, field }))
				}
				return getValues(field.key, ctx)
					.map(c => ({ key: c.value, field }))
			})
		default:
			return []
	}
}

export type SimpleCompletionValue = {
	value: string
	detail?: string
	documentation?: string
	labelSuffix?: string
	kind?: McdocType['kind']
	completionKind?: core.CompletionKind
	insertText?: string
	sortText?: string
}

// TODO: only accept SimplifiedMcdocType here
export function getValues(
	typeDef: core.DeepReadonly<McdocType>,
	ctx: McdocCompleterContext,
): SimpleCompletionValue[] {
	if (
		typeDef.kind === 'string'
		|| (typeDef.kind === 'literal' && typeDef.value.kind === 'string')
		|| (typeDef.kind === 'enum' && typeDef.enumKind === 'string')
	) {
		const ans = getStringCompletions(typeDef as any, ctx)
		if (ans.length > 0) {
			return ans
		}
	}
	switch (typeDef.kind) {
		case 'union':
			const allValues = new Map<string, SimpleCompletionValue>()
			for (const member of typeDef.members) {
				for (const value of getValues(member, ctx)) {
					allValues.set(value.value, value)
				}
			}
			return [...allValues.values()]
		case 'reference':
			// TODO: de-duplicate this logic from the runtime simplifier
			if (!typeDef.path) {
				return []
			}
			const query = ctx.symbols.query(ctx.doc, 'mcdoc', typeDef.path)
			const data = SymbolUtil.getCanonicalData(query.symbol)
			if (!TypeDefSymbolData.is(data)) {
				return []
			}
			const def = data.typeDef
			if (typeDef.attributes?.length) {
				return getValues({
					...def,
					attributes: [...typeDef.attributes, ...def.attributes ?? []],
				}, ctx)
			}
			return getValues(def, ctx)
		case 'literal':
			return [{ value: `${typeDef.value.value}`, kind: typeDef.value.kind }]
		case 'boolean':
			return ['false', 'true'].map(v => ({ value: v, kind: 'boolean' }))
		case 'enum':
			const filteredValues = typeDef.values.filter(value =>
				shouldKeepAccordingToAttributeFilters(value.attributes, ctx)
			)
			return filteredValues.map(v => ({
				value: `${v.value}`,
				detail: v.identifier,
				kind: typeDef.enumKind ?? 'string',
				documentation: v.desc,
			}))
		case 'byte':
		case 'short':
		case 'int':
		case 'long':
		case 'float':
		case 'double':
			return getNumericCompletions(typeDef, ctx)
		default:
			return []
	}
}

function getStringCompletions(
	typeDef: core.DeepReadonly<StringType | EnumType | LiteralType>,
	ctx: McdocCompleterContext,
) {
	const ans: SimpleCompletionValue[] = []
	handleAttributes(typeDef.attributes, ctx, (handler, config) => {
		const mock = handler.stringMocker?.(config, typeDef, ctx)
		if (!mock) {
			return
		}
		const items = ctx.meta.getCompleter(mock.type)(mock, ctx)
		ans.push(
			...items.map<SimpleCompletionValue>(item => ({
				value: item.label,
				kind: 'string',
				labelSuffix: item.labelSuffix,
				detail: item.detail,
				documentation: item.documentation,
				completionKind: item.kind,
				insertText: item.insertText,
				sortText: item.sortText,
			})),
		)
	})
	if (ans.length === 0 && typeDef.kind === 'literal') {
		ans.push({ value: `${typeDef.value.value}`, kind: 'string' })
	}
	return ans
}

function getNumericCompletions(
	typeDef: core.DeepReadonly<NumericType | LongType>,
	ctx: McdocCompleterContext,
) {
	const ans: SimpleCompletionValue[] = []
	handleAttributes(typeDef.attributes, ctx, (handler, config) => {
		const items = handler.numericCompleter?.(config, ctx)
		if (!items) {
			return
		}
		ans.push(...items.map(item => ({
			value: item.label,
			kind: typeDef.kind,
			labelSuffix: item.labelSuffix,
			detail: item.detail,
			documentation: item.documentation,
			completionKind: item.kind,
			insertText: item.insertText,
			sortText: item.sortText,
		})))
	})
	return ans
}

/** Resolves enumerable root field names and key types. */
export function getRootKeys(
	type: McdocType,
	node: core.AstNode,
	ctx: core.CheckerContext,
) {
	const { typeDef } = simplify(type, {
		ctx: McdocCheckerContext.create(ctx, {}),
		node: {
			entryNode: { parent: undefined, runtimeKey: undefined },
			node: { originalNode: node, inferredType: { kind: 'struct', fields: [] } },
		},
	})
	const variants = typeDef.kind === 'union' ? typeDef.members : [typeDef]
	const structs = variants.filter(member => member.kind === 'struct')
	if (!structs.length) {
		return undefined
	}
	const fields = getFields(typeDef, { ...ctx, offset: node.range.start })
	const docByName = new Map(fields.map(({ key, field }) => [key, field.desc]))
	const dynamicKeys = structs.flatMap(struct =>
		struct.fields.map(field => field.key).filter(key => key.kind !== 'literal')
	)
	return { docByName, dynamicKeys }
}
