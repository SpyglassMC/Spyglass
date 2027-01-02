import rfdc from 'rfdc'
import type { LocalSymbol } from './local.js'
import { cloneMetadata, linkOwned } from './util/link.js'
import { storeUsages } from './util/location.js'
// import { TypedEmitter } from 'tiny-typed-emitter'
import type { TextDocument } from 'vscode-languageserver-textdocument'
import type { DeepReadonly } from '../common/index.js'
import { isIterable } from '../common/index.js'
import { bigintJsonLosslessReplacer, bigintJsonLosslessReviver } from '../common/json.js'
import { Location, type PositionRange, Range, type RangeLike } from '../source/index.js'

// #region Mcdoc Categories
export const McdocCategories = Object.freeze(['mcdoc', 'mcdoc/dispatcher'] as const)
export type McdocCategory = (typeof McdocCategories)[number]
// #endregion

export const SharedSymbolCategories: readonly string[] = McdocCategories

export function isSharedSymbolCategory(category: string): boolean {
	return SharedSymbolCategories.includes(category)
}

// #region Registry Categories
// Data in `java-edition/src/binder/index.ts` may need to be updated when this section is changed.
export const RegistryCategories = Object.freeze(
	[
		'activity',
		'armor_material', // Removed
		'attribute',
		'attribute_type',
		'block',
		'block_entity_type',
		'block_predicate_type',
		'block_type', // Removed
		'chunk_status',
		'command_argument_type',
		'consume_effect_type',
		'context_float_provider_type',
		'context_int_provider_type',
		'context_key_set',
		'creative_mode_tab',
		'custom_stat',
		'data_component_predicate_type',
		'data_component_type',
		'debug_subscription',
		'decorated_pot_pattern', // Removed as registry
		'decorated_pot_patterns', // Removed
		'dialog_action_type',
		'dialog_body_type',
		'dialog_type',
		'dispense_behavior_type',
		'enchantment_effect_component_type',
		'enchantment_entity_effect_type',
		'enchantment_level_based_value_type',
		'enchantment_location_based_effect_type',
		'enchantment_provider_type',
		'enchantment_value_effect_type',
		'entity_sub_predicate_type',
		'entity_type',
		'environment_attribute',
		'float_provider_type',
		'fluid',
		'game_event',
		'game_rule',
		'height_provider_type',
		'incoming_rpc_methods',
		'input_control_type',
		'instrument',
		'int_provider_type',
		'item',
		'item_sub_predicate_type', // Removed
		'loot_condition_type',
		'loot_function_type',
		'loot_nbt_provider_type',
		'loot_number_provider_type', // Removed
		'loot_pool_entry_type',
		'loot_score_provider_type',
		'map_decoration_type',
		'memory_module_type',
		'menu',
		'mob_effect',
		'motive', // Removed
		'number_format_type',
		'outgoing_rpc_methods',
		'particle_type',
		'permission_check_type',
		'permission_type',
		'point_of_interest_type',
		'pos_rule_test',
		'position_source_type',
		'potion',
		'recipe_book_category',
		'recipe_display',
		'recipe_serializer',
		'recipe_type',
		'rule_block_entity_modifier',
		'rule_test',
		'schedule', // Removed
		'sensor_type',
		'slot_display',
		'slot_source_type',
		'sound_event',
		'spawn_condition_type',
		'stat_type',
		'test_environment_definition_type',
		'test_function',
		'test_instance_type',
		'trigger_type',
		'ticket_type',
		'villager_profession',
		'villager_type',
		'worldgen/biome_source',
		'worldgen/block_placer_type', // Removed
		'worldgen/block_state_provider_type',
		'worldgen/carver', // Removed as registry
		'worldgen/carver_type',
		'worldgen/chunk_generator',
		'worldgen/decorator', // Removed
		'worldgen/density_function_type',
		'worldgen/feature', // Removed as registry
		'worldgen/feature_size_type',
		'worldgen/feature_type',
		'worldgen/foliage_placer_type',
		'worldgen/material_condition', // Removed as registry
		'worldgen/material_condition_type',
		'worldgen/material_rule', // Removed as registry
		'worldgen/material_rule_type',
		'worldgen/placement_modifier_type',
		'worldgen/pool_alias_binding',
		'worldgen/root_placer_type',
		'worldgen/structure_feature', // Removed
		'worldgen/structure_piece',
		'worldgen/structure_placement',
		'worldgen/structure_pool_element',
		'worldgen/structure_processor',
		'worldgen/structure_type',
		'worldgen/surface_builder', // Removed
		'worldgen/tree_decorator_type',
		'worldgen/trunk_placer_type',
	] as const,
)
export type RegistryCategory = (typeof RegistryCategories)[number]
// #endregion

