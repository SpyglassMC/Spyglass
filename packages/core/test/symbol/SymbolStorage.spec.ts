import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import {
	BinderContext,
	LocalSymbol,
	SymbolService,
	SymbolStorage,
	SymbolTable,
} from '../../lib/index.js'
import { mockProjectData } from '../utils.ts'

const doc = TextDocument.create('file:///test.mcfunction', 'mcfunction', 0, '')

describe('SymbolStorage ownership', () => {
	it('clears interleaved file usages across types and contributors in order', t => {
		const storage = new SymbolStorage()
		const other = 'file:///other'
		const add = (uri: string, contributor = 'binder') =>
			storage.enter('test', ['x'], { usage: { type: 'reference' } }, uri, contributor)
		const symbol = add(other)
		add(doc.uri)
		add(doc.uri, 'checker')
		add(doc.uri)
		add(other, 'checker')
		storage.enter('test', ['x'], { usage: { type: 'implementation' } }, doc, 'binder')
		const [first, , checker, , last] = symbol.usages.reference!

		storage.clear({ uri: doc.uri, contributor: 'binder' })
		t.assert.equal(symbol.usages.implementation, undefined)
		t.assert.deepEqual(symbol.usages.reference, [first, checker, last])

		add(doc.uri)
		storage.clear({ uri: doc.uri })
		t.assert.deepEqual(symbol.usages.reference, [first, last])
	})

	it('clears a view before lookup without losing or changing symbols in the project', t => {
		const project = new SymbolService(new SymbolStorage())
		const other = 'file:///other.mcfunction'
		project.query(other, 'test', 'parent').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
		project.query(doc, 'test', 'parent', 'child').enter({
			contribution: { desc: 'metadata only' },
		})
		project.query(doc, 'test', 'reference').enter({ usage: { type: 'reference' } })
		project.query(other, 'test', 'unrelated').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
		const before = SymbolTable.serialize(project.storage.global)

		const view = new SymbolService(project.storage.createView(doc.uri))
		view.clear({ uri: doc.uri })
		t.assert.equal(view.query(doc, 'test', 'parent', 'child').symbol, undefined)
		t.assert.equal(view.query(doc, 'test', 'reference').symbol, undefined)
		t.assert.deepEqual(Object.keys(view.query(doc, 'test', 'parent').visibleMembers), [])
		view.query(doc, 'test', 'reference').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
		t.assert.equal(view.getSymbolsInFile(doc.uri).length, 1)
		t.assert.equal(SymbolTable.serialize(project.storage.global), before)
	})

	it('treats inherited object names as ordinary category and member names', t => {
		const service = new SymbolService(new SymbolStorage())
		const query = service.query(doc, 'constructor', 'toString')
		t.assert.equal(query.symbol, undefined)
		query.enter({ contribution: {}, usage: { type: 'definition' } })
		query.member(
			'__proto__',
			child => child.enter({ contribution: {}, usage: { type: 'definition' } }),
		)
		t.assert.deepEqual(Object.keys(query.visibleMembers), ['__proto__'])
		const exported = service.storage.exportDependency('package')
		const imports = new SymbolService(new SymbolStorage())
		imports.storage.importDependency(exported)
		const restored = SymbolTable.deserialize(SymbolTable.serialize(service.storage.global))
		for (const symbols of [service, imports, new SymbolService(new SymbolStorage(restored))]) {
			const child = symbols.storage.lookup('constructor', ['toString', '__proto__']).symbol
			t.assert.equal(child?.identifier, '__proto__')
		}
	})

	it('terminates alias resolution when the chain revisits a symbol', t => {
		const service = new SymbolService(new SymbolStorage())
		for (const [from, to] of [['a', 'b'], ['b', 'a']]) {
			service.query(doc, 'test', from).enter({
				contribution: { relations: { aliasOf: { category: 'test', path: [to] } } },
				usage: { type: 'definition' },
			})
		}
		t.assert.equal(service.resolveAlias(service.storage.lookup('test', ['a']).symbol), undefined)
	})

	it('refreshes a resolved local alias in the global destination category', t => {
		const service = new SymbolService(new SymbolStorage())
		service.query(doc, 'target', 'value').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
		const target = { kind: 'local', table: LocalSymbol.createTable() } as const
		service.queryInTable(target, doc, 'alias', 'local').enter({
			contribution: { relations: { aliasOf: { category: 'target', path: ['value'] } } },
			usage: { type: 'definition' },
		})
		const query = service.queryInTable(target, doc, 'alias', 'local').resolveAlias()
		query.enter({ usage: { type: 'reference' } })
		t.assert.equal(query.category, 'target')
		t.assert.equal(service.query(doc, 'target', 'value').symbolView?.reference?.length, 1)
		t.assert.equal(target.table['target'], undefined)
	})

	it('trims unused ancestors while preserving parents with live members', t => {
		const storage = new SymbolStorage()
		const service = new SymbolService(storage)
		service.query(doc, 'test', 'parent').enter({})
		service.query(doc, 'test', 'parent', 'unused').enter({})
		service.query(doc, 'test', 'parent', 'live').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
		storage.trim()
		t.assert.equal(service.storage.lookup('test', ['parent', 'unused']).symbol, undefined)
		t.assert.notEqual(service.storage.lookup('test', ['parent', 'live']).symbol, undefined)
		service.clear({ uri: doc.uri })
		t.assert.equal(service.storage.lookup('test', ['parent']).symbol, undefined)
	})
	it('makes delayed writes visible to other contexts only after commit', t => {
		const project = mockProjectData()
		const first = BinderContext.create(project, { doc })
		const second = BinderContext.create(project, { doc })
		const branch = first.symbols.cloneDelayed()
		branch.contributeAs('binder', () => {
			branch.query(doc, 'test', 'accepted').enter({
				contribution: {},
				usage: { type: 'definition' },
			})
		})
		t.assert.deepEqual(second.symbols.getSymbolsInFile(doc.uri), [])
		branch.applyDelayedEdits()
		branch.applyDelayedEdits()
		const symbol = second.symbols.storage.lookup('test', ['accepted']).symbol!
		t.assert.deepEqual(second.symbols.getSymbolsInFile(doc.uri), [symbol])
		second.symbols.clear({ uri: doc.uri, contributor: 'binder' })
		t.assert.equal(first.symbols.query(doc, 'test', 'accepted').symbolView, undefined)
	})
})
