import type { TextDocument } from 'vscode-languageserver-textdocument'
import {
	bigintJsonLosslessReplacer,
	bigintJsonLosslessReviver,
	getOrInsertComputed,
	getSha1,
	Uri,
} from '../common/index.js'
import type { PosRangeLanguageError } from '../source/index.js'
import type { GlobalSymbolTable, UnlinkedSymbolTable } from '../symbol/index.js'
import { SymbolTable } from '../symbol/index.js'
import { ArchiveUriSupporter } from './FileService.js'
import type { RootUriString } from './fileUtil.js'
import { fileUtil } from './fileUtil.js'
import type { Project } from './Project.js'

/**
 * The format version of the cache. Should be increased when any changes that
 * could invalidate the cache are introduced to the Spyglass codebase.
 */
export const LatestCacheVersion = 12

/**
 * Checksums of cached files or roots.
 */
interface Checksums {
	files: Record<string, string>
	roots: Record<RootUriString, string>
	symbolRegistrars: Record<string, string>
}
namespace Checksums {
	export function create(): Checksums {
		return { files: {}, roots: {}, symbolRegistrars: {} }
	}
}

type ErrorCache = Record<string, readonly PosRangeLanguageError[]>

interface CachedImport {
	uri: string
	checksum: string
}

/**
 * Format of cache JSON files.
 */
interface CacheFile {
	checksums: Checksums
	imports: CachedImport[]
	errors: ErrorCache
	projectRoots: string[]
	symbols: UnlinkedSymbolTable
	/**
	 * Format version of the cache. The cache should be invalidated if this number
	 * doesn't match {@link LatestCacheVersion}.
	 */
	version: number
}

interface LoadResult {
	symbols: GlobalSymbolTable
}

interface ValidateResult {
	addedFiles: string[]
	changedFiles: string[]
	removedFiles: string[]
	unchangedFiles: string[]
}

export class CacheService {
	checksums = Checksums.create()
	imports: CachedImport[] = []
	errors: ErrorCache = {}
	#hasValidatedFiles = false

	/**
	 * @param cacheRoot File path to the directory where cache files by Spyglass should be stored.
	 * @param project
	 */
	constructor(private readonly cacheRoot: RootUriString, private readonly project: Project) {
		this.project.on('documentUpdated', async ({ doc, isView }) => {
			if (
				isView || !this.#hasValidatedFiles || this.project.isFromDependency(doc.uri)
				// Do not save checksums for file schemes that we cannot map to disk (e.g. 'untitled:'
				// for untitled files in VS Code)
				|| !(doc.uri.startsWith(ArchiveUriSupporter.Protocol) || doc.uri.startsWith('file:'))
			) {
				return
			}
			try {
				// TODO: Don't update this for every single change.
				this.checksums.files[doc.uri] = await getSha1(doc.getText())
			} catch (e) {
				if (!this.project.externals.error.isKind(e, 'EISDIR')) {
					this.project.logger.error(`[CacheService#hash-file] ${doc.uri}`)
				}
			}
		})
		this.project.on('rootsUpdated', async ({ roots }) => {
			if (!this.#hasValidatedFiles) {
				return
			}
			for (const root of roots) {
				if (this.project.isFromDependency(root)) {
					continue
				}
				try {
					this.checksums.roots[root] = await this.project.fs.hash(root)
				} catch (e) {
					if (!this.project.externals.error.isKind(e, 'EISDIR')) {
						this.project.logger.error(`[CacheService#hash-root] ${root}`, e)
					}
				}
			}
		})
		this.project.on('symbolRegistrarExecuted', ({ id, checksum }) => {
			if (checksum !== undefined) {
				this.checksums.symbolRegistrars[id] = checksum
			}
		})
		this.project.on('documentErrored', ({ uri, errors, isView }) => {
			if (isView || this.project.isFromDependency(uri)) {
				return
			}
			if (errors.length) {
				this.errors[uri] = errors
			} else {
				delete this.errors[uri]
			}
		})
	}

	getErrors(uri: string): readonly PosRangeLanguageError[] {
		return this.errors[uri] ?? []
	}

	#cacheFilePath: string | undefined
	private async getCacheFileUri(): Promise<string> {
		if (!this.#cacheFilePath) {
			const sortedRoots = [...this.project.projectRoots].sort()
			const hash = await getSha1(sortedRoots.join(':'))
			this.#cacheFilePath = new Uri(`symbols/${hash}.json.gz`, this.cacheRoot).toString()
		}
		return this.#cacheFilePath
	}

