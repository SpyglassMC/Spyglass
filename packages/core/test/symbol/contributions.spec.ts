import {
	SymbolService,
	SymbolSourceType as Provider,
	SymbolStorage,
	SymbolVisibility as Scope,
} from '@spyglassmc/core'
import type { SymbolAccessList, SymbolAddition, SymbolVisibility } from '@spyglassmc/core'
import { describe, it } from 'node:test'
import { assertType, typing } from '../utils.ts'

const uri = 'file:///pack/data/demo/function/test.mcfunction'
const outside = 'file:///pack/data/other/function/test.mcfunction'
function add(
	service: SymbolService,
	identifier: string,
	scope: SymbolVisibility,
	overrideLevel = 0,
) {
	service.query(uri, 'tag', 'test').enter({
		contribution: {
			identifier,
			sourceType: Provider.Regular,
			desc: identifier,
			overrideLevel,
			access: [
				scope === Scope.Private || scope === Scope.Protected
					? { visibility: scope, visibleWithin: [{ glob: '**/demo/**' }] }
					: { visibility: scope },
			],
		},
		usage: { type: 'declaration' },
	})
	return service.storage.global.tag!['test']
}

describe('symbol contributions and visibility', () => {
	typing('requires nonempty policies and rules only for restricted visibility', () => {
		// @ts-expect-error Local visibility is not a global access policy.
		assertType<SymbolAccessList>([{ visibility: -1 }])
		// @ts-expect-error At least one policy is required.
		assertType<SymbolAccessList>([])
		// @ts-expect-error Private policies require rules.
		assertType<SymbolAccessList>([{ visibility: Scope.Private }])
		// @ts-expect-error Protected policies require at least one rule.
		assertType<SymbolAccessList>([{ visibility: Scope.Protected, visibleWithin: [] }])
		// @ts-expect-error A public policy cannot be restricted.
		assertType<SymbolAccessList>([{ visibility: Scope.Public, visibleWithin: [{ glob: '*' }] }])
		// @ts-expect-error Visibility belongs to an access policy.
		assertType<SymbolAddition>({ contribution: { scope: Scope.Internal } })
		// @ts-expect-error All policies on a contribution share one override level.
		assertType<SymbolAccessList>([{ visibility: Scope.Public, overrideLevel: 1 }])
	})

	it('merges rules for the same visibility without changing the supplied policies', t => {
		const service = new SymbolService(new SymbolStorage())
		const query = service.query(uri, 'tag', 'test')
		const first = { visibility: Scope.Private, visibleWithin: [{ glob: uri }] } as const
		const second = { visibility: Scope.Private, visibleWithin: [{ glob: outside }] } as const
		query.enter({ contribution: { access: [first, second], desc: 'shared' } })
		t.assert.equal(service.query(outside, 'tag', 'test').symbolView?.desc, 'shared')
		t.assert.equal(first.visibleWithin.length, 1)
	})

	it('applies a priority change to every policy of the same contribution', t => {
		const service = new SymbolService(new SymbolStorage())
		const query = service.query(uri, 'tag', 'test')
		const access: SymbolAccessList = [
			{ visibility: Scope.Private, visibleWithin: [{ glob: uri }] },
			{ visibility: Scope.Protected, visibleWithin: [{ glob: outside }] },
		]
		query.enter({ contribution: { identifier: 'base', access, desc: 'base', overrideLevel: 1 } })
		query.enter({ contribution: { identifier: 'other', access, desc: 'other' } })
		const descriptions = () =>
			[uri, outside].map(doc => service.query(doc, 'tag', 'test').symbolView?.desc)
		t.assert.deepEqual(descriptions(), ['base', 'base'])
		query.enter({ contribution: { identifier: 'other', overrideLevel: 2 } })
		t.assert.deepEqual(descriptions(), ['other', 'other'])
		query.enter({ contribution: { identifier: 'other', overrideLevel: undefined } })
		t.assert.deepEqual(descriptions(), ['base', 'base'])
	})

	for (const scope of [Scope.Public, Scope.Internal]) {
		it(`shares usages across metadata overrides and restores the remaining description (scope ${scope})`, t => {
			const service = new SymbolService(new SymbolStorage())
			add(service, 'first', scope, 1)
			const symbol = add(service, 'second', scope, 7)
			t.assert.equal(service.resolve(symbol, uri)?.declaration?.length, 2)
			t.assert.equal(service.resolve(symbol, uri)?.desc, 'second')
			const second = service.resolve(symbol, uri)?.declaration?.[1]
			service.clear({
				predicate: ({ location }) => location === second,
			})
			t.assert.equal(service.resolve(symbol, uri)?.desc, 'first')
			t.assert.equal(service.resolve(symbol, uri)?.declaration?.length, 1)
		})
	}
	it('prefers Internal over Public regardless of their override levels', t => {
		const service = new SymbolService(new SymbolStorage())
		add(service, 'public', Scope.Public, 100)
		const symbol = add(service, 'internal', Scope.Internal, -1)
		t.assert.equal(service.resolve(symbol, outside)?.desc, 'internal')
		const internal = service.resolve(symbol, outside)?.declaration?.[0]
		service.clear({
			predicate: ({ location }) => location === internal,
		})
		t.assert.equal(service.resolve(symbol, outside)?.desc, 'public')
	})
	it('prefers scope before override level, and keeps the first equal scoped priority', t => {
		const service = new SymbolService(new SymbolStorage())
		add(service, 'namespace', Scope.Protected, 100)
		add(service, 'private', Scope.Private, 1)
		const symbol = add(service, 'tie', Scope.Private, 1)
		t.assert.equal(service.resolve(symbol, uri)?.desc, 'private')
		t.assert.equal(service.resolve(symbol, outside), undefined)
	})
})