// #region Data Pack Categories
export const NormalFileCategories = Object.freeze(
	[
		'advancement',
		'banner_pattern',
		'block_sound_set',
		'block_transformer',
		'cat_sound_variant',
		'cat_variant',
		'chat_type',
		'chicken_sound_variant',
		'chicken_variant',
		'context_float_provider',
		'context_int_provider',
		'cow_sound_variant',
		'cow_variant',
		'damage_type',
		'decorated_pot_pattern',
		'dialog',
		'dimension',
		'dimension_type',
		'dispense_behavior',
		'enchantment',
		'enchantment_provider',
		'frog_variant',
		'function',
		'instrument',
		'item_modifier',
		'jukebox_song',
		'loot_table',
		'painting_variant',
		'pig_sound_variant',
		'pig_variant',
		'predicate',
		'recipe',
		'slot_source',
		'structure',
		'sulfur_cube_archetype',
		'test_environment',
		'test_instance',
		'timeline',
		'trade_set',
		'trial_spawner',
		'trim_material',
		'trim_pattern',
		'villager_trade',
		'wolf_sound_variant',
		'wolf_variant',
		'world_clock',
		'zombie_nautilus_variant',
	] as const,
)
export type NormalFileCategory = (typeof NormalFileCategories)[number]

export const WorldgenFileCategories = Object.freeze(
	[
		'worldgen/biome',
		'worldgen/block_state_provider',
		'worldgen/carver',
		'worldgen/configured_carver', // Removed
		'worldgen/configured_feature', // Removed
		'worldgen/configured_structure_feature', // Removed
		'worldgen/configured_surface_builder', // Removed
		'worldgen/density_function',
		'worldgen/feature',
		'worldgen/flat_level_generator_preset',
		'worldgen/material_condition',
		'worldgen/material_rule',
		'worldgen/multi_noise_biome_source_parameter_list',
		'worldgen/noise',
		'worldgen/noise_settings',
		'worldgen/placed_feature',
		'worldgen/processor_list',
		'worldgen/structure',
		'worldgen/structure_set',
		'worldgen/template_pool',
		'worldgen/world_preset',
	] as const,
)
export type WorldgenFileCategory = (typeof WorldgenFileCategories)[number]

export const TaggableResourceLocationCategories = Object.freeze(
	[...NormalFileCategories, ...RegistryCategories, ...WorldgenFileCategories] as const,
)
export type TaggableResourceLocationCategory = (typeof TaggableResourceLocationCategories)[number]
export namespace TaggableResourceLocationCategory {
	export function is(category: string): category is TaggableResourceLocationCategory {
		return TaggableResourceLocationCategories.includes(
			category as TaggableResourceLocationCategory,
		)
	}
}

export const TagFileCategories = Object.freeze(
	TaggableResourceLocationCategories.map((key) => `tag/${key}` as const),
)
export type TagFileCategory = (typeof TagFileCategories)[number]

export const DataFileCategories = Object.freeze(
	[...NormalFileCategories, ...TagFileCategories, ...WorldgenFileCategories] as const,
)
export type DataFileCategory = (typeof DataFileCategories)[number]

