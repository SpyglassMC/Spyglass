import rfdc from 'rfdc'
import type { DeepPartial, Logger } from '../common/index.js'
import {
	Arrayable,
	bufferToString,
	EventDispatcher,
	merge,
	normalizeUri,
	ResourceLocation,
	TypePredicates,
	Uri,
} from '../common/index.js'
import { ErrorSeverity } from '../source/index.js'
import type { Symbol } from '../symbol/index.js'
import { DataFileCategories, McdocCategories, RegistryCategories } from '../symbol/index.js'
import type { PlainPath } from './fileUtil.js'
import { fileUtil } from './fileUtil.js'
import type { Project } from './Project.js'
/* eslint-disable no-restricted-syntax */

export interface Config {
	/**
	 * Environment settings.
	 */
	env: EnvConfig
	/**
	 * Formatter rules.
	 */
	format: FormatterConfig
	/**
	 * t Linter rules.
	 */
	lint: LinterConfig
	/**
	 * Code snippets.
	 */
	snippet: SnippetsConfig
}

export interface CustomResourceConfig {
	/**
	 * The entry you have dispatched from mcdoc. (eg. `picoblaze:game_event`)
	 */
	category: string
	/**
	 * The file extension name of the dispatched resource. Only `.json` is supported for now.
	 */
	ext?: '.json'
	/**
	 * The pack type of the dispatched resource. Only `data` is supported for now.
	 */
	pack?: 'data'
	/**
	 * The first minecraft version the dispatched resource is available in.
	 */
	since?: `${bigint}.${bigint}.${bigint}` | `${bigint}.${bigint}`
	/**
	 * The first minecraft version the dispatched resource is no longer available in.
	 */
	until?: `${bigint}.${bigint}.${bigint}` | `${bigint}.${bigint}`
}

export interface EnvConfig {
	/**
	 * A list of data packs the current project depends on. Each value in this array can be either a path-like input
	 * to a data pack folder or data pack archive (e.g. `.zip` or `.tar.gz`), or a special string like `@vanilla-mcdoc`.
	 */
	dependencies: string[]
	/**
	 * A list of file patterns to exclude.
	 */
	exclude: string[]
	/**
	 * **Experimental feature, breaking changes could occur.**
	 *
	 * Track changes at [issue #1254](https://github.com/SpyglassMC/Spyglass/issues/1254).
	 *
	 * Custom resources, currently only works for `minecraft:resource` JSON definitions dispatched from mcdoc.
	 */
	customResources: {
		[path: string]: CustomResourceConfig
	}
	feature: {
		codeActions: boolean
		colors: boolean
		completions: boolean
		documentHighlighting: boolean
		documentLinks: boolean // Request is not implemented
		foldingRanges: boolean // Request is not implemented
		formatting: boolean
		hover: boolean
		inlayHint: boolean | { enabledNodes: string[] }
		semanticColoring: boolean | { disabledLanguages?: string[] }
		selectionRanges: boolean // Request is not implemented
		signatures: boolean
	}
	/**
	 * This field is case-insensitive.
	 *
	 * - `Auto`: Auto infer from `pack.mcmeta`.
	 * - `Latest release`
	 * - `Latest snapshot`
	 * - A version identifier or name found in [mcmeta's version data](https://github.com/misode/mcmeta/blob/summary/versions/data.json) that is older than `1.15` (inclusive).
	 */
	gameVersion: string
	/**
	 * Use custom files as mcmeta summaries.
	 */
	mcmetaSummaryOverrides: Partial<
		Record<'blocks' | 'commands' | 'fluids' | 'registries', { path: string; replace?: boolean }>
	>
	permissionLevel: 1 | 2 | 3 | 4
	plugins: string[]
	/**
	 * Whether to enable the project symbol cache.
	 *
	 * May improve startup performance for some projects. Currently disabled by default.
	 */
	enableSymbolCache: boolean
	/**
	 * Whether to enable caching of mcdoc simplified types.
	 *
	 * May become corrupt after changing game versions, so this is currently disabled by default.
	 */
	enableMcdocCaching: boolean
}

