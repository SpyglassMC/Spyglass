import { memfs } from 'memfs'
import assert from 'node:assert/strict'
import type fsp from 'node:fs/promises'
import { describe, it } from 'node:test'
import {
	ConfigService,
	EventDispatcher,
	fileUtil,
	literal,
	Logger,
	Project,
	resourceLocation,
	SymbolService,
	SymbolTable,
	SymbolVisibility,
	UriStore,
	VanillaConfig,
} from '../../lib/index.js'
import type {
	Externals,
	FileWatcher,
	FileWatcherEventMap,
	LiteralNode,
	PosRangeLanguageError,
	ProjectInitializer,
	RootUriString,
} from '../../lib/index.js'
import { getNodeJsExternals } from '../../lib/nodejs.js'

const CacheRoot: RootUriString = 'file:///cache/'
const ProjectRoot: RootUriString = 'file:///root/'
const TestCheckerMessage = 'Test checker error'

/**
 * A {@link FileWatcher} that populates its file store with the files that exist under the watched
 * locations when {@link ready} is called, similarly to the initial scan of the language server's
 * `LspFileWatcher`, and never reports any changes.
 */
class TestFileWatcher extends EventDispatcher<FileWatcherEventMap> implements FileWatcher {
	readonly #externals: Externals
	readonly #locations: readonly RootUriString[]
	readonly #watchedFiles = new UriStore()

	constructor(externals: Externals, locations: readonly RootUriString[]) {
		super()
		this.#externals = externals
		this.#locations = locations
	}

	get watchedFiles(): UriStore {
		return this.#watchedFiles
	}