export const DataMiscCategories = Object.freeze(
	[
		'attribute_modifier',
		'bossbar',
		'jigsaw_block_name',
		'random_sequence',
		'storage',
		'stopwatch',
	] as const,
)
export type DataMiscCategory = (typeof DataMiscCategories)[number]

export const DatapackCategories = Object.freeze(
	[
		'attribute_modifier_uuid',
		'objective',
		'player_uuid',
		'score_holder',
		'tag',
		'team',
		...DataFileCategories,
		...DataMiscCategories,
	] as const,
)
export type DatapackCategory = (typeof DatapackCategories)[number]
// #endregion

// #region Resource Pack Categories
export const AssetsFileCategories = Object.freeze(
	[
		'atlas',
		'block_definition', // blockstates
		'equipment',
		'font',
		'font/ttf',
		'font/otf',
		'font/unihex',
		'gpu_warnlist',
		'item_definition', // items
		'lang',
		'lang/deprecated',
		'model',
		'particle',
		'post_effect',
		'regional_compliancies',
		'shader',
		'shader/fragment',
		'shader/vertex',
		'sound',
		'sounds', // sounds.json
		'texture',
		'texture_meta', // *.png.mcmeta
		'waypoint_style',
	] as const,
)
export type AssetsFileCategory = (typeof AssetsFileCategories)[number]

export const AssetsMiscCategories = Object.freeze(
	[
		'texture_slot',
		'shader_target',
		'translation_key',
	] as const,
)
export type AssetsMiscCategory = (typeof AssetsMiscCategories)[number]

export const ResourcepackCategories = Object.freeze(
	[
		...AssetsMiscCategories,
		...AssetsFileCategories,
	] as const,
)
export type ResourcepackCategory = (typeof ResourcepackCategories)[number]
// #endregion

export const FileCategories = Object.freeze(
	[...DataFileCategories, ...AssetsFileCategories] as const,
)
export type FileCategory = (typeof FileCategories)[number]

export const AllCategories = Object.freeze(
	[
		...DatapackCategories,
		...ResourcepackCategories,
		...McdocCategories,
		...RegistryCategories,
	] as const,
)
export type AllCategory = (typeof AllCategories)[number]

export const ResourceLocationCategories = Object.freeze(
	[
		'mcdoc/dispatcher',
		...DataMiscCategories,
		...AssetsMiscCategories,
		...FileCategories,
		...RegistryCategories,
	] as const,
)
export type ResourceLocationCategory = (typeof ResourceLocationCategories)[number]
export namespace ResourceLocationCategory {
	export function is(category: string): category is ResourceLocationCategory {
		return ResourceLocationCategories.includes(category as ResourceLocationCategory)
	}
}

export const enum SymbolAccessType {
	Read,
	Write,
}

//  In descending priority order
export enum SymbolSourceType {
	/** Explicitly declared */
	Explicit,
	/** Contributed through ordinary symbol binding. (default) */
	Regular,
	/** Predefined by a symbol registrar. */
	Builtin,
}

export const SymbolVisibility = {
	/** Visible inside a specific scope. Not exported */
	Private: 0,
	/** Visible inside a specific scope. Exported as dependency */
	Protected: 1,
	/** Visible within the entire project but not exported */
	Internal: 2,
	/** Visible everywhere. Exported as dependency */
	Public: 3,
} as const
export type SymbolVisibility = (typeof SymbolVisibility)[keyof typeof SymbolVisibility]

export type VisibilityRules = readonly [VisibilityRule, ...VisibilityRule[]]

export type SymbolAccess =
	| {
		visibility: typeof SymbolVisibility.Public | typeof SymbolVisibility.Internal
		visibleWithin?: never
	}
	| {
		visibility: typeof SymbolVisibility.Private | typeof SymbolVisibility.Protected
		visibleWithin: VisibilityRules
	}

