import * as core from '@spyglassmc/core'
import { JsonArrayNode, JsonNumberNode, JsonObjectNode } from '@spyglassmc/json'
import type { JsonNode, JsonPairNode } from '@spyglassmc/json'
import { localeQuote, localize } from '@spyglassmc/locales'
import * as mcdoc from '@spyglassmc/mcdoc'
import { getLatestSnapshot, ReleaseVersion } from './dependency/index.js'
import type { McmetaCommands, McmetaVersions, PackInfo, PackType } from './dependency/index.js'

const validator = mcdoc.runtime.attribute.validator

const gameRuleValidator = validator.tree({
	type: validator.options('boolean', 'int'),
})

export function registerMcdocAttributes(
	meta: core.MetaRegistry,
	commands: McmetaCommands,
	release: ReleaseVersion,
) {
	mcdoc.runtime.registerAttribute(meta, 'since', validator.string, {
		filterElement: (config, ctx) => {
			return ReleaseVersion.cmp(release, config as ReleaseVersion) >= 0
		},
	})
	mcdoc.runtime.registerAttribute(meta, 'until', validator.string, {
		filterElement: (config, ctx) => {
			return ReleaseVersion.cmp(release, config as ReleaseVersion) < 0
		},
	})
	mcdoc.runtime.registerAttribute(meta, 'deprecated', validator.optional(validator.string), {
		mapField: (config, field, ctx) => {
			if (!config || ReleaseVersion.cmp(release, config as ReleaseVersion) >= 0) {
				return { ...field, deprecated: true }
			}
			return field
		},
	})
	const gameRuleNode = commands.children?.['gamerule']?.children
	if (gameRuleNode) {
		const [boolGameRules, intGameRules] = ['minecraft:bool', 'minecraft:integer'].map((type) =>
			Object.entries(gameRuleNode).flatMap(([key, node]) =>
				node.children?.['value']?.type === 'argument'
					&& node.children['value'].argument.type === type
					? [key]
					: []
			)
		)
		mcdoc.runtime.registerAttribute(meta, 'game_rule', gameRuleValidator, {
			stringParser: (config, _, ctx) => {
				return core.literal({
					pool: config.type === 'boolean' ? boolGameRules : intGameRules,
					colorTokenType: 'string',
				})
			},
			stringMocker: (config, _, ctx) => {
				return core.LiteralNode.mock(ctx.offset, {
					pool: config.type === 'boolean' ? boolGameRules : intGameRules,
				})
			},
		})
	}
}

export function registerPackFormatAttribute(
	meta: core.MetaRegistry,
	versions: McmetaVersions,
	packs: PackInfo[],
) {
	const dataFormats = new Map<number, string[]>()
	const assetsFormats = new Map<number, string[]>()

	const latestSnapshot = getLatestSnapshot(versions)
	if (latestSnapshot.release !== latestSnapshot.id) {
		dataFormats.set(latestSnapshot.data_pack_version, [latestSnapshot.release])
		assetsFormats.set(latestSnapshot.resource_pack_version, [latestSnapshot.release])
	}
	for (const version of versions) {
		if (version.type === 'release') {
			dataFormats.set(version.data_pack_version, [
				...dataFormats.get(version.data_pack_version) ?? [],
				version.id,
			])
			assetsFormats.set(version.resource_pack_version, [
				...assetsFormats.get(version.resource_pack_version) ?? [],
				version.id,
			])
		}
	}
	function getFormats(packMcmetaUri: string) {
		const thisPack = packs.find(p => core.fileUtil.isSubUriOf(packMcmetaUri, p.packRoot))
		return thisPack?.type === 'assets' ? assetsFormats : dataFormats
	}
	mcdoc.runtime.registerAttribute(meta, 'pack_format', () => undefined, {
		numericCompleter: (_, ctx) => {
			return [...getFormats(ctx.doc.uri).entries()].map(([k, v], i) => ({
				range: core.Range.create(ctx.offset),
				label: `${k}`,
				labelSuffix: ` (${v[0]})`,
				sortText: `${i}`.padStart(4, '0'),
			} satisfies core.CompletionItem))
		},
	})
	mcdoc.runtime.registerAttribute(meta, 'pack_metadata', () => undefined, {
		checker: (_, _inferred, ctx) => {
			const packInfo = packs.find(p => core.fileUtil.isSubUriOf(ctx.doc.uri, p.packRoot))
			return (node, ctx) => {
				if (JsonObjectNode.is(node)) {
					validatePackMetadata(node, packInfo?.type ?? 'data', ctx)
				}
			}
		},
	})
}

