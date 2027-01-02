import picomatch from 'picomatch'
import { ResourceLocation } from '../../common/index.js'
import type { VisibilityRule } from '../Symbol.js'

export type ResourceLocationResolver = (uri: string) => ResourceLocation | undefined

/** @returns `true` if the given URI matches any of the specified visibility rules. */
export function matchesVisibility(
	rules: readonly VisibilityRule[],
	uri: string,
	location?: Omit<ResourceLocation, 'isTag'>,
): boolean {
	for (const rule of rules) {
		if (rule.uri !== undefined && rule.uri !== uri) {
			continue
		}
		const { namespace, path } = rule
		if (namespace !== undefined || path !== undefined) {
			if (
				!location
				|| (namespace !== undefined
					&& namespace !== (location.namespace ?? ResourceLocation.DefaultNamespace))
			) {
				continue
			}
			if (path !== undefined && !matchesPath(resourcePath(location), path)) {
				continue
			}
		}
		if (rule.glob === undefined || matchesGlob(rule.glob, uri)) {
			return true
		}
	}
	return false
}

function matchesPath(identifier: string, path: string): boolean {
	return identifier === path || identifier.startsWith(path)
			&& (path === '' || path.endsWith('/') || identifier[path.length] === '/')
}

const MaxCachedGlobs = 2048
const globCaches = new Map<string, (uri: string) => boolean>()
function matchesGlob(pattern: string, uri: string): boolean {
	if (!pattern) {
		return false
	}
	let matches = globCaches.get(pattern)
	if (!matches) {
		const glob = picomatch(pattern, { dot: true })
		let lastUri: string | undefined
		let lastResult = false
		matches = uri => {
			if (uri !== lastUri) {
				lastUri = uri
				lastResult = glob(uri)
			}
			return lastResult
		}
		if (globCaches.size >= MaxCachedGlobs) {
			globCaches.delete(globCaches.keys().next().value!)
		}
		globCaches.set(pattern, matches)
	}
	return matches(uri)
}

const joinedPaths = new WeakMap<readonly string[], string>()
function resourcePath(location: Omit<ResourceLocation, 'isTag'>): string {
	const path = location.path
	if (!Object.isFrozen(path)) {
		return path.join(ResourceLocation.PathSep)
	}
	let joined = joinedPaths.get(path)
	if (joined === undefined) {
		joined = path.join(ResourceLocation.PathSep)
		joinedPaths.set(path, joined)
	}
	return joined
}