export type LinterSeverity = 'hint' | 'information' | 'warning' | 'error'
export namespace LinterSeverity {
	export function is(value: unknown): value is LinterSeverity {
		return (value === 'hint'
			|| value === 'information'
			|| value === 'warning'
			|| value === 'error')
	}
	export function toErrorSeverity(value: LinterSeverity): ErrorSeverity {
		switch (value) {
			case 'error':
				return ErrorSeverity.Error
			case 'hint':
				return ErrorSeverity.Hint
			case 'information':
				return ErrorSeverity.Information
			case 'warning':
				return ErrorSeverity.Warning
		}
	}
}

type BracketSpacingConfig = any
type SepSpacingConfig = any
export type QuoteConfig = {
	always?: boolean
	avoidEscape?: boolean | null
	type?: 'double' | 'single'
}

type LinterConfigValue<T> = T extends boolean ? null | T | [LinterSeverity, T] | LinterSeverity
	: null | T | [LinterSeverity, T]
export namespace LinterConfigValue {
	export function destruct(
		value: LinterConfigValue<boolean | string | number | object>,
	): { ruleSeverity: ErrorSeverity; ruleValue: boolean | string | number | object } | undefined {
		if (value === null || value === undefined) {
			return undefined
		}

		if (LinterSeverity.is(value)) {
			return { ruleSeverity: LinterSeverity.toErrorSeverity(value), ruleValue: true }
		}

		if (Array.isArray(value) && LinterSeverity.is(value[0])) {
			return { ruleSeverity: LinterSeverity.toErrorSeverity(value[0]), ruleValue: value[1] }
		}

		return { ruleSeverity: ErrorSeverity.Warning, ruleValue: value }
	}
}

export interface FormatterConfig {
	blockStateBracketSpacing: BracketSpacingConfig
	blockStateCommaSpacing: SepSpacingConfig
	blockStateEqualSpacing: SepSpacingConfig
	blockStateTrailingComma: boolean
	eol: 'auto' | 'CRLF' | 'LF'
	nbtArrayBracketSpacing: BracketSpacingConfig
	nbtArrayCommaSpacing: SepSpacingConfig
	nbtArraySemicolonSpacing: { after: number }
	nbtArrayTrailingComma: boolean
	nbtByteSuffix: 'b' | 'B'
	nbtCompoundBracketSpacing: BracketSpacingConfig
	nbtCompoundColonSpacing: SepSpacingConfig
	nbtCompoundCommaSpacing: SepSpacingConfig
	nbtCompoundTrailingComma: boolean
	nbtDoubleOmitSuffix: boolean
	nbtDoubleSuffix: 'd' | 'D'
	nbtFloatSuffix: 'f' | 'F'
	nbtListBracketSpacing: BracketSpacingConfig
	nbtListCommaSpacing: SepSpacingConfig
	nbtListTrailingComma: boolean
	nbtLongSuffix: 'l' | 'L'
	nbtShortSuffix: 's' | 'S'
	selectorBracketSpacing: BracketSpacingConfig
	selectorCommaSpacing: SepSpacingConfig
	selectorEqualSpacing: SepSpacingConfig
	selectorTrailingComma: boolean
	timeOmitTickUnit: boolean
}

export interface LinterConfig {
	// Sort key.
	blockStateSortKeys: LinterConfigValue<'alphabetically'>
	nbtCompoundSortKeys: LinterConfigValue<'alphabetically'>
	selectorSortKeys: LinterConfigValue<string[]>

	// Quote.
	commandStringQuote: LinterConfigValue<QuoteConfig>
	nbtKeyQuote: LinterConfigValue<QuoteConfig>
	nbtPathQuote: LinterConfigValue<QuoteConfig>
	nbtStringQuote: LinterConfigValue<QuoteConfig>
	selectorKeyQuote: LinterConfigValue<QuoteConfig>

	idOmitDefaultNamespace: LinterConfigValue<boolean>

