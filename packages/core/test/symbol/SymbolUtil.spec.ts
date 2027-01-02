import { SymbolFormatter, SymbolService, SymbolStorage, SymbolTable } from '@spyglassmc/core'
import type { GlobalSymbolTable } from '@spyglassmc/core'
import { describe, it } from 'node:test'

describe('SymbolUtil', () => {
	const fileUri = 'spyglassmc://test_file'
	const anotherFileUri = 'spyglassmc://another_test_file'
	describe('contributeAs', () => {
		it('Should execute correctly', (t) => {
			const symbols = new SymbolService(new SymbolStorage())
			symbols.contributeAs('uri_binder', () => {
				symbols.query(fileUri, 'test', 'Bound').enter({
					contribution: { desc: 'This symbol is URI bound.' },
					usage: {},
				})
			})
			t.assert.snapshot(SymbolFormatter.stringifySymbolTable(symbols.storage.global))
		})
	})
	describe('clear()', () => {
		it('Should clear all', (t) => {
			// Set up the symbol table.
			const global: GlobalSymbolTable = SymbolTable.create()
			const symbols = new SymbolService(new SymbolStorage(global))
			symbols.query(fileUri, 'mcdoc', 'ShouldBeKept1').enter({
				contribution: {},
				usage: { type: 'definition' },
			})
				.member('ShouldBeRemoved1', (memberQuery) => {
					memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
				}).member('ShouldBeKept2', (memberQuery) => {
					memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
				})
			symbols.query(anotherFileUri, 'mcdoc', 'ShouldBeKept1', 'ShouldBeKept2').enter({
				contribution: {},
				usage: { type: 'definition' },
			})
			symbols.query(anotherFileUri, 'mcdoc', 'ShouldBeKept3').enter({
				contribution: {},
				usage: { type: 'definition' },
			}).member('ShouldBeKept4', (memberQuery) => {
				memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
			}).member('ShouldBeKept5', (memberQuery) => {
				memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
			})
			symbols.query(fileUri, 'mcdoc', 'ShouldBeKept3').member(
				'ShouldBeRemoved3',
				(memberQuery) => {
					memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
				},
			).member('ShouldBeKept5', (memberQuery) => {
				memberQuery.enter({ contribution: {}, usage: { type: 'definition' } })
			})
			t.assert.snapshot(SymbolFormatter.stringifySymbolTable(symbols.storage.global))

			symbols.clear({ uri: fileUri })
			t.assert.snapshot(SymbolFormatter.stringifySymbolTable(symbols.storage.global))
		})
	})
	describe('lookup()', () => {
		// Set up the symbol table.
		const symbols = new SymbolService(new SymbolStorage())
		symbols.query(fileUri, 'advancement', 'Foo').enter({
			contribution: {},
			usage: { type: 'definition' },
		})
			.member(
				'Bar',
				(member) =>
					member.enter({ contribution: {}, usage: { type: 'definition' } }).member(
						'Qux',
						(member) => member.enter({ contribution: {}, usage: { type: 'definition' } }),
					),
			)
		// const stackSymbols = new SymbolUtil({})
		// stackSymbols
		// 	.query(fileUri, 'advancement', 'Foo')
		// 	.enter({
		// 		data: { desc: 'STACK' },
		// 		usage: { type: 'definition' },
		// 	})
		// 	.member('Baz', member => member
		// 		.enter({
		// 			data: { desc: 'STACK' },
		// 			usage: { type: 'definition' },
		// 		})
		// 	)
		// symbols._setStack(fileUri, [stackSymbols.global])

		const paths: string[][] = [
			[],
			['Unknown'],
			['Foo'],
			['Foo', 'Unknown'],
			['Foo', 'Bar'],
			['Foo', 'Bar', 'Unknown'],
			['Foo', 'Bar', 'Qux'],
			['Foo', 'Bar', 'Qux', 'Xer'],
			['Foo', 'Baz'],
			['Foo', 'Baz', 'Xer'],
		]
		for (const path of paths) {
			it(`Should return correctly for “${path.join('.')}”`, (t) => {
				const actual = symbols.storage.lookup('advancement', path)

				t.assert.snapshot(SymbolFormatter.stringifyLookupResult(actual))
			})
		}
		it('Should return correctly when URI is not specified', (t) => {
			const actual = symbols.storage.lookup('advancement', ['Foo'])

			t.assert.snapshot(SymbolFormatter.stringifyLookupResult(actual))
		})
	})
	describe('query()', () => {
		const paths: string[][] = [
			['Unknown'],
			['Foo'],
			['Foo', 'Unknown'],
			['Foo', 'Bar'],
			['Foo', 'Bar', 'Unknown'],
			['Foo', 'Bar', 'Qux'],
			['Foo', 'Bar', 'Qux', 'Xer'],
			['Foo', 'Baz'],
			['Foo', 'Baz', 'Xer'],
		]
		for (const path of paths) {
			it(`Should return correctly for “${path.join('.')}”`, (t) => {
				const symbols = new SymbolService(new SymbolStorage())
				symbols.query(fileUri, 'advancement', 'Foo').enter({
					contribution: {},
					usage: { type: 'definition' },
				})
					.member(
						'Bar',
						(member) =>
							member.enter({ contribution: {}, usage: { type: 'definition' } }).member(
								'Qux',
								(member) =>
									member.enter({ contribution: {}, usage: { type: 'definition' } }),
							),
					)

				const query = symbols.query(fileUri, 'advancement', ...path)

				t.assert.snapshot(SymbolFormatter.stringifySymbol(query.symbolView))

				try {
					query.enter({ contribution: { desc: 'Entered.' } })
				} catch (e) {
					t.assert.snapshot(`${e}`)
				}

				t.assert.snapshot(SymbolFormatter.stringifySymbol(query.symbolView))
				t.assert.snapshot(SymbolFormatter.stringifySymbolTable(symbols.storage.global))
			})
		}
	})
})