export type SymbolAccessList = readonly [SymbolAccess, ...SymbolAccess[]]

export interface SymbolPath {
	category: string
	path: readonly string[]
}
export namespace SymbolPath {
	export function fromSymbol(symbol: DeepReadonly<SymbolPath>): SymbolPath
	export function fromSymbol(symbol: DeepReadonly<SymbolPath> | undefined): SymbolPath | undefined
	export function fromSymbol(
		symbol: DeepReadonly<SymbolPath> | undefined,
	): SymbolPath | undefined {
		return symbol ? { category: symbol.category, path: symbol.path } : undefined
	}

	/**
	 * Equivalent {@link SymbolPath}s will always be serialized into the same string value.
	 */
	export function toString(path: SymbolPath): string {
		return JSON.stringify({ category: path.category, path: path.path })
	}
	export function fromString(value: string): SymbolPath {
		return JSON.parse(value)
	}
}

export class SymbolPathCollector {
	readonly #set = new Set<string>()

	add(path: SymbolPath | undefined): void {
		if (!path) {
			return
		}
		this.#set.add(SymbolPath.toString(path))
	}

	has(path: SymbolPath): boolean {
		return this.#set.has(SymbolPath.toString(path))
	}

	collect(): SymbolPath[] {
		return [...this.#set].map(SymbolPath.fromString)
	}
}

export interface SymbolMetadata {
	/** Description of the symbol. */
	desc?: string
	deprecated?: boolean
	/**
	 * Custom information about this symbol that cannot be expressed by other fields.
	 */
	data?: unknown
	/**
	 * A map of related symbols. Only symbols in the global symbol table can be specified here.
	 */
	relations?: { aliasOf?: SymbolPath; [relationship: string]: SymbolPath | undefined }
}

/** A source of metadata. */
export interface SymbolContribution extends DeepReadonly<SymbolMetadata> {
	readonly identifier: string
	readonly source: SymbolSourceType
	readonly origin: { readonly uri: string; readonly contributor?: string }
	readonly importedFrom?: string
	/** From where can this symbol be accessed. List cannot be empty,
	 * each {@link SymbolVisibility} can only appear once. Matching any entry grants access. */
	readonly access: DeepReadonly<SymbolAccessList>
	/** Higher levels take precedence at equal visibility. Defaults to 0. */
	readonly overrideLevel?: number
}

/** Visibility rules. Different checks are ANDed together within a single rule */
export interface VisibilityRule {
	/** Exact document URI */
	uri?: string
	/** Glob pattern matched against the document URI. */
	glob?: string
	/** Exact resource namespace. */
	namespace?: string
	/** Resource path excluding namespace. A trailing slash matches children only. */
	path?: string
}

/** @internal */
export type MutableSymbolUsages = Partial<Record<SymbolUsageType, SymbolLocation[]>>
export type SymbolUsages = DeepReadonly<MutableSymbolUsages>

export const SymbolUsageTypes = Object.freeze(
	['definition', 'declaration', 'implementation', 'reference', 'typeDefinition'] as const,
)

/** The usage type of a symbol
 * - `declaration`: The statement of existence of a symbol.
 * - `implementation`: One way that the symbol may exist.
 * - `definition`: Being both a `declaration` and an `implementation`.
 * - `reference`: A usage of the symbol by some other part.
 * - `typeDefinition`: The type definition.
 */
export type SymbolUsageType = (typeof SymbolUsageTypes)[number]
export namespace SymbolUsageType {
	export function is(value: unknown): value is SymbolUsageType {
		return SymbolUsageTypes.includes(value as SymbolUsageType)
	}
}

export type Symbol = LocalSymbol | GlobalSymbol

export interface SymbolBase<S extends Symbol = Symbol, M extends SymbolMap<S> = SymbolMap<S>> {
	/**
	 * The main category of this {@link Symbol}. Symbols in different categories are definitely
	 * independent with each other. e.g. advancements and functions.
	 */
	category: string
	/** A more specific kind within the category */
	subcategory?: string
	identifier: string
	members?: M
	parentMap: M
	/**
	 * The parent symbol of this symbol. Does not exist if the current symbol is not a member of another symbol.
	 */
	parentSymbol?: S
	path: readonly string[]
	readonly contributions: readonly DeepReadonly<SymbolMetadata>[]
	/** All recorded locations, before applying visibility and ownership rules. */
	readonly usages: SymbolUsages
}

/** @internal Writable during table construction and inside SymbolStorage. */
export interface MutableGlobalSymbol extends SymbolBase<MutableGlobalSymbol, MutableGlobalMap> {
	isLocal?: false
	contributions: SymbolContribution[]
	usages: MutableSymbolUsages
}

export type GlobalSymbol = DeepReadonly<MutableGlobalSymbol>

/** A read-only contextual projection of the symbol */
export interface SymbolView
	extends SymbolUsages, DeepReadonly<SymbolMetadata>, Readonly<SymbolPath>
{
	readonly symbol: Symbol
	readonly identifier: string
	readonly subcategory?: string
}

export interface SymbolLookupResult<S extends Symbol = Symbol> {
	/**
	 * The {@link SymbolMap} that contains the symbol. If `symbol` is `undefined`, this property will be the map that could
	 * potentially store the symbol if it's ever created. `undefined` if no such map exists.
	 */
	parentMap: SymbolMap<S> | undefined
	/**
	 * The {@link Symbol} of which `symbol` is a member. If `symbol` is `undefined`, this property will be the symbol that could
	 * potentially store the symbol as a member if it's ever created. `undefined` if no such symbol exists.
	 */
	parentSymbol: S | undefined
	/**
	 * The {@link Symbol} corresponding to the `path`. `undefined` if no such symbol exists.
	 */
	symbol: S | undefined
}

export function lookupSymbolInTable<S extends Symbol & { members?: SymbolMap<S> }>(
	table: SymbolTable<S>,
	category: string,
	path: readonly string[],
): SymbolLookupResult<S> {
	let parentMap: SymbolMap<S> | undefined = table[category]
	let parentSymbol: S | undefined
	let symbol: S | undefined
	for (let i = 0; i < path.length; i++) {
		symbol = parentMap?.[path[i]]
		if (!symbol) {
			if (i !== path.length - 1) {
				parentSymbol = undefined
				parentMap = undefined
			}
			break
		}
		if (i === path.length - 1) {
			break
		}
		parentSymbol = symbol
		parentMap = symbol.members
	}
	return { parentSymbol, parentMap, symbol }
}

export namespace Symbol {
	export function get(
		table: SymbolTable | Iterable<SymbolTable>,
		category: AllCategory,
		...path: [string, ...string[]]
	): Symbol | undefined {
		if (isIterable(table)) {
			for (const t of table) {
				const result = get(t, category, ...path)
				if (result) {
					return result
				}
			}
			return undefined
		}
		return lookupSymbolInTable(table, category, path).symbol
	}
}

/** Properties of a usage supplied by its contributor. */
export interface SymbolUsageMetadata {
	/** Whether the existence of the file itself defines the symbol. */
	fromFile?: boolean
	/**
	 * @default SymbolAccessType.Read
	 */
	accessType?: SymbolAccessType
	/**
	 * Whether this symbol location should be skipped during renaming.
	 */
	skipRenaming?: boolean
}

/**
 * - `checker`: Contributed by checkers.
 * - `parser`: Contributed by parsers.
 * - `uri_binder`: Contributed by URI binders.
 * - `symbol_registrar/${id}`: Contributed by symbol registrars.
 */
export type SymbolLocationBuiltInContributor =
	| 'checker'
	| 'parser'
	| 'uri_binder'
	| `symbol_registrar/${string}`

interface LocationFields extends SymbolUsageMetadata {
	uri: string
	/**
	 * The range of this symbol usage. It should contain exactly the symbol identifier itself, with no
	 * whitespaces whatsoever included.
	 *
	 * Does not exist for URIs other than file: and archive:.
	 */
	range?: Range
	/**
	 * The same range as `range`, but in `PositionRange` form.
	 *
	 * Does not exist for URIs other than file: and archive:.
	 */
	posRange?: PositionRange
	/**
	 * The range of the full declaration/implementation of this `Symbol`. For example, for the following piece of
	 * mcdoc code,
	 * ```mcdoc
	 * 0123456789012345
	 * struct Foo {}
	 * ```
	 *
	 * The `range` for the Symbol `Foo` is `[7, 10)`, while the `fullRange` for it is `[0, 13)`.
	 *
	 * Does not exist for URIs other than file: and archive:.
	 */
	fullRange?: Range
	/**
	 * The same range as `fullRange`, but in `PositionRange` form.
	 *
	 * Does not exist for URIs other than file: and archive:.
	 */
	fullPosRange?: PositionRange
	/**
	 * What this usage is contributed by.
	 *
	 * For a list of default contributors, see {@link SymbolLocationBuiltInContributor}
	 */
	contributor?: string
}
export type SymbolLocation = DeepReadonly<LocationFields>
export namespace SymbolLocation {
	/**
	 * Records ranges for `file:` and `archive:` documents only. With just a URI, each
	 * recorded range is empty at the start of the document.
	 */
	export function create(
		doc: TextDocument | string,
		range: RangeLike,
		fullRange?: RangeLike,
		contributor?: string,
		additional?: SymbolUsageMetadata,
	): SymbolLocation {
		const uri = typeof doc === 'string' ? doc : doc.uri
		const hasRanges = uri.startsWith('file:') || uri.startsWith('archive:')
		const location: LocationFields = hasRanges ? locate(doc, range) : { uri }
		if (hasRanges && fullRange !== undefined) {
			const full = locate(doc, fullRange)
			location.fullRange = full.range
			location.fullPosRange = full.posRange
		}
		if (contributor) {
			location.contributor = contributor
		}
		if (additional?.accessType !== undefined) {
			location.accessType = additional.accessType
		}
		if (additional?.skipRenaming !== undefined) {
			location.skipRenaming = additional.skipRenaming
		}
		if (additional?.fromFile !== undefined) {
			location.fromFile = additional.fromFile
		}
		return location
	}