	// Name convention.
	nameOfNbtKey: LinterConfigValue<string>
	nameOfObjective: LinterConfigValue<string>
	nameOfScoreHolder: LinterConfigValue<string>
	nameOfTag: LinterConfigValue<string>
	nameOfTeam: LinterConfigValue<string>

	// NBT.
	nbtArrayLengthCheck: LinterConfigValue<boolean>
	nbtBoolean: LinterConfigValue<boolean>
	nbtListLengthCheck: LinterConfigValue<boolean>
	nbtTypeCheck: LinterConfigValue<'strictly' | 'loosely'>

	undeclaredSymbol: LinterConfigValue<SymbolLinterConfig>
}

export interface SnippetsConfig {
	[label: string]: string
}

export type SymbolLinterConfig = Arrayable<SymbolLinterConfig.Complex> | SymbolLinterConfig.Action
export namespace SymbolLinterConfig {
	export function is(value: unknown): value is SymbolLinterConfig {
		return Arrayable.is(value, Complex.is) || Action.is(value)
	}

	export interface Complex {
		/**
		 * {@link Condition}s in this array are connected with OR.
		 */
		if?: Arrayable<Condition>
		then?: Action
		override?: Arrayable<Complex>
	}
	export namespace Complex {
		export function is(v: unknown): v is Complex {
			if (!v || typeof v !== 'object' || !('if' in v || 'then' in v || 'override' in v)) {
				return false
			}
			const value = v as Complex
			return ((value.if === undefined || Arrayable.is(value.if, Condition.is))
				&& (value.then === undefined || Action.is(value.then))
				&& (value.override === undefined || Arrayable.is(value.override, Complex.is)))
		}
	}

	export interface Condition {
		category?: Arrayable<string>
		pattern?: Arrayable<string>
		excludePattern?: Arrayable<string>
		namespace?: Arrayable<string>
		excludeNamespace?: Arrayable<string>
	}
	export namespace Condition {
		export function is(v: unknown): v is Condition {
			if (!v || typeof v !== 'object') {
				return false
			}
			const value = v as Condition
			return ((value.category === undefined
				|| Arrayable.is(value.category, TypePredicates.isString))
				&& (value.pattern === undefined || Arrayable.is(value.pattern, TypePredicates.isString))
				&& (value.excludePattern === undefined
					|| Arrayable.is(value.excludePattern, TypePredicates.isString))
				&& (value.namespace === undefined
					|| Arrayable.is(value.namespace, TypePredicates.isString))
				&& (value.excludeNamespace === undefined
					|| Arrayable.is(value.excludeNamespace, TypePredicates.isString)))
		}
	}

	export interface SuggestAction {
		suggest: 'none' | 'file' | 'project'
	}
	export interface ReportAction {
		report: LinterSeverity | 'inherit'
	}
	export type Action = SuggestAction | ReportAction
	export namespace Action {
		export function isSuggest(value: Action | undefined): value is SuggestAction {
			return value !== undefined
				&& ['none', 'file', 'project'].includes((value as SuggestAction).suggest)
		}
		export function isReport(value: Action | undefined): value is ReportAction {
			return (value !== undefined
				&& ['inherit', 'hint', 'information', 'warning', 'error'].includes(
					(value as ReportAction).report,
				))
		}
		export function is(v: unknown): v is Action {
			if (!v || typeof v !== 'object') {
				return false
			}
			const value = v as Action
			return isSuggest(value) || isReport(value)
		}
	}

	type Matcher = (identifier: string, logger: Logger) => Action | undefined
	type Predicate = (identifier: string) => boolean
	const matchers = new WeakMap<SymbolLinterConfig, Map<string, Matcher>>()

	export function getAction(
		config: SymbolLinterConfig,
		symbol: Pick<Symbol, 'category' | 'identifier'>,
		logger: Logger,
	): Action | undefined {
		let byCategory = matchers.get(config)
		if (!byCategory) {
			matchers.set(config, byCategory = new Map())
		}
		let match = byCategory.get(symbol.category)
		if (!match) {
			match = Action.is(config) ? () => config : compileRules(config, symbol.category)
			byCategory.set(symbol.category, match)
		}
		return match(symbol.identifier, logger)
	}

