import { getSha1 } from '../common/index.js'
import type { SymbolLocation, SymbolStorage, SymbolUsageType, SymbolView } from '../symbol/index.js'
import { ArchiveUriSupporter, FileUriSupporter } from './FileService.js'
import { fileUtil, type RootUriString } from './fileUtil.js'
import type { Project } from './Project.js'

const DependencyHashConcurrency = 16

export type DependencySource =
	| { type: 'directory'; uri: string }
	| { type: 'tarball-file'; uri: string; stripLevel?: number }
	| { type: 'tarball-ram'; name: string; data: Uint8Array<ArrayBuffer>; stripLevel?: number }

export type DependencyKey = `@${string}`
export namespace DependencyKey {
	export function is(value: string): value is DependencyKey {
		return value.startsWith('@')
	}
}

export type DependencyProvider = () => PromiseLike<DependencySource> | DependencySource

export class ProjectDependency {
	state: 'pending' | 'binding' | 'imported' | 'failed' = 'pending'
	/** Its private symbol storage. Dropped once binding finishes. */
	storage?: SymbolStorage

	get failed(): boolean {
		return this.state === 'failed'
	}

	constructor(
		readonly root: RootUriString,
		readonly files: readonly string[],
		readonly checksum: string,
	) {}
}

interface DependencyBinder {
	bindUris(uris: readonly string[], storage: SymbolStorage): void
	bindFile(uri: string, storage: SymbolStorage): Promise<void>
}

export class DependencyManager {
	readonly #packages = new Map<RootUriString, ProjectDependency>()
	readonly #files = new Map<string, ProjectDependency>()
	#rootsByDepth: RootUriString[] = []
	readonly #ownerCache = new Map<string, ProjectDependency | 'ignored' | undefined>()
	readonly #started = new Set<string>()
	#binder?: DependencyBinder

	constructor(private readonly project: Project) {}

	get dependencies(): readonly Readonly<ProjectDependency>[] {
		return [...this.#packages.values()]
	}

	get roots(): Iterable<RootUriString> {
		return this.#packages.keys()
	}

	get files(): Iterable<string> {
		return this.#files.keys()
	}

	#lookupOwner(uri: string): ProjectDependency | 'ignored' | undefined {
		const owner = this.#files.get(uri)
		if (owner || !this.#rootsByDepth.length) {
			return owner
		}
		if (this.#ownerCache.has(uri)) {
			return this.#ownerCache.get(uri)
		}
		const root = this.#rootsByDepth.find(root => fileUtil.isSubUriOf(uri, root))
		const result = root === undefined ? undefined : this.#packages.get(root) ?? 'ignored'
		this.#ownerCache.set(uri, result)
		return result
	}

	getOwningDependency(uri: string): Readonly<ProjectDependency> | undefined {
		const owner = this.#lookupOwner(uri)
		return owner === 'ignored' ? undefined : owner
	}

	/** Whether the URI belongs to a dependency root, including an ignored one. */
	hasDependencyRoot(uri: string): boolean {
		return this.#lookupOwner(uri) !== undefined
	}

	isIgnored(uri: string): boolean {
		return this.#lookupOwner(uri) === 'ignored'
	}

	async discover(): Promise<void> {
		const { config, meta, fs, externals, logger } = this.project
		const inputs: DependencySource[] = []
		for (const input of config.env.dependencies) {
			try {
				if (DependencyKey.is(input)) {
					const provider = meta.getDependencyProvider(input)
					if (!provider) {
						throw new Error(`Unknown dependency key: ${input}`)
					}
					inputs.push(await provider())
				} else {
					const stats = await externals.fs.stat(input)
					if (stats.isDirectory()) {
						inputs.push({ type: 'directory', uri: input })
					} else if (stats.isFile()) {
						inputs.push({ type: 'tarball-file', uri: input })
					} else {
						throw new Error('Unsupported file entry type')
					}
				}
			} catch (error) {
				logger.error(`[DependencyManager] Bad dependency “${input}”`, error)
			}
		}
		fs.register('file:', await FileUriSupporter.create(inputs, externals, logger), true)
		fs.register(
			ArchiveUriSupporter.Protocol,
			await ArchiveUriSupporter.create(inputs, externals, logger),
			true,
		)

		const configured = inputs.map(input =>
			input.type === 'directory'
				? FileUriSupporter.rootFor(input.uri)
				: ArchiveUriSupporter.rootFor(input)
		)
		const available = new Set(fs.listRoots())
		const roots = new Map<RootUriString, string[]>()
		for (const root of [...configured, ...available]) {
			if (available.has(root)) {
				roots.set(root, [])
			}
		}
		const byDepth = [...roots.keys()].sort((a, b) => b.length - a.length)
		const files = new Set<string>()
		for (const uri of fs.listFiles()) {
			if (files.has(uri) || this.project.shouldExclude(uri)) {
				continue
			}
			const root = byDepth.find(root => fileUtil.isSubUriOf(uri, root))
			if (root) {
				roots.get(root)!.push(uri)
				files.add(uri)
			}
		}
		const hashes = new Map<string, string>()
		const pending = files.values()
		const hashFiles = async () => {
			for (const uri of pending) {
				try {
					hashes.set(uri, await fs.hash(uri))
				} catch (error) {
					logger.error(`[DependencyManager] Failed hashing ${uri}`, error)
				}
			}
		}
		await Promise.all(
			Array.from({ length: Math.min(files.size, DependencyHashConcurrency) }, hashFiles),
		)
		const seen = new Set<string>()
		for (const [root, paths] of roots) {
			const checksum = paths.every(uri => hashes.has(uri))
				? await getSha1(
					JSON.stringify(paths.sort().map(uri => [uri.slice(root.length), hashes.get(uri)])),
				)
				: undefined
			if (!checksum || seen.has(checksum)) {
				continue
			}
			seen.add(checksum)
			const pkg = new ProjectDependency(root, paths.sort(meta.uriSorter), checksum)
			this.#packages.set(root, pkg)
			for (const uri of paths) {
				this.#files.set(uri, pkg)
			}
		}
		this.#rootsByDepth = byDepth
		this.#ownerCache.clear()
		for (const [root, paths] of roots) {
			if (!this.#packages.has(root)) {
				for (const uri of paths) {
					this.project.emit('documentErrored', { uri, errors: [] })
				}
			}
		}
	}

