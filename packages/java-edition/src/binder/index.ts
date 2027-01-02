import type {
	CheckerContext,
	Config,
	ContextBase,
	FileCategory,
	MetaRegistry,
	PercentEncodedPath,
	PlainPath,
	ResourceLocation,
	RootUriString,
	TaggableResourceLocationCategory,
	UriBinder,
	UriBinderContext,
	UriBuilder,
	UriPredicate,
} from '@spyglassmc/core'
import {
	ErrorSeverity,
	fileUtil,
	Range,
	TaggableResourceLocationCategories,
} from '@spyglassmc/core'
import { localeQuote, localize } from '@spyglassmc/locales'
import { ReleaseVersion } from '../dependency/index.js'

interface Resource {
	path: string
	category: FileCategory
	ext: `.${string}`
	pack: 'data' | 'assets'
	identifier?: string
	since?: ReleaseVersion
	until?: ReleaseVersion
}

const Resources = new Map<string, Resource[]>()
let resourceRevision = 0

function resource(path: string, resource: Partial<Resource> & { category: FileCategory }): void
function resource(path: FileCategory, resource: Partial<Resource>): void
function resource(path: string, resource: Partial<Resource> = {}) {
	resourceRevision++
	const previous = Resources.get(path) ?? []
	Resources.set(path, [
		...previous,
		{
			path,
			category: resource.category ?? path as FileCategory,
			ext: resource.ext ?? '.json',
			pack: resource.pack ?? 'data',
			...resource,
		},
	])
}

// Pre-1.21 data pack plurals
resource('advancements', { category: 'advancement', until: '1.21' })
resource('functions', { category: 'function', until: '1.21', ext: '.mcfunction' })
resource('item_modifiers', { category: 'item_modifier', since: '1.17', until: '1.21' })
resource('loot_tables', { category: 'loot_table', until: '1.21' })
resource('predicates', { category: 'predicate', until: '1.21' })
resource('recipes', { category: 'recipe', until: '1.21' })
resource('structures', { category: 'structure', until: '1.21', ext: '.nbt' })
resource('tags/blocks', { category: 'tag/block', until: '1.21' })
resource('tags/entity_types', { category: 'tag/entity_type', until: '1.21' })
resource('tags/fluids', { category: 'tag/fluid', until: '1.21' })
resource('tags/functions', { category: 'tag/function', until: '1.21' })
resource('tags/game_events', { category: 'tag/game_event', since: '1.17', until: '1.21' })
resource('tags/items', { category: 'tag/item', until: '1.21' })

// Post-1.21 data pack non-plurals
resource('advancement', { since: '1.21' })
resource('function', { since: '1.21', ext: '.mcfunction' })
resource('item_modifier', { since: '1.21' })
resource('loot_table', { since: '1.21' })
resource('predicate', { since: '1.21' })
resource('recipe', { since: '1.21' })
resource('structure', { since: '1.21', ext: '.nbt' })
resource('tags/block', { category: 'tag/block', since: '1.21' })
resource('tags/entity_type', { category: 'tag/entity_type', since: '1.21' })
resource('tags/fluid', { category: 'tag/fluid', since: '1.21' })
resource('tags/function', { category: 'tag/function', since: '1.21' })
resource('tags/game_event', { category: 'tag/game_event', since: '1.21' })
resource('tags/item', { category: 'tag/item', since: '1.21' })

// Data pack
resource('banner_pattern', { since: '1.20.5' })
resource('block_sound_set', { since: '26.4' })
resource('block_transformer', { since: '26.3' })
resource('cat_sound_variant', { since: '26.1' })
resource('cat_variant', { since: '1.21.5' })
resource('chat_type', { since: '1.19' })
resource('chicken_sound_variant', { since: '26.1' })
resource('chicken_variant', { since: '1.21.5' })
resource('context_float_provider', { since: '26.3' })
resource('context_int_provider', { since: '26.3' })
resource('cow_sound_variant', { since: '26.1' })
resource('cow_variant', { since: '1.21.5' })
resource('decorated_pot_pattern', { since: '26.3' })
resource('damage_type', { since: '1.19.4' })
resource('dialog', { since: '1.21.6' })
resource('dispense_behavior', { since: '26.4' })
resource('enchantment', { since: '1.21' })
resource('enchantment_provider', { since: '1.21' })
resource('frog_variant', { since: '1.21.5' })
resource('instrument', { since: '1.21.2' })
resource('jukebox_song', { since: '1.21' })
resource('painting_variant', { since: '1.21' })
resource('pig_sound_variant', { since: '26.1' })
resource('pig_variant', { since: '1.21.5' })
resource('slot_source', { since: '26.3' })
resource('sulfur_cube_archetype', { since: '26.2' })
resource('test_instance', { since: '1.21.5' })
resource('test_environment', { since: '1.21.5' })
resource('timeline', { since: '1.21.11' })
resource('trade_set', { since: '26.1' })
resource('trial_spawner', { since: '1.21.2' })
resource('trim_pattern', { since: '1.19.4' })
resource('trim_material', { since: '1.19.4' })
resource('villager_trade', { since: '26.1' })
resource('wolf_sound_variant', { since: '1.21.5' })
resource('wolf_variant', { since: '1.20.5' })
resource('world_clock', { since: '26.1' })
resource('zombie_nautilus_variant', { since: '1.21.11' })