	function compileRules(config: Arrayable<Complex>, category: string): Matcher {
		const rules: { tests: Predicate[]; match: Matcher }[] = []
		let fallback: Matcher = () => undefined
		for (const rule of Arrayable.toArray(config)) {
			const conditions = rule.if
				? Arrayable.toArray(rule.if).filter(c =>
					!c.category || Arrayable.toArray(c.category).includes(category)
				)
				: undefined
			if (conditions?.length === 0) {
				continue
			}
			const override = rule.override && compileRules(rule.override, category)
			const match: Matcher = (id, logger) => override?.(id, logger) ?? rule.then
			const first = conditions?.[0]
			if (!first || !dependsOnIdentifier(first)) {
				fallback = match
				break
			}
			rules.push({ tests: conditions.map(compileCondition), match })
		}
		if (!rules.length) {
			return fallback
		}
		return (id, logger) => {
			for (const rule of rules) {
				let matched = false
				try {
					matched = rule.tests.some(test => test(id))
				} catch (e) {
					logger.error('[SymbolLinterConfig.getAction] Invalid regular expression', e)
				}
				if (matched) {
					return rule.match(id, logger)
				}
			}
			return fallback(id, logger)
		}
	}

	function dependsOnIdentifier(c: Condition): boolean {
		return !!(c.namespace || c.excludeNamespace || c.pattern || c.excludePattern)
	}

	function compileCondition(condition: Condition): Predicate {
		const namespaces = condition.namespace && Arrayable.toArray(condition.namespace)
		const excluded = condition.excludeNamespace && Arrayable.toArray(condition.excludeNamespace)
		const patterns = condition.pattern && Arrayable.toArray(condition.pattern).map(compilePattern)
		const exceptions = condition.excludePattern
			&& Arrayable.toArray(condition.excludePattern).map(compilePattern)
		return identifier => {
			if (namespaces || excluded) {
				const id = ResourceLocation.lengthen(identifier)
				const namespace = id.slice(0, id.indexOf(ResourceLocation.NamespacePathSep))
				if ((namespaces && !namespaces.includes(namespace)) || excluded?.includes(namespace)) {
					return false
				}
			}
			return (!patterns || patterns.some(test => test(identifier)))
				&& (!exceptions || !exceptions.some(test => test(identifier)))
		}
	}

	function compilePattern(pattern: string): Predicate {
		// Only evaluate a pattern when its preceding conditions match.
		let regex: RegExp | undefined
		return identifier => (regex ??= new RegExp(pattern)).test(identifier)
	}
}

/**
 * Config which simulates the default vanilla command system.
 */