	get changed(): boolean {
		const previous = this.project.cacheService.imports
		return previous.length !== this.#packages.size
			|| this.dependencies.some(({ root, checksum }, i) =>
				root !== previous[i].uri || checksum !== previous[i].checksum
			)
	}

	/** Create a disposable editor view over the published symbols */
	createView(uri: string): SymbolStorage {
		return this.project.symbolStorage.createView(uri, this.getOwningDependency(uri)?.checksum)
	}

	getLocations(
		view: SymbolView,
		uri: string,
		types: readonly SymbolUsageType[],
	): SymbolLocation[] {
		const imported = this.project.symbolStorage.getImportedUsageContainer(view.symbol, uri)
		const result: SymbolLocation[] = []
		for (const type of types) {
			const own = view[type] ?? []
			const other = imported?.[type]
			if (!other?.length) {
				for (const location of own) {
					result.push(location)
				}
				continue
			}
			const seen = new Set<string>()
			for (const list of [own, other]) {
				for (const location of list) {
					const key = JSON.stringify([location.uri, location.range, location.posRange])
					if (!seen.has(key)) {
						seen.add(key)
						result.push(location)
					}
				}
			}
		}
		return result
	}

	async ensureBindingStarted(uri: string): Promise<void> {
		const pkg = this.#files.get(uri)
		const binder = this.#binder
		if (!pkg || !binder || pkg.failed || this.#started.has(uri)) {
			return
		}
		const storage = bindShared(uri) ? this.project.symbolStorage : pkg.storage
		if (!storage) {
			return
		}
		this.#started.add(uri)
		try {
			await binder.bindFile(uri, storage)
		} catch (error) {
			this.project.logger.error(`[DependencyManager] Failed binding ${uri}`, error)
			pkg.state = 'failed'
			if (!pkg.storage) {
				this.#clearSharedMcdoc(pkg)
			}
		}
	}

	async bind(binder: DependencyBinder): Promise<void> {
		const { cacheService } = this.project
		this.#binder = binder
		try {
			this.#registerShared(binder)
			await this.#bindShared()
			await this.#importDependencies(binder)
			cacheService.imports = this.dependencies.filter(pkg => pkg.state === 'imported')
				.map(({ root: uri, checksum }) => ({ uri, checksum }))
		} finally {
			this.#binder = undefined
			this.#started.clear()
		}
	}

	#registerShared(binder: DependencyBinder): void {
		const { symbolStorage, logger } = this.project
		for (const pkg of this.#packages.values()) {
			const shared = pkg.files.filter(bindShared)
			if (!shared.length) {
				continue
			}
			try {
				binder.bindUris(shared, symbolStorage)
			} catch (error) {
				logger.error(`[DependencyManager] Failed registering modules in ${pkg.root}`, error)
				pkg.state = 'failed'
				this.#clearSharedMcdoc(pkg)
			}
		}
	}

	async #bindShared(): Promise<void> {
		for (const uri of this.files) {
			if (bindShared(uri)) {
				await this.ensureBindingStarted(uri)
			}
		}
	}

	async #importDependencies(binder: DependencyBinder): Promise<void> {
		const { symbolStorage, logger } = this.project
		for (const pkg of this.#packages.values()) {
			if (pkg.failed) {
				continue
			}
			try {
				pkg.state = 'binding'
				pkg.storage = symbolStorage.createDependencyStorage()
				const files = pkg.files.filter(uri => !bindShared(uri))
				binder.bindUris(files, pkg.storage)
				for (const uri of files) {
					await this.ensureBindingStarted(uri)
					if (pkg.failed) {
						break
					}
				}
				if (!pkg.failed) {
					symbolStorage.importDependency(pkg.storage.exportDependency(pkg.checksum))
					pkg.state = 'imported'
				}
			} catch (error) {
				logger.error(`[DependencyManager] Failed importing ${pkg.root}`, error)
				pkg.state = 'failed'
				symbolStorage.removeDependencySymbols(pkg.checksum)
			} finally {
				pkg.storage = undefined
				if (pkg.failed) {
					this.#clearSharedMcdoc(pkg)
				}
			}
		}
	}

	#clearSharedMcdoc(pkg: ProjectDependency): void {
		for (const uri of pkg.files) {
			this.project.symbolStorage.clear({ uri })
		}
	}

	reset(): void {
		if (this.#packages.size) {
			this.project.symbolStorage.removeDependencySymbols()
		}
		for (const pkg of this.#packages.values()) {
			this.#clearSharedMcdoc(pkg)
		}
		this.#files.clear()
		this.#packages.clear()
		this.#ownerCache.clear()
		this.#rootsByDepth = []
	}
}

function bindShared(uri: string): boolean {
	return uri.endsWith('.mcdoc')
}