	function locate(doc: TextDocument | string, range: RangeLike): Location {
		return typeof doc === 'string'
			? Location.get({ uri: doc })
			: Location.create(doc, Range.get(range))
	}
}

declare const mapBrand: unique symbol
declare const tableBrand: unique symbol

/** @internal */
export type MutableSymbolMap<S extends Symbol> = Record<string, S> & { readonly [mapBrand]: true }

/** @internal */
export function createSymbolMap<S extends Symbol = Symbol>(): MutableSymbolMap<S> {
	return Object.create(null)
}

/** @internal */
export type MutableGlobalMap = MutableSymbolMap<MutableGlobalSymbol>
/** @internal */
export type MutableSymbolTable<S extends Symbol, M extends SymbolMap<S> = MutableSymbolMap<S>> =
	& Partial<Record<AllCategory, M>>
	& Record<string, M | undefined>
	& { readonly [tableBrand]: true }

export type SymbolMap<S extends Symbol = Symbol> = Readonly<MutableSymbolMap<S>>
export type SymbolTable<S extends Symbol = Symbol> = Readonly<MutableSymbolTable<S, SymbolMap<S>>>

export type GlobalSymbolTable = SymbolTable<GlobalSymbol>

export interface UnlinkedSymbol extends
	Omit<
		GlobalSymbol,
		'category' | 'identifier' | 'members' | 'parentMap' | 'parentSymbol' | 'path'
	>
{
	category?: undefined
	identifier?: undefined
	members?: UnlinkedSymbolMap
	parentMap?: undefined
	parentSymbol?: undefined
	path?: undefined
}

export interface UnlinkedSymbolMap {
	[identifier: string]: UnlinkedSymbol
}

export interface UnlinkedSymbolTable extends Partial<Record<AllCategory, UnlinkedSymbolMap>> {
	[category: string]: UnlinkedSymbolMap | undefined
}

export namespace SymbolTable {
	/** Create an empty global symbol table. */
	export function create(): GlobalSymbolTable {
		return Object.create(null)
	}