// Worldgen
resource('dimension', { since: '1.16' })
resource('dimension_type', { since: '1.16' })
resource('worldgen/biome', { since: '1.16.2' })
resource('worldgen/block_state_provider', { since: '26.3' })
resource('worldgen/carver', { since: '26.3' })
resource('worldgen/configured_carver', { since: '1.16.2', until: '26.3' })
resource('worldgen/configured_feature', { since: '1.16.2', until: '26.3' })
resource('worldgen/configured_structure_feature', { since: '1.16.2', until: '1.19' })
resource('worldgen/configured_surface_builder', { since: '1.16.2', until: '1.18' })
resource('worldgen/density_function', { since: '1.18.2' })
resource('worldgen/feature', { since: '26.3' })
resource('worldgen/flat_level_generator_preset', { since: '1.19' })
resource('worldgen/material_condition', { since: '26.3' })
resource('worldgen/material_rule', { since: '26.3' })
resource('worldgen/multi_noise_biome_source_parameter_list', { since: '1.19.4' })
resource('worldgen/noise', { since: '1.18' })
resource('worldgen/noise_settings', { since: '1.16.2' })
resource('worldgen/placed_feature', { since: '1.18' })
resource('worldgen/processor_list', { since: '1.16.2' })
resource('worldgen/structure', { since: '1.19' })
resource('worldgen/structure_set', { since: '1.18.2' })
resource('worldgen/template_pool', { since: '1.16.2' })
resource('worldgen/world_preset', { since: '1.19' })

// Tags
const NonTaggableRegistries = new Set<TaggableResourceLocationCategory>([
	// Legacy plural paths
	'block',
	'fluid',
	'function',
	'game_event',
	'item',
	// Removed before 1.18
	'worldgen/block_placer_type',
	'worldgen/surface_builder',
])
for (const registry of TaggableResourceLocationCategories) {
	if (NonTaggableRegistries.has(registry)) {
		continue
	}
	resource(`tags/${registry}`, { category: `tag/${registry}`, since: '1.18' })
}

// Resource pack
resource('atlases', { pack: 'assets', category: 'atlas', since: '1.19.3' })
resource('blockstates', { pack: 'assets', category: 'block_definition' })
resource('equipment', { pack: 'assets', since: '1.21.4' })
resource('font', { pack: 'assets', since: '1.16' })
resource('font', { pack: 'assets', category: 'font/ttf', since: '1.16', ext: '.ttf' })
resource('font', { pack: 'assets', category: 'font/otf', since: '1.16', ext: '.otf' })
resource('font', { pack: 'assets', category: 'font/unihex', since: '1.20', ext: '.zip' })
resource('items', { pack: 'assets', category: 'item_definition', since: '1.21.4' })
resource('lang', { pack: 'assets' })
resource('models', { pack: 'assets', category: 'model' })
resource('models/equipment', {
	pack: 'assets',
	category: 'equipment',
	since: '1.21.2',
	until: '1.21.4',
})
resource('particles', { pack: 'assets', category: 'particle' })
resource('post_effect', { pack: 'assets', since: '1.21.2' })
resource('shaders/post', { pack: 'assets', category: 'post_effect', until: '1.21.2' })
resource('shaders', { pack: 'assets', category: 'shader' })
resource('shaders', { pack: 'assets', category: 'shader/fragment', ext: '.fsh' })
resource('shaders', { pack: 'assets', category: 'shader/vertex', ext: '.vsh' })
resource('sounds', { pack: 'assets', category: 'sound', ext: '.ogg' })
resource('textures', { pack: 'assets', category: 'texture', ext: '.png' })
resource('textures', { pack: 'assets', category: 'texture_meta', ext: '.png.mcmeta' })
resource('waypoint_style', { pack: 'assets', since: '1.21.6' })