export const VanillaConfig: Config = {
	env: {
		dependencies: ['@vanilla-datapack', '@vanilla-resourcepack', '@vanilla-mcdoc'],
		exclude: [
			'.*/**',
			'**/node_modules/**',
			'**/__pycache__/**',
		],
		customResources: {},
		feature: {
			codeActions: true,
			colors: true,
			completions: true,
			documentHighlighting: true,
			documentLinks: true,
			foldingRanges: true,
			formatting: true,
			hover: true,
			inlayHint: {
				enabledNodes: [
					'boolean',
					'double',
					'float',
					'integer',
					'long',
					'mcfunction:coordinate',
					'mcfunction:vector',
					'mcfunction:command_child/unknown',
				],
			},
			semanticColoring: true,
			selectionRanges: true,
			signatures: true,
		},
		gameVersion: 'Auto',
		permissionLevel: 2,
		plugins: [],
		mcmetaSummaryOverrides: {},
		enableSymbolCache: false,
		enableMcdocCaching: false,
	},
	format: {
		blockStateBracketSpacing: { inside: 0 },
		blockStateCommaSpacing: { before: 0, after: 1 },
		blockStateEqualSpacing: { before: 0, after: 0 },
		blockStateTrailingComma: false,
		eol: 'auto',
		nbtArrayBracketSpacing: { inside: 0 },
		nbtArrayCommaSpacing: { before: 0, after: 1 },
		nbtArraySemicolonSpacing: { after: 1 },
		nbtArrayTrailingComma: false,
		nbtByteSuffix: 'b',
		nbtCompoundBracketSpacing: { inside: 0 },
		nbtCompoundColonSpacing: { before: 0, after: 1 },
		nbtCompoundCommaSpacing: { before: 0, after: 1 },
		nbtCompoundTrailingComma: false,
		nbtDoubleOmitSuffix: false,
		nbtDoubleSuffix: 'd',
		nbtFloatSuffix: 'f',
		nbtListBracketSpacing: { inside: 0 },
		nbtListCommaSpacing: { before: 0, after: 1 },
		nbtListTrailingComma: false,
		nbtLongSuffix: 'L',
		nbtShortSuffix: 's',
		selectorBracketSpacing: { inside: 0 },
		selectorCommaSpacing: { before: 0, after: 1 },
		selectorEqualSpacing: { before: 0, after: 0 },
		selectorTrailingComma: false,
		timeOmitTickUnit: false,
	},
	lint: {
		blockStateSortKeys: null,
		nbtCompoundSortKeys: null,
		selectorSortKeys: null,

		commandStringQuote: null,
		nbtKeyQuote: null,
		nbtPathQuote: null,
		nbtStringQuote: null,
		selectorKeyQuote: null,

		idOmitDefaultNamespace: null,

		nameOfNbtKey: null,
		nameOfObjective: null,
		nameOfScoreHolder: null,
		nameOfTag: null,
		nameOfTeam: null,

		nbtArrayLengthCheck: true,
		nbtBoolean: null,
		nbtListLengthCheck: null,
		nbtTypeCheck: 'loosely',

		undeclaredSymbol: [
			{
				if: { category: McdocCategories },
				then: { suggest: 'none' },
			},
			{
				if: [
					{ category: RegistryCategories, namespace: 'minecraft' },
					{ category: [...DataFileCategories, 'bossbar', 'objective', 'stopwatch', 'team'] },
				],
				then: { report: 'warning' },
			},
			{
				if: { category: ['attribute_modifier', 'attribute_modifier_uuid', 'tag'] },
				then: { suggest: 'project' },
			},
			{
				then: { suggest: 'file' },
			},
		],
	},
	snippet: {
		executeIfScoreSet:
			'execute if score ${1:score_holder} ${2:objective} = ${1:score_holder} ${2:objective} $0',
		summonAec:
			'summon minecraft:area_effect_cloud ~ ~ ~ {Age: -2147483648, Duration: -1, WaitTime: -2147483648, Tags: ["${1:tag}"]}',
	},
}

export type PartialConfig = DeepPartial<Config>