	/**
	 * The passed-in parameter `table` won't be mutated.
	 *
	 * @returns A copied table with parent links restored.
	 */
	export function link(table: UnlinkedSymbolTable): GlobalSymbolTable {
		const clone = rfdc()
		function copyMap(map: UnlinkedSymbolMap): UnlinkedSymbolMap {
			const result: UnlinkedSymbolMap = Object.create(null)
			for (const [key, { members, ...metadata }] of Object.entries(map)) {
				const copy = clone(metadata)
				result[key] = members ? { ...copy, members: copyMap(members) } : copy
			}
			return result
		}
		const result: UnlinkedSymbolTable = Object.create(null)
		for (const [category, map] of Object.entries(table)) {
			if (map) {
				result[category] = copyMap(map)
			}
		}
		return linkOwned(result)
	}

	function unlinkSymbol(symbol: Symbol): UnlinkedSymbol {
		if (symbol.isLocal) {
			throw new Error('Cannot persist an AST-local symbol in a global table.')
		}
		const {
			category: _category,
			identifier: _identifier,
			parentMap: _parentMap,
			parentSymbol: _parentSymbol,
			path: _path,
			members: _members,
			...metadata
		} = symbol
		return {
			...cloneMetadata({ ...metadata, usages: storeUsages(symbol.usages) }),
			...(symbol.members ? { members: unlinkSymbolMap(symbol.members) } : {}),
		}
	}

