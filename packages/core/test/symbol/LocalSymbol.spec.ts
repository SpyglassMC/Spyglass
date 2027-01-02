import { describe, it } from 'node:test'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { LocalSymbol, Range, SymbolService, SymbolStorage } from '../../lib/index.js'
import type { AstNode } from '../../lib/index.js'
import { typing } from '../utils.ts'

function setup() {
	const service = new SymbolService(new SymbolStorage())
	const doc = TextDocument.create('file:///test.mcfunction', 'mcfunction', 0, '')
	const file: AstNode = { type: 'file', range: Range.create(0), locals: LocalSymbol.createTable() }
	const block: AstNode = {
		type: 'block',
		range: Range.create(0),
		parent: file,
		locals: LocalSymbol.createTable(),
	}
	const child: AstNode = { type: 'symbol', range: Range.create(0), parent: block }
	file.children = [block]
	block.children = [child]
	return { util: service, doc, file, block, child }
}

describe('LocalSymbol', () => {
	typing('exposes read-only local symbols through queries and AST tables', () => {
		const { util, doc, child, file } = setup()
		const symbol = util.queryLocal({ doc, node: child }, 1, 'test', 'item').symbol
		if (LocalSymbol.is(symbol)) {
			// @ts-expect-error The identifier is part of the table key.
			symbol.identifier = 'other'
			// @ts-expect-error Metadata is read-only through the query.
			symbol.contributions[0].desc = 'other'
			// @ts-expect-error Usage lists are read-only.
			symbol.usages.reference?.pop()
			// @ts-expect-error Parent links must not expose mutable maps.
			delete symbol.parentMap['item']
		}
		// @ts-expect-error AST tables expose read-only maps.
		delete file.locals!['test']!['item']
	})

	it('shadows the complete member tree for lookup, completion and writes', t => {
		const { util, doc, child } = setup()
		const ctx = { doc, node: child }
		const definition = { usage: { type: 'definition' } } as const
		util.query(doc, 'test', 'A').enter({ contribution: {}, ...definition })
		util.query(doc, 'test', 'A', 'x').enter({ contribution: {}, ...definition })
		util.queryLocal(ctx, 0, 'test', 'A').enter(definition)
		const parent = util.query(ctx, 'test', 'A')
		const childQuery = util.query(ctx, 'test', 'A', 'x')
		t.assert.equal(childQuery.symbol, undefined)
		t.assert.deepEqual(Object.keys(util.getScopedSymbols('test', ctx, ['A'])), [])
		childQuery.enter({ contribution: { desc: 'local member' }, ...definition })
		t.assert.equal(childQuery.symbol?.isLocal, true)
		parent.member('x', member => t.assert.equal(member.symbolView?.desc, 'local member'))
		t.assert.deepEqual(Object.keys(util.getScopedSymbols('test', ctx, ['A'])), ['x'])
		t.assert.equal(util.query(doc, 'test', 'A', 'x').symbolView?.desc, undefined)
	})

	it('resolves delayed lexical references in commit order and keeps explicit writes pinned', t => {
		const { util, doc, child } = setup()
		const ctx = { doc, node: child }
		const delayed = util.cloneDelayed()
		const query = delayed.query(ctx, 'test', 'Q')
		delayed.queryLocal(ctx, 0, 'test', 'Q').enter({
			usage: { type: 'definition' },
		})
		query.enter({ usage: { type: 'reference' } })
		delayed.query(doc, 'test', 'Q').enter({ contribution: {}, usage: { type: 'definition' } })
		t.assert.equal(query.symbol, undefined)
		delayed.applyDelayedEdits()
		t.assert.equal(query.symbolView?.reference?.length, 1)
		t.assert.equal(query.symbol?.isLocal, true)
		t.assert.equal(util.query(doc, 'test', 'Q').symbolView?.reference, undefined)
	})
	it('falls back to global lookup and does not expose locals from another file', t => {
		const { util: service, doc, child } = setup()
		service.query(doc, 'test', 'global').enter({
			contribution: { desc: 'global' },
			usage: { type: 'definition' },
		})
		service.queryLocal({ doc, node: child }, 1, 'test', 'local')
			.enter({ usage: { type: 'definition' } })
		t.assert.equal(
			service.query({ doc, node: child }, 'test', 'global').symbolView?.desc,
			'global',
		)
		t.assert.equal(service.query(doc, 'test', 'local').symbol, undefined)
		t.assert.equal(
			service.query({ doc, node: setup().child }, 'test', 'local').symbolView,
			undefined,
		)
	})
})