export namespace PartialConfig {
	/**
	 * Filters a config for valid editor settings
	 * @param spyglassmcConfiguration An unchecked config, should have the same layout as {@link PartialConfig}
	 * @returns The config, only keeping editor settings that have valid values
	 */
	export function buildConfigFromEditorSettingsSafe(
		spyglassmcConfiguration: any,
	): PartialConfig {
		const result: PartialConfig = {}
		if (!spyglassmcConfiguration || typeof spyglassmcConfiguration !== 'object') {
			return result
		}
		if (spyglassmcConfiguration.env && typeof spyglassmcConfiguration.env === 'object') {
			result.env = {}
			if (typeof spyglassmcConfiguration.env.gameVersion === 'string') {
				result.env.gameVersion = spyglassmcConfiguration.env.gameVersion
			}
			if (typeof spyglassmcConfiguration.env.enableSymbolCache === 'boolean') {
				result.env.enableSymbolCache = spyglassmcConfiguration.env.enableSymbolCache
			}
			if (typeof spyglassmcConfiguration.env.enableMcdocCaching === 'boolean') {
				result.env.enableMcdocCaching = spyglassmcConfiguration.env.enableMcdocCaching
			}
			if (
				spyglassmcConfiguration.env.feature
				&& typeof spyglassmcConfiguration.env.feature === 'object'
			) {
				result.env.feature = {}
				if (typeof spyglassmcConfiguration.env.feature.codeActions === 'boolean') {
					result.env.feature.codeActions = spyglassmcConfiguration.env.feature.codeActions
				}
				if (typeof spyglassmcConfiguration.env.feature.colors === 'boolean') {
					result.env.feature.colors = spyglassmcConfiguration.env.feature.colors
				}
				if (typeof spyglassmcConfiguration.env.feature.completions === 'boolean') {
					result.env.feature.completions = spyglassmcConfiguration.env.feature.completions
				}
				if (typeof spyglassmcConfiguration.env.feature.documentHighlighting === 'boolean') {
					result.env.feature.documentHighlighting =
						spyglassmcConfiguration.env.feature.documentHighlighting
				}
				if (typeof spyglassmcConfiguration.env.feature.documentLinks === 'boolean') {
					result.env.feature.documentLinks = spyglassmcConfiguration.env.feature.documentLinks
				}
				if (typeof spyglassmcConfiguration.env.feature.foldingRanges === 'boolean') {
					result.env.feature.foldingRanges = spyglassmcConfiguration.env.feature.foldingRanges
				}
				if (typeof spyglassmcConfiguration.env.feature.formatting === 'boolean') {
					result.env.feature.formatting = spyglassmcConfiguration.env.feature.formatting
				}
				if (typeof spyglassmcConfiguration.env.feature.hover === 'boolean') {
					result.env.feature.hover = spyglassmcConfiguration.env.feature.hover
				}
				if (
					spyglassmcConfiguration.env.feature.inlayHint
					&& typeof spyglassmcConfiguration.env.feature.inlayHint === 'object'
					&& Array.isArray(spyglassmcConfiguration.env.feature.inlayHint.enabledNodes)
				) {
					result.env.feature.inlayHint = {
						enabledNodes: spyglassmcConfiguration.env.feature.inlayHint.enabledNodes
							.filter((element: any) => typeof element === 'string'),
					}
				}
				if (typeof spyglassmcConfiguration.env.feature.semanticColoring === 'boolean') {
					result.env.feature.semanticColoring =
						spyglassmcConfiguration.env.feature.semanticColoring
				}
				if (
					spyglassmcConfiguration.env.feature.semanticColoring
					&& typeof spyglassmcConfiguration.env.feature.semanticColoring === 'object'
					&& Array.isArray(
						spyglassmcConfiguration.env.feature.semanticColoring.disabledLanguages,
					)
				) {
					result.env.feature.semanticColoring = {
						disabledLanguages: spyglassmcConfiguration.env.feature.semanticColoring
							.disabledLanguages
							.filter((element: any) => typeof element === 'string'),
					}
				}
				if (typeof spyglassmcConfiguration.env.feature.selectionRanges === 'boolean') {
					result.env.feature.selectionRanges =
						spyglassmcConfiguration.env.feature.selectionRanges
				}
				if (typeof spyglassmcConfiguration.env.feature.signatures === 'boolean') {
					result.env.feature.signatures = spyglassmcConfiguration.env.feature.signatures
				}
			}
		}
		return result
	}
}

type ConfigEvent = { config: Config }
type ErrorEvent = { error: unknown; uri: string }