resource('lang', { pack: 'assets', category: 'lang/deprecated', identifier: 'deprecated' })
resource('', { pack: 'assets', category: 'sounds', identifier: 'sounds' })
resource('', {
	pack: 'assets',
	category: 'regional_compliancies',
	identifier: 'regional_compliancies',
})
resource('', { pack: 'assets', category: 'gpu_warnlist', identifier: 'gpu_warnlist' })

export function* getResources() {
	for (const resources of Resources.values()) {
		yield* resources
	}
	return undefined
}

export function* getRels(
	uri: string,
	rootUris: readonly RootUriString[],
): Generator<PlainPath, undefined, unknown> {
	yield* fileUtil.getRels(uri, rootUris)

	const parts = uri.split('/')
	for (let i = parts.length - 2; i >= 0; i--) {
		if (parts[i] === 'data' || parts[i] === 'assets') {
			// `parts` comes from `uri`, which is percent-encoded. It's still percent-encoded after
			// split, slice, and join.
			const nextParts = parts.slice(i).join('/') as PercentEncodedPath
			yield fileUtil.convertPercentEncodedPathToPlain(nextParts)
		}
	}

	return undefined
}

export function* getRoots(
	uri: string,
	rootUris: readonly RootUriString[],
): Generator<RootUriString, undefined, unknown> {
	yield* fileUtil.getRoots(uri, rootUris)

	const parts = uri.split('/')
	for (let i = parts.length - 2; i >= 0; i--) {
		if (parts[i] === 'data' || parts[i] === 'assets') {
			yield `${parts.slice(0, i).join('/')}/`
		}
	}

	return undefined
}

interface ResourceInstance extends Resource {
	namespace: string
	identifier: string
}

function getCandidateResourcesForRel(rel: PlainPath): ResourceInstance[] {
	const parts = rel.split('/')
	if (parts.length < 3) {
		return []
	}
	const [pack, namespace, ...rest] = parts
	if (pack !== 'data' && pack !== 'assets') {
		return []
	}
	const candidateResources: ResourceInstance[] = []
	if (rest.length === 1) {
		const resources = Resources.get('')
		for (const res of resources ?? []) {
			if (res.pack !== pack) {
				continue
			}
			let identifier = rest[0]
			if (!identifier.endsWith(res.ext)) {
				continue
			}
			identifier = identifier.slice(0, -res.ext.length)
			if (res.identifier && identifier !== res.identifier) {
				continue
			}
			candidateResources.push({ ...res, namespace, identifier })
		}
	}
	for (let i = 1; i < rest.length; i += 1) {
		const resources = Resources.get(rest.slice(0, i).join('/'))
		for (const res of resources ?? []) {
			if (res.pack !== pack) {
				continue
			}
			let identifier = rest.slice(i).join('/')
			if (!identifier.endsWith(res.ext)) {
				continue
			}
			identifier = identifier.slice(0, -res.ext.length)
			if (res.identifier && identifier !== res.identifier) {
				continue
			}
			candidateResources.push({ ...res, namespace, identifier })
		}
	}
	return candidateResources
}

export function dissectUri(uri: string, ctx: ContextBase) {
	const rels = getRels(uri, ctx.roots)
	const release = ctx.project['loadedVersion'] as ReleaseVersion | undefined
	if (!release) {
		return undefined
	}

	for (const rel of rels) {
		const candidateResources = getCandidateResourcesForRel(rel)
		if (candidateResources.length === 0) {
			continue
		}
		// Finding the last, because that will be the deepest match
		let res = candidateResources.findLast((res) => matchVersion(release, res.since, res.until))
		if (res !== undefined) {
			return { ok: true, ...res, expected: undefined }
		}
		// Try to find the expected path that matches the current version
		res = candidateResources[candidateResources.length - 1]
		let expected: string | undefined = undefined
		for (const [path, others] of Resources) {
			for (const other of others) {
				if (other.category !== res.category) {
					continue
				}
				if (matchVersion(release, other.since, other.until)) {
					expected = path
					break
				}
			}
		}
		return { ok: false, ...res, expected }
	}

	return undefined
}