	async ready(): Promise<void> {
		for (const location of this.#locations) {
			for (const uri of await fileUtil.getAllFiles(this.#externals, location)) {
				this.#watchedFiles.add(uri)
			}
		}
		this.emit('ready', undefined)
	}

	async close(): Promise<void> {}
}

/**
 * Registers a language `spyglasstest` for `.spyglasstest` files, the content of which must be the
 * literal `foo`, along with a checker that always reports {@link TestCheckerMessage}.
 */
const testLanguageInitializer: ProjectInitializer = ({ meta }) => {
	meta.registerLanguage('spyglasstest', {
		extensions: ['.spyglasstest'],
		parser: literal('foo'),
	})
	meta.registerChecker<LiteralNode>('literal', (node, ctx) => {
		ctx.err.report(TestCheckerMessage, node)
	})
}

interface SetupResult {
	errors: Map<string, readonly PosRangeLanguageError[]>
	project: Project
	watcher: TestFileWatcher
}

async function setup(
	files: Record<string, string>,
	initializers: ProjectInitializer[] = [],
): Promise<SetupResult> {
	const { fs } = memfs(files, '/')
	const externals = getNodeJsExternals({
		cacheRoot: CacheRoot,
		logger: Logger.noop(),
		nodeFsp: fs.promises as unknown as typeof fsp,
	})

	const project = new Project({
		cacheRoot: CacheRoot,
		defaultConfig: ConfigService.merge(VanillaConfig, { env: { dependencies: [] } }),
		externals,
		initializers: [testLanguageInitializer, ...initializers],
		logger: Logger.noop(),
		projectRoots: [ProjectRoot],
	})
	const errors = new Map<string, readonly PosRangeLanguageError[]>()
	project.on('documentErrored', ({ uri, errors: documentErrors }) => {
		errors.set(uri, documentErrors)
	})

	await project.init()
	const watcher = new TestFileWatcher(externals, [ProjectRoot])
	await project.ready({ projectRootsWatcher: watcher })

	return { errors, project, watcher }
}

describe('Project', () => {
	it('keeps view-specific metadata when a project symbol has the same name', async () => {
		const uri = 'file:///external/view.spyglasstest'
		const { project } = await setup({ '/root/local.spyglasstest': 'foo' }, [({ meta }) => {
			meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query(ctx.doc, 'test', 'shared').enter({
					contribution: { desc: ctx.doc.uri },
					usage: { type: 'definition', node },
				})
			})
			meta.registerChecker<LiteralNode>('literal', () => {})
		}])
		try {
			const before = SymbolTable.serialize(project.symbolStorage.global)
			await project.onDidOpen(uri, 'spyglasstest', 0, 'foo')
			const viewed = await project.ensureClientManagedChecked(uri)
			assert.ok(viewed)
			const symbol = viewed.node.children[0].symbol
			assert.ok(
				new SymbolService(project.symbolStorage).resolve(symbol, uri)?.definition?.some(
					l => l.uri === uri,
				),
			)
			assert.equal(SymbolTable.serialize(project.symbolStorage.global), before)
		} finally {
			await project.close()
		}
	})
	it('watches project configs but only imports language files', async () => {
		const { project } = await setup({
			'/root/spyglass.json': JSON.stringify({ env: { dependencies: ['file:///dependency/'] } }),
			'/dependency/spyglass.json': '{}',
			'/dependency/.spyglassrc': '{}',
			'/dependency/.spyglassrc.json': '{}',
			'/dependency/data/demo/recipe/spyglass.json': 'foo',
		}, [({ meta }) => {
			meta.registerLanguage('json', {
				extensions: ['.json'],
				uriPredicate: uri => uri.includes('/data/'),
				parser: literal('foo'),
			})
			meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query(ctx.doc, 'recipe', 'demo:spyglass').enter({
					contribution: {},
					usage: { type: 'definition', node },
				})
			})
		}])
		try {
			for (const name of ConfigService.ConfigFileNames) {
				assert.equal(project.shouldExclude(ProjectRoot + name), false)
			}
			const uri = 'file:///dependency/data/demo/recipe/spyglass.json'
			assert.deepEqual([...project.dependencyManager.files], [uri])
			const recipe = project.symbolStorage.global.recipe!['demo:spyglass']
			const view = new SymbolService(project.symbolStorage).resolve(recipe, ProjectRoot)
			assert.equal(view?.definition?.[0].uri, uri)
		} finally {
			await project.close()
		}
	})
	it('keeps archive dependency views separate from project files', async t => {
		const { project } = await setup({
			'/root/spyglass.json': JSON.stringify({ env: { dependencies: ['@first', '@second'] } }),
			'/root/local.spyglasstest': 'foo',
		}, [({ meta, externals }) => {
			externals.archive.decompressBall = async bytes => [{
				path: 'spyglass.json',
				type: 'file',
				mode: 0o644,
				mtime: '',
				data: new TextEncoder().encode('{}'),
			}, {
				path: 'value.spyglasstest',
				type: 'file',
				mode: 0o644,
				mtime: '',
				data: new TextEncoder().encode(bytes[0] === 1 ? 'foo' : 'bar'),
			}]
			for (const [name, id] of [['first', 1], ['second', 2]] as const) {
				meta.registerDependencyProvider(
					`@${name}`,
					() => ({ type: 'tarball-ram', name, data: new Uint8Array([id]) }),
				)
			}
			meta.registerLanguage('spyglasstest', {
				extensions: ['.spyglasstest'],
				parser: literal('foo', 'bar'),
			})
			meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query(ctx.doc, 'function', ctx.doc.uri).enter({
					contribution: {},
					usage: { type: 'definition' },
				})
				node.symbol = ctx.symbols.storage.global.function![ctx.doc.uri]
			})
			meta.registerChecker<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query(ctx.doc, 'random_sequence', 'demo:checked').enter({
					contribution: {},
					usage: { type: 'definition', range: node.range },
				})
			})
		}])
		try {
			assert.equal(project.cacheService.imports.length, 2)
			const originalUri = 'archive://first/value.spyglasstest'
			// memfs refuses creation with a read-only mode before writing the data.
			const writeFile = project.externals.fs.writeFile.bind(project.externals.fs)
			t.mock.method(
				project.externals.fs,
				'writeFile',
				(...[uri, data, options]: Parameters<typeof writeFile>) =>
					writeFile(uri, data, { ...options, mode: 0o666 }),
			)
			const mappedUri = (await project.fs.mapToDisk(originalUri))!
			assert.equal(project.fs.mapFromDisk(mappedUri), originalUri)
			const symbolsBefore = SymbolTable.serialize(project.symbolStorage.global)
			const importsBefore = JSON.stringify(project.cacheService.imports)
			await project.onDidOpen(originalUri, 'spyglasstest', 0, 'bar')
			assert.equal(project.getClientManaged(originalUri), undefined)
			for (let i = 0; i < 2; i++) {
				await project.onDidOpen(mappedUri, 'plaintext', i, 'bar')
				const opened = await project.ensureClientManagedChecked(mappedUri)
				assert.equal(project.symbolStorage.global.random_sequence?.['demo:checked'], undefined)
				assert.equal(opened?.doc.uri, originalUri)
				assert.equal(opened?.doc.getText(), 'foo')
				assert.equal(opened?.node.children[0]?.type, 'literal')
				await project.onDidChange(mappedUri, [{ text: 'bar' }], i + 1)
				assert.equal(project.getClientManaged(mappedUri)?.doc.getText(), 'foo')
				assert.equal(SymbolTable.serialize(project.symbolStorage.global), symbolsBefore)
				assert.equal(JSON.stringify(project.cacheService.imports), importsBefore)
				project.onDidClose(mappedUri)
				assert.equal(await project.ensureClientManagedChecked(mappedUri), undefined)
			}
		} finally {
			await project.close()
		}
	})
	it('isolates directory dependency edits from the project until restart', async () => {
		const uri = 'file:///dependency/value.spyglasstest'
		const files: Record<string, string> = {
			'/root/spyglass.json': JSON.stringify({ env: { dependencies: ['file:///dependency/'] } }),
			'/dependency/value.spyglasstest': 'foo',
		}
		const { project } = await setup(files, [({ meta }) => {
			meta.registerLanguage('spyglasstest', {
				extensions: ['.spyglasstest'],
				parser: literal('foo', 'bar'),
			})
			meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query(ctx.doc, 'test', fileUtil.basename(ctx.doc.uri)).enter({
					contribution: { access: [{ visibility: 3 }], desc: node.value },
					usage: { type: 'declaration', node },
				})
			})
			meta.registerChecker<LiteralNode>('literal', (node, ctx) => {
				ctx.symbols.query({ doc: ctx.doc, node }, 'objective', 'calc.dnt').enter({
					contribution: {},
					usage: { type: 'definition', node },
				})
			})
		}])
		const description = () =>
			new SymbolService(project.symbolStorage).resolve(
				project.symbolStorage.global['test']!['value.spyglasstest'],
				ProjectRoot,
			)?.desc
		try {
			assert.equal(description(), 'foo')
			const symbolsBefore = SymbolTable.serialize(project.symbolStorage.global)
			await project.onDidOpen(uri, 'spyglasstest', 0, 'foo')
			const opened = await project.ensureClientManagedChecked(uri)
			assert.equal(opened?.node.children[0]?.symbol?.identifier, 'calc.dnt')
			assert.equal(SymbolTable.serialize(project.symbolStorage.global), symbolsBefore)
			await project.onDidChange(uri, [{ text: 'bar' }], 1)
			assert.equal((await project.ensureClientManagedChecked(uri))?.doc.getText(), 'bar')
			assert.equal(SymbolTable.serialize(project.symbolStorage.global), symbolsBefore)
			await project.onDidOpen(uri, 'spyglasstest', 3, 'foo')
			await fileUtil.writeFile(project.externals, uri, 'bar')
			await project.restart()
			assert.equal(description(), 'bar')
			assert.equal(project.getClientManaged(uri)?.doc.getText(), 'foo')
		} finally {
			await project.close()
		}
	})
	it('keeps dependencies isolated during binding and exposes their exports to the project', async () => {
		const { project } = await setup({
			'/root/spyglass.json': JSON.stringify({
				env: { dependencies: ['file:///first/', 'file:///second/'] },
			}),
			'/first/export.spyglasstest': 'foo',
			'/second/use.spyglasstest': 'bar',
		}, [({ meta }) => {
			meta.registerLanguage('spyglasstest', {
				extensions: ['.spyglasstest'],
				parser: literal('foo', 'bar'),
			})
			meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
				const visible = ctx.symbols.query(ctx.doc, 'function', 'demo:foo').symbol !== undefined
				ctx.symbols.query(ctx.doc, 'function', `demo:${node.value}`).enter({
					contribution: { data: visible },
					usage: { type: 'definition' },
				})
			})
		}])
		try {
			const symbols = new SymbolService(project.symbolStorage)
			assert.ok(symbols.query(ProjectRoot, 'function', 'demo:foo').symbolView)
			assert.equal(symbols.query(ProjectRoot, 'function', 'demo:bar').symbolView?.data, false)
		} finally {
			await project.close()
		}
	})
	it('suppresses undeclared symbol diagnostics in dependency files', async () => {
		const dependencyFile = 'file:///dependency/reference.spyglasstest'
		const projectFile = `${ProjectRoot}reference.spyglasstest`
		const reference = 'demo:missing'
		const { project, errors } = await setup({
			'/root/spyglass.json': JSON.stringify({ env: { dependencies: ['file:///dependency/'] } }),
			'/dependency/reference.spyglasstest': reference,
		}, [({ meta }) => {
			meta.registerLanguage('spyglasstest', {
				extensions: ['.spyglasstest'],
				parser: resourceLocation({ category: 'function', usageType: 'reference' }),
			})
		}])
		try {
			await project.onDidOpen(dependencyFile, 'spyglasstest', 0, reference)
			await project.ensureClientManagedChecked(dependencyFile)
			assert.deepEqual(errors.get(dependencyFile), [])

			await project.onDidOpen(projectFile, 'spyglasstest', 0, reference)
			await project.ensureClientManagedChecked(projectFile)
			assert.equal(errors.get(projectFile)?.length, 1)
			assert.ok(errors.get(projectFile)?.[0].message.includes('undeclaredSymbol'))
		} finally {
			await project.close()
		}
	})
	describe('cross-file diagnostics', () => {
		const reader = ProjectRoot + 'reader.spyglasstest'
		const writer = ProjectRoot + 'writer.def'
		const references: ProjectInitializer = ({ meta }) => {
			meta.registerLanguage('spyglasstest', {
				extensions: ['.spyglasstest'],
				parser: resourceLocation({ category: 'function', usageType: 'reference' }),
			})
			meta.registerUriBinder((uris, ctx) => {
				if (uris.includes(writer)) {
					ctx.symbols.query(writer, 'function', 'demo:target').enter({
						usage: { type: 'definition', fromFile: true },
					})
				}
			})
			meta.registerLanguage('def', {
				extensions: ['.def'],
				parser: literal('public', 'private'),
			})
		}

		it('tracks file creation and deletion', { timeout: 5000 }, async t => {
			const { project, errors, watcher } = await setup({
				'/root/reader.spyglasstest': 'demo:target',
			}, [references])
			t.after(() => project.close())
			await project.onDidOpen(reader, 'spyglasstest', 0, 'demo:target')
			await project.ensureClientManagedChecked(reader)
			assert.match(errors.get(reader)![0].message, /undeclaredSymbol/)
			await project.resetCache()
			await project.ensureClientManagedChecked(reader)
			assert.match(errors.get(reader)![0].message, /undeclaredSymbol/)

			const nextDiagnostics = () =>
				new Promise<void>(resolve => {
					project.on('documentErrored', ({ uri }) => {
						if (uri === reader) {
							resolve()
						}
					})
				})
			await fileUtil.writeFile(project.externals, writer, 'public')
			const created = nextDiagnostics()
			watcher.emit('add', writer)
			await created
			assert.deepEqual(errors.get(reader), [])

			await fileUtil.unlink(project.externals, writer)
			const deleted = nextDiagnostics()
			watcher.emit('unlink', writer)
			await deleted
			assert.match(errors.get(reader)![0].message, /undeclaredSymbol/)
		})

		it('updates access diagnostics when a file stays declared', async t => {
			const { project, errors } = await setup({ '/root/writer.def': 'public' }, [
				references,
				({ meta }) => {
					meta.registerBinder<LiteralNode>('literal', (node, ctx) => {
						ctx.symbols.query(ctx.doc, 'function', 'demo:target').declare({
							node,
							access: node.value === 'private'
								? [{
									visibility: SymbolVisibility.Private,
									visibleWithin: [{ uri: writer }],
								}]
								: [{ visibility: SymbolVisibility.Public }],
						})
					})
				},
			])
			t.after(() => project.close())
			await project.onDidOpen(writer, 'def', 0, 'public')
			await project.onDidOpen(reader, 'spyglasstest', 0, 'demo:target')
			await project.ensureClientManagedChecked(reader)
			assert.deepEqual(errors.get(reader), [])
			await project.onDidChange(writer, [{ text: 'private' }], 1)
			assert.match(errors.get(reader)![0].message, /noAccessToSymbol/)
			await project.onDidChange(writer, [{ text: 'public' }], 2)
			assert.deepEqual(errors.get(reader), [])
		})
	})
	describe('analyzeProject()', () => {
		it('Should check all files and emit their errors', async () => {
			const uriA = `${ProjectRoot}a.spyglasstest`
			const uriB = `${ProjectRoot}b.spyglasstest`
			const { errors, project } = await setup({
				'/root/a.spyglasstest': 'foo',
				'/root/b.spyglasstest': 'foo',
			})
			try {
				assert.deepEqual(errors.get(uriA), [])
				assert.deepEqual(errors.get(uriB), [])
				const result = await project.analyzeProject()

				assert.deepEqual(result, { analyzedFiles: 2, cancelled: false, totalFiles: 2 })
				for (const uri of [uriA, uriB]) {
					assert.deepEqual(
						errors.get(uri)?.map((e) => e.message),
						[TestCheckerMessage],
					)
				}
			} finally {
				await project.close()
			}
		})

		it('Should report progress and support cancellation', async () => {
			const { project } = await setup({
				'/root/a.spyglasstest': 'foo',
				'/root/b.spyglasstest': 'foo',
			})
			try {
				const controller = new AbortController()
				const progress: [number, number][] = []
				const result = await project.analyzeProject({
					onProgress: (done, total) => {
						progress.push([done, total])
						if (done === 1) {
							controller.abort()
						}
					},
					signal: controller.signal,
				})

				assert.deepEqual(result, { analyzedFiles: 1, cancelled: true, totalFiles: 2 })
				assert.deepEqual(progress, [[1, 2]])
			} finally {
				await project.close()
			}
		})
	})

	describe('isUserExcluded()', () => {
		const cases: readonly {
			name: string
			exclude: string[]
			uri: string
			shouldExclude: boolean
		}[] = [
			{
				name: 'Should exclude if the glob pattern matches the file URI',
				exclude: ['file:///root/.gitignore/**'],
				uri: 'file:///root/.gitignore/foo',
				shouldExclude: true,
			},
			{
				name:
					'Should not exclude if the glob pattern is only a partial prefix match of the file URI',
				exclude: ['file:///root/.gitignore'],
				uri: 'file:///root/.gitignore/foo',
				shouldExclude: false,
			},
			{
				name:
					'Should not exclude if the glob pattern is only a partial suffix match of the file URI',
				exclude: ['file:///pack1/.gitignore/**'],
				uri: 'file:///root/pack1/.gitignore/foo',
				shouldExclude: false,
			},
			{
				name: 'Should exclude paths with special characters',
				exclude: ['file:///root/测试'],
				uri: 'file:///root/测试',
				shouldExclude: true,
			},
		]
		for (const { name, exclude, uri, shouldExclude } of cases) {
			it(name, () => {
				const actualResult = Project.isUserExcluded(exclude, uri)
				assert.equal(actualResult, shouldExclude)
			})
		}
	})
})