export function validatePackMetadata(
	node: JsonObjectNode,
	packType: PackType,
	ctx: core.CheckerContext,
) {
	const lastPreMinorVersion = packType === 'assets' ? 64 : 81
	const missingKeyRange = { start: node.range.start, end: node.range.start + 1 }
	const packFormatPair = getField(node, 'pack_format')
	const packFormat = packFormatPair ? getInteger(packFormatPair.value) : undefined
	if (packFormatPair && packFormat === undefined) {
		return
	}

	const minPair = getField(node, 'min_format')
	const maxPair = getField(node, 'max_format')
	const supportedPair = getField(node, 'supported_formats')
	const min = minPair ? getPackFormat(minPair.value) : undefined
	const max = maxPair ? getPackFormat(maxPair.value) : undefined
	const supported = supportedPair ? getInclusiveRange(supportedPair.value) : undefined
	if ((minPair && !min) || (maxPair && !max) || (supportedPair && !supported)) {
		return
	}

	if (supported && supported.min > supported.max) {
		// supported_formats min needs to be less than or equal to max
		ctx.err.report(
			localize('java-edition.checker.pack-metadata.min>max', supported.min, supported.max),
			supportedPair?.value ?? node,
		)
		return
	}

	// 1. Old format without min_format and max_format
	if (min === undefined && max === undefined) {
		if (supported !== undefined) {
			if (supported.max > lastPreMinorVersion) {
				// min_format and max_format are required when pack format is after the last pre-minor version
				ctx.err.report(
					localize(
						'mcdoc.runtime.checker.some-missing-keys',
						['min_format', 'max_format'],
					),
					missingKeyRange,
				)
			} else if (packFormat === undefined) {
				// pack_format is always required here
				ctx.err.report(localize('missing-key', localeQuote('pack_format')), missingKeyRange)
			} else if (packFormat < supported.min || packFormat > supported.max) {
				// pack_format needs to be inside the supported_formats range
				ctx.err.report(
					localize(
						'expected-got',
						localize('integer.between', supported.min, supported.max),
						packFormat,
					),
					packFormatPair?.value ?? node,
				)
			}
		} else if (packFormat === undefined) {
			// none of the fields are present
			ctx.err.report(
				localize(
					'mcdoc.runtime.checker.some-missing-keys',
					['pack_format', 'supported_formats', 'min_format', 'max_format'],
				),
				missingKeyRange,
			)
		} else if (packFormat > lastPreMinorVersion) {
			// min_format and max_format are required when pack format is after the last pre-minor version
			ctx.err.report(
				localize(
					'mcdoc.runtime.checker.some-missing-keys',
					['min_format', 'max_format'],
				),
				missingKeyRange,
			)
		}
		return
	}

	// min_format and max_format must both be present
	if (min === undefined || max === undefined) {
		ctx.err.report(
			localize('missing-key', localeQuote(min === undefined ? 'min_format' : 'max_format')),
			missingKeyRange,
		)
		return
	}

	if (
		min.major > max.major
		|| (min.major === max.major && max.minor !== undefined && (min.minor ?? 0) > max.minor)
	) {
		// min_format needs to be less than or equal to max_format
		const minText = min.minor === undefined ? `${min.major}` : `${min.major}.${min.minor}`
		const maxText = max.minor === undefined ? `${max.major}.*` : `${max.major}.${max.minor}`
		ctx.err.report(
			localize('java-edition.checker.pack-metadata.min>max', minText, maxText),
			maxPair?.value ?? node,
		)
		return
	}

	const majorMin = min.major
	const majorMax = max.major
	// 2. New format
	if (majorMin > lastPreMinorVersion) {
		if (supported !== undefined) {
			// supported_formats cannot be present indicated by min_format
			ctx.err.report(
				localize('unknown-key', localeQuote('supported_formats')),
				supportedPair?.value ?? node,
			)
		} else if (packFormat !== undefined && (packFormat < majorMin || packFormat > majorMax)) {
			// pack_format needs to be between min_format and max_format
			ctx.err.report(
				localize(
					'expected-got',
					localize('integer.between', majorMin, majorMax),
					packFormat,
				),
				packFormatPair?.value ?? node,
			)
		}
		return
	}

	// 3. Intermediary format
	if (supported === undefined) {
		// supported_formats is required indicated by min_format
		ctx.err.report(
			localize('missing-key', localeQuote('supported_formats')),
			missingKeyRange,
		)
	} else if (supported.min !== majorMin) {
		// supported_formats min should match min_format
		ctx.err.report(
			localize(
				'java-edition.checker.pack-metadata.mismatch',
				localeQuote('supported_formats'),
				localeQuote('min_format'),
			),
			supportedPair?.value ?? node,
		)
	} else if (supported.max !== majorMax && supported.max !== lastPreMinorVersion) {
		// supported_formats max should match max_format or the last pre-minor version
		ctx.err.report(
			localize(
				'java-edition.checker.pack-metadata.mismatch',
				localeQuote('supported_formats'),
				localeQuote('max_format'),
			),
			supportedPair?.value ?? node,
		)
	} else if (packFormat === undefined) {
		// pack format is always required here
		ctx.err.report(localize('missing-key', localeQuote('pack_format')), missingKeyRange)
	} else if (packFormat < majorMin || packFormat > majorMax) {
		// pack format needs to be between min_format and max_format
		ctx.err.report(
			localize(
				'expected-got',
				localize('integer.between', majorMin, majorMax),
				packFormat,
			),
			packFormatPair?.value ?? node,
		)
	} else if (packFormat < 15) {
		// pack_format cannot be less than 15 in multi-version packs
		ctx.err.report(
			localize('expected-got', localize('number.>=', 15), packFormat),
			packFormatPair?.value ?? node,
		)
	}
}