export const uriBinder: UriBinder = (uris: readonly string[], ctx: UriBinderContext) => {
	for (const uri of uris) {
		const parts = dissectUri(uri, ctx)
		if (parts) {
			ctx.symbols.query(uri, parts.category, `${parts.namespace}:${parts.identifier}`)
				.enter({
					usage: { type: 'definition', fromFile: true },
				})
		}
	}
}

export function registerCustomResources(config: Config) {
	for (const [path, res] of Object.entries(config.env.customResources)) {
		resource(path, { ...res, category: res.category as FileCategory })
	}
}

function matchVersion(
	target: ReleaseVersion,
	since: ReleaseVersion | undefined,
	until: ReleaseVersion | undefined,
): boolean {
	if (since && ReleaseVersion.cmp(target, since) < 0) {
		return false
	}
	if (until && ReleaseVersion.cmp(until, target) <= 0) {
		return false
	}
	return true
}

export function reportDissectError(
	realPath: string,
	expectedPath: string | undefined,
	ctx: CheckerContext,
) {
	const release = ctx.project['loadedVersion'] as ReleaseVersion | undefined
	if (!release) {
		return
	}
	if (expectedPath) {
		ctx.err.report(
			localize(
				'java-edition.binder.wrong-folder',
				localeQuote(realPath),
				release,
				localeQuote(expectedPath),
			),
			Range.Beginning,
			ErrorSeverity.Hint,
		)
	} else {
		ctx.err.report(
			localize(
				'java-edition.binder.wrong-version',
				localeQuote(realPath),
				release,
			),
			Range.Beginning,
			ErrorSeverity.Hint,
		)
	}
}

function uriBuilder(resources: Resource[]): UriBuilder {
	return (identifier, ctx) => {
		const root = getRoots(ctx.doc.uri, ctx.roots).next().value
		if (!root) {
			return undefined
		}
		const release = ctx.project['loadedVersion'] as ReleaseVersion | undefined
		if (!release) {
			return undefined
		}
		const resource = resources.find(r => matchVersion(release, r.since, r.until))
		if (!resource) {
			return undefined
		}
		const sepIndex = identifier.indexOf(':')
		const namespace = sepIndex > 0 ? identifier.slice(0, sepIndex) : 'minecraft'
		const path = identifier.slice(sepIndex + 1)
		return `${root}${resource.pack}/${namespace}/${resource.path}/${path}${resource.ext}`
	}
}

export function registerUriBuilders(meta: MetaRegistry) {
	const resourcesByCategory = new Map<string, Resource[]>()
	for (const resource of getResources()) {
		resourcesByCategory.set(resource.category, [
			...resourcesByCategory.get(resource.category) ?? [],
			resource,
		])
	}
	for (const [category, resources] of resourcesByCategory.entries()) {
		meta.registerUriBuilder(category, uriBuilder(resources))
	}
}

/**
 * Returns true for file URIs that belong to any known resource category. No version check is
 * performed as we would like to provide errors even for files in the wrong folder or files for the
 * wrong version.
 */
export const jeFileUriPredicate: UriPredicate = (uri, ctx) => {
	const rels = [...getRels(uri, ctx.roots)]
	return rels.some((rel) => getCandidateResourcesForRel(rel).length > 0)
}

const MaxCachedResourceLocations = 512

export function registerResourceLocationResolver(meta: MetaRegistry): void {
	const locations = new Map<string, ResourceLocation | undefined>()
	let previousRoots: readonly RootUriString[] | undefined
	let previousVersion: string | undefined
	let previousRevision = -1
	let previousProject: ContextBase['project'] | undefined
	meta.resolveResourceLocation = (uri, ctx) => {
		const version = ctx.project['loadedVersion']
		if (
			ctx.roots !== previousRoots || version !== previousVersion
			|| ctx.project !== previousProject || resourceRevision !== previousRevision
		) {
			locations.clear()
			previousRoots = ctx.roots
			previousVersion = version
			previousProject = ctx.project
			previousRevision = resourceRevision
		}
		let location = locations.get(uri)
		if (location || locations.has(uri)) {
			return location
		}
		try {
			const parts = dissectUri(uri, ctx)
			if (parts) {
				location = Object.freeze({
					namespace: parts.namespace,
					path: Object.freeze(parts.identifier.split('/')),
					isTag: parts.category.startsWith('tag/'),
				})
			}
		} catch (error) {
			if (!(error instanceof URIError)) {
				throw error
			}
		}
		if (locations.size >= MaxCachedResourceLocations) {
			locations.delete(locations.keys().next().value!)
		}
		locations.set(uri, location)
		return location
	}
}