	/** Copy one subtree for a document view without following its parent links. */
	export function copyForView(source: Symbol): SymbolMap<GlobalSymbol> {
		const table: UnlinkedSymbolTable = Object.create(null)
		const map: UnlinkedSymbolMap = Object.create(null)
		map[source.identifier] = unlinkSymbol(source)
		table[source.category] = map
		return linkOwned(table)[source.category]!
	}

	function unlinkSymbolMap(map: SymbolMap): UnlinkedSymbolMap {
		const result: UnlinkedSymbolMap = Object.create(null)
		for (const [key, symbol] of Object.entries(map)) {
			result[key] = unlinkSymbol(symbol)
		}
		return result
	}

	/**
	 * The passed-in parameter `table` won't be mutated.
	 *
	 * @returns A copied table without parent links.
	 */
	export function unlink(table: GlobalSymbolTable): UnlinkedSymbolTable {
		const result: UnlinkedSymbolTable = Object.create(null)
		for (const [category, map] of Object.entries(table)) {
			if (map) {
				result[category] = unlinkSymbolMap(map)
			}
		}
		return result
	}

	/**
	 * @returns A serialized string representation of this symbol table. It can be turned back into
	 * a symbol table through the {@link deserialize} method.
	 */
	export function serialize(table: GlobalSymbolTable): string {
		return JSON.stringify(unlink(table), bigintJsonLosslessReplacer)
	}

	/**
	 * @returns The symbol table represented by the string returned by the {@link serialize} method.
	 */
	export function deserialize(json: string): GlobalSymbolTable {
		return link(JSON.parse(json, bigintJsonLosslessReviver))
	}
}

export function importedId(
	checksum: string,
	identifier: string | undefined,
	visibility: SymbolVisibility,
): string {
	return JSON.stringify([checksum, identifier, visibility])
}