function getPackFormat(
	node: JsonNode | undefined,
): { major: number; minor?: number } | undefined {
	if (!node) {
		return undefined
	}
	if (JsonNumberNode.is(node)) {
		const major = getInteger(node)
		return major === undefined ? undefined : { major }
	}
	if (JsonArrayNode.is(node)) {
		if (node.children.length < 1 || node.children.length > 2) {
			return undefined
		}
		const major = getInteger(node.children[0]?.value)
		if (major === undefined) {
			return undefined
		}
		if (node.children.length === 1) {
			return { major }
		}
		const minor = getInteger(node.children[1]?.value)
		return minor === undefined ? undefined : { major, minor }
	}
	return undefined
}

function getInclusiveRange(node: JsonNode | undefined): { min: number; max: number } | undefined {
	if (!node) {
		return undefined
	}
	if (JsonNumberNode.is(node)) {
		const value = getInteger(node)
		return value === undefined ? undefined : { min: value, max: value }
	}
	if (JsonArrayNode.is(node)) {
		if (node.children.length !== 2) {
			return undefined
		}
		const min = getInteger(node.children[0]?.value)
		const max = getInteger(node.children[1]?.value)
		return min === undefined || max === undefined ? undefined : { min, max }
	}
	if (JsonObjectNode.is(node)) {
		const min = getInteger(getField(node, 'min_inclusive')?.value)
		const max = getInteger(getField(node, 'max_inclusive')?.value)
		return min === undefined || max === undefined ? undefined : { min, max }
	}
	return undefined
}

function getInteger(node: JsonNode | undefined): number | undefined {
	if (!node || !JsonNumberNode.is(node) || node.value.type !== 'long') {
		return undefined
	}
	const value = Number(node.value.value)
	return Number.isSafeInteger(value) ? value : undefined
}

function getField(node: JsonObjectNode, key: string): JsonPairNode | undefined {
	return node.children.find(pair => pair.key?.value === key)
}