	async load(): Promise<LoadResult> {
		const ans: LoadResult = { symbols: SymbolTable.create() }
		if (!this.project.config.env.enableSymbolCache || this.project.projectRoots.length === 0) {
			return ans
		}
		const __profiler = this.project.profilers.get('cache#load')
		let filePath: string | undefined
		try {
			filePath = await this.getCacheFileUri()
			this.project.logger.info(`[CacheService#load] symbolCachePath = ${filePath}`)
			const cache = (await fileUtil.readGzippedJson(
				this.project.externals,
				filePath,
				bigintJsonLosslessReviver,
			)) as CacheFile
			__profiler.task('Read File')
			if (cache.version === LatestCacheVersion) {
				if (
					!Array.isArray(cache.imports)
					|| !cache.imports.every(entry =>
						typeof entry?.uri === 'string' && typeof entry.checksum === 'string'
					)
				) {
					throw new Error('Invalid symbol cache imports')
				}
				const symbols = SymbolTable.link(cache.symbols)
				const errors = Object.fromEntries(
					Object.entries(cache.errors ?? {}).filter(([, errors]) => errors.length),
				)
				this.checksums = cache.checksums
				this.imports = cache.imports
				this.errors = errors
				ans.symbols = symbols
				__profiler.task('Link Symbols')
			} else {
				this.project.logger.info(
					`[CacheService#load] Unsupported cache format ${cache.version}; expected ${LatestCacheVersion}`,
				)
			}
		} catch (e) {
			if (!this.project.externals.error.isKind(e, 'ENOENT')) {
				this.project.logger.error('[CacheService#load] ', e)
			}
		}
		__profiler.finalize()
		return ans
	}

	async validate(): Promise<ValidateResult> {
		const ans: ValidateResult = {
			addedFiles: [],
			changedFiles: [],
			removedFiles: [],
			unchangedFiles: [],
		}

		const unchangedRoots: string[] = []
		for (const [uri, checksum] of Object.entries(this.checksums.roots)) {
			try {
				const hash = await this.project.fs.hash(uri)
				if (hash === checksum) {
					unchangedRoots.push(uri)
				}
			} catch (e) {
				if (!this.project.externals.error.isKind(e, 'EISDIR')) {
					this.project.logger.error(`[CacheService#hash-file] ${uri}`)
				}
				// Failed calculating hash. Assume the root has changed.
			}
		}

		for (const [uri, checksum] of Object.entries(this.checksums.files)) {
			if (this.project.isFromDependency(uri)) {
				delete this.checksums.files[uri]
				ans.removedFiles.push(uri)
				continue
			}
			if (unchangedRoots.some((root) => fileUtil.isSubUriOf(uri, root))) {
				ans.unchangedFiles.push(uri)
				continue
			}
			if (this.project.shouldExclude(uri)) {
				ans.removedFiles.push(uri)
				continue
			}

			try {
				const hash = await this.project.fs.hash(uri)
				if (hash === checksum) {
					ans.unchangedFiles.push(uri)
				} else {
					ans.changedFiles.push(uri)
				}
			} catch (e) {
				if (
					this.project.externals.error.isKind(e, 'ENOENT')
					|| this.project.externals.error.isKind(e, 'EISDIR')
				) {
					ans.removedFiles.push(uri)
				} else {
					this.project.logger.error(`[CacheService#validate] ${uri}`, e)
					// Assume the file has changed.
					ans.changedFiles.push(uri)
				}
			}
		}

		for (const uri of this.project.getTrackedFiles()) {
			if (!this.project.isFromDependency(uri) && !(uri in this.checksums.files)) {
				ans.addedFiles.push(uri)
			}
		}

		this.#hasValidatedFiles = true

		return ans
	}

	/**
	 * @returns If the cache file was saved successfully.
	 */
	async save(): Promise<boolean> {
		if (!this.project.config?.env.enableSymbolCache || this.project.projectRoots.length === 0) {
			return false
		}
		const __profiler = this.project.profilers.get('cache#save')
		let filePath: string | undefined
		try {
			filePath = await this.getCacheFileUri()
			const origins = new Map<string, boolean>()
			const cache: CacheFile = {
				version: LatestCacheVersion,
				projectRoots: this.project.projectRoots,
				checksums: this.checksums,
				imports: this.imports,
				symbols: this.project.symbolStorage.getProjectSymbols(uri =>
					getOrInsertComputed(origins, uri, key => this.project.isFromDependency(key))
				),
				errors: Object.fromEntries(
					Object.entries(this.errors).filter(([, errors]) => errors.length),
				),
			}
			__profiler.task('Unlink Symbols')

			await fileUtil.writeGzippedJson(
				this.project.externals,
				filePath,
				cache,
				bigintJsonLosslessReplacer,
			)
			__profiler.task('Write File').finalize()

			return true
		} catch (e) {
			this.project.logger.error(`[CacheService#save] path = ${filePath}`, e)
		}
		return false
	}

	async hasFileChangedSinceCache(doc: TextDocument): Promise<boolean> {
		return (this.checksums.files[doc.uri] !== (await getSha1(doc.getText())))
	}

	reset(): LoadResult {
		this.#hasValidatedFiles = false
		this.checksums = Checksums.create()
		this.imports = []
		this.errors = {}
		return { symbols: SymbolTable.create() }
	}
}