export class ConfigService extends EventDispatcher<{ changed: ConfigEvent; error: ErrorEvent }> {
	static readonly ConfigFileNames = Object.freeze(
		['spyglass.json', '.spyglassrc', '.spyglassrc.json'] as const,
	)
	static readonly #GlobSpecialChars = Object.freeze(
		['?', '*', '[', ']'] as const,
	)
	static readonly #GlobSpecialCharMap = new Map(
		this.#GlobSpecialChars.map((v) => [encodeURIComponent(v), v]),
	)

	private currentEditorConfiguration: PartialConfig = {}

	constructor(private readonly project: Project, private readonly defaultConfig = VanillaConfig) {
		super()

		const handler = async ({ uri }: { uri: string }) => {
			if (this.isProjectConfigFile(uri)) {
				this.emit('changed', { config: await this.load() })
			}
		}
		project.on('fileCreated', handler)
		project.on('fileModified', handler)
		project.on('fileDeleted', handler)
	}

	async onEditorConfigurationUpdate(editorConfiguration: PartialConfig) {
		this.currentEditorConfiguration = editorConfiguration
		this.emit('changed', { config: await this.load() })
	}

	async load(): Promise<Config> {
		const overrides: PartialConfig[] = []
		for (const root of this.project.projectRoots) {
			for (const name of ConfigService.ConfigFileNames) {
				const uri = root + name
				try {
					const contents = await this.project.externals.fs.readFile(uri)
					const partial = JSON.parse(bufferToString(contents))
					overrides.push(ConfigService.resolvePathInputsInConfig(partial, uri))
				} catch (e) {
					if (this.project.externals.error.isKind(e, 'ENOENT')) {
						// File doesn't exist.
						continue
					}
					this.emit('error', { error: e, uri })
				}
			}
		}
		return ConfigService.merge(
			this.defaultConfig,
			ConfigService.resolvePathInputsInConfig(
				this.currentEditorConfiguration,
				this.project.projectRoots[0],
			),
			...overrides,
		)
	}

	public static isConfigFile(this: void, uri: string): boolean {
		return ConfigService.ConfigFileNames.some((n) => uri.endsWith(`/${n}`))
	}

	public isProjectConfigFile(uri: string): boolean {
		return ConfigService.isConfigFile(uri)
			&& this.project.projectRoots.includes(`${fileUtil.dirname(uri)}/`)
	}

	public static merge(base: Config, ...overrides: any[]): Config {
		return overrides.reduce(merge, rfdc()(base))
	}

	/**
	 * Return a copy of the config where all paths are resolved into absolute file URIs.
	 *
	 * Supported path inputs:
	 *
	 * * Absolute file URIs
	 * * Absolute file paths (Unix-like and Windows)
	 * * Relative file paths (Unix-like and Windows)
	 */
	static resolvePathInputsInConfig(config: PartialConfig, baseUri: string): PartialConfig {
		const ans = rfdc()(config)
		if (ans.env) {
			if (ans.env.dependencies) {
				ans.env.dependencies = ans.env.dependencies.map((d) => {
					if (!d || d.startsWith('@')) {
						return d
					} else {
						return this.resolvePathInput(d, baseUri)
					}
				})
			}
			if (ans.env.exclude) {
				ans.env.exclude = ans.env.exclude.map((v) => this.resolvePathInput(v!, baseUri, true))
			}
			if (ans.env.mcmetaSummaryOverrides) {
				ans.env.mcmetaSummaryOverrides = Object.fromEntries(
					Object.entries(ans.env.mcmetaSummaryOverrides)
						.map(([k, v]) => [k, {
							...v,
							path: v.path ? this.resolvePathInput(v.path, baseUri) : undefined,
						}]),
				)
			}
		}
		return ans
	}

	static resolvePathInput(path: string, baseUri: string, isGlobPattern?: boolean): string {
		let ans: string
		if (fileUtil.isFileUri(path)) {
			ans = path
		} else if (path.match(/^([a-z]:)?[\/\\]/i)) {
			// Absolute file path
			ans = fileUtil.joinEncodedPath(
				'file:///',
				fileUtil.convertPlainPathToPercentEncoded(path.replaceAll('\\', '/') as PlainPath),
			)
		} else {
			// Relative file path
			ans = new Uri(
				fileUtil.convertPlainPathToPercentEncoded(path.replaceAll('\\', '/') as PlainPath),
				baseUri,
			).toString()
		}
		ans = normalizeUri(ans)
		if (isGlobPattern) {
			ans = this.#unfuckGlobPattern(ans)
		}
		return ans
	}

	static #unfuckGlobPattern(path: string): string {
		for (const [escaped, raw] of this.#GlobSpecialCharMap) {
			path = path.replaceAll(escaped, raw)
		}
		return path
	}
}
