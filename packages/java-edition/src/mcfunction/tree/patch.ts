import type { ResourceLocationOptions } from '@spyglassmc/core'
import { SymbolAccessType } from '@spyglassmc/core'
import type { PartialRootTreeNode, PartialTreeNode } from '@spyglassmc/mcfunction'
import { AlwaysPass, requirePermission } from '@spyglassmc/mcfunction'
import { ReleaseVersion } from '../../dependency/index.js'
import type { NbtParserOptions } from './argument.js'

export function getPatch(release: ReleaseVersion): PartialRootTreeNode {
	return {
		children: {
			advancement: {
				children: {
					grant: AdvancementTargets,
					revoke: AdvancementTargets,
				},
			},
			...(ReleaseVersion.cmp(release, '1.16') >= 0
				? {
					attribute: {
						children: {
							target: {
								children: {
									attribute: {
										argument: {
											options: {
												category: 'attribute',
											},
										},
										children: {
											modifier: {
												children: {
													add: {
														children: {
															id: {
																argument: {
																	options: {
																		category: 'attribute_modifier',
																	},
																},
															},
															uuid: {
																argument: {
																	options: {
																		category: 'attribute_modifier_uuid',
																	},
																},
															},
														},
													},
													remove: {
														children: {
															id: {
																argument: {
																	options: {
																		category: 'attribute_modifier',
																	},
																},
															},
															uuid: {
																argument: {
																	options: {
																		category: 'attribute_modifier_uuid',
																	},
																},
															},
														},
													},
													value: {
														children: {
															get: {
																children: {
																	id: {
																		argument: {
																			options: {
																				category: 'attribute_modifier',
																			},
																		},
																	},
																	uuid: {
																		argument: {
																			options: {
																				category: 'attribute_modifier_uuid',
																			},
																		},
																	},
																},
															},
														},
													},
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			ban: {
				permissions: requirePermission('admins'),
			},
			'ban-ip': {
				permissions: requirePermission('admins'),
			},
			banlist: {
				permissions: requirePermission('admins'),
			},
			bossbar: {
				children: {
					add: {
						children: {
							id: {
								argument: {
									options: {
										category: 'bossbar',
										usageType: 'implementation',
									},
								},
							},
						},
					},
					get: {
						children: {
							id: {
								argument: {
									options: {
										category: 'bossbar',
									},
								},
							},
						},
					},
					remove: {
						children: {
							id: {
								argument: {
									options: {
										category: 'bossbar',
									},
								},
							},
						},
					},
					set: {
						children: {
							id: {
								argument: {
									options: {
										category: 'bossbar',
										accessType: SymbolAccessType.Write,
									},
								},
							},
						},
					},
				},
			},
			data: {
				children: {
					get: getDataPatch(release, 'target', 'path'),
					merge: getDataPatch(release, 'target', 'nbt', {
						isMerge: true,
						vaultAccessType: SymbolAccessType.Write,
					}),
					modify: getDataPatch(release, 'target', 'targetPath', {
						nbtAccessType: SymbolAccessType.Write,
						vaultAccessType: SymbolAccessType.Write,
						children: (type) => ({
							append: getDataModifySource(release, type, {
								isListIndex: true,
							}),
							insert: {
								children: {
									index: getDataModifySource(release, type, {
										isListIndex: true,
									}),
								},
							},
							merge: getDataModifySource(release, type, {
								isMerge: true,
							}),
							prepend: getDataModifySource(release, type, {
								isListIndex: true,
							}),
							set: getDataModifySource(release, type),
						}),
					}),
					remove: getDataPatch(release, 'target', 'path', {
						nbtAccessType: SymbolAccessType.Write,
						vaultAccessType: SymbolAccessType.Write,
					}),
				},
			},
			datapack: {
				children: {
					...(ReleaseVersion.cmp(release, '1.21.6') >= 0
						? {
							// Added in 21w15a (1.21.6, pack format 72)
							create: {
								permissions: requirePermission('owners'),
							},
						}
						: {}),
				},
			},
			debug: {
				permissions: requirePermission('admins'),
			},
			deop: {
				permissions: requirePermission('admins'),
			},
			execute: {
				children: {
					if: getExecuteCondition(release),
					store: {
						children: {
							result: getExecuteStoreTarget(release),
							success: getExecuteStoreTarget(release),
						},
					},
					unless: getExecuteCondition(release),
				},
			},
			...(ReleaseVersion.cmp(release, '1.21.9') >= 0
				? {
					fetchprofile: {
						children: {
							id: {
								children: {
									id: {
										argument: {
											options: {
												category: 'player_uuid',
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			function: {
				children: {
					name: {
						...(ReleaseVersion.cmp(release, '1.20.2') >= 0
							? {
								children: {
									// Added in 23w31a (1.20.2, pack format 16)
									arguments: {
										argument: {
											options: {
												dispatcher: 'minecraft:function_parameters',
												dispatchedBy: 'name',
											} satisfies Partial<NbtParserOptions>,
										},
									},
									with: getDataPatch(release, 'source', 'path'),
								},
							}
							: {}),
					},
				},
			},
			...(ReleaseVersion.cmp(release, '1.17') >= 0
				? {
					// Added in 20w46a (1.17, pack format 7)
					item: {
						children: {
							replace: {
								children: {
									block: {
										children: {
											pos: {
												children: {
													slot: {
														children: {
															from: {
																children: {
																	block: {
																		children: {
																			source: {
																				children: {
																					sourceSlot: {
																						children: {
																							modifier: {
																								argument: {
																									options: {
																										category:
																											'item_modifier',
																									},
																								},
																							},
																						},
																					},
																				},
																			},
																		},
																	},
																	entity: {
																		children: {
																			source: {
																				children: {
																					sourceSlot: {
																						children: {
																							modifier: {
																								argument: {
																									options: {
																										category:
																											'item_modifier',
																									},
																								},
																							},
																						},
																					},
																				},
																			},
																		},
																	},
																},
															},
														},
													},
												},
											},
										},
									},
									entity: {
										children: {
											targets: {
												children: {
													slot: {
														children: {
															from: {
																children: {
																	block: {
																		children: {
																			source: {
																				children: {
																					sourceSlot: {
																						children: {
																							modifier: {
																								argument: {
																									options: {
																										category:
																											'item_modifier',
																									},
																								},
																							},
																						},
																					},
																				},
																			},
																		},
																	},
																	entity: {
																		children: {
																			source: {
																				children: {
																					sourceSlot: {
																						children: {
																							modifier: {
																								argument: {
																									options: {
																										category:
																											'item_modifier',
																									},
																								},
																							},
																						},
																					},
																				},
																			},
																		},
																	},
																},
															},
														},
													},
												},
											},
										},
									},
								},
							},
							modify: {
								children: {
									block: {
										children: {
											pos: {
												children: {
													slot: {
														children: {
															modifier: {
																argument: {
																	options: {
																		category: 'item_modifier',
																	},
																},
															},
														},
													},
												},
											},
										},
									},
									entity: {
										children: {
											targets: {
												children: {
													slot: {
														children: {
															modifier: {
																argument: {
																	options: {
																		category: 'item_modifier',
																	},
																},
															},
														},
													},
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			help: {
				permissions: AlwaysPass,
			},
			...(ReleaseVersion.cmp(release, '1.18') >= 0
				? {
					// Added in 21w37a (1.18, pack format 8)
					jfr: {
						permissions: requirePermission('owners'),
					},
				}
				: {}),
			kick: {
				permissions: requirePermission('admins'),
			},
			list: {
				permissions: AlwaysPass,
			},
			...(ReleaseVersion.isBetween(release, '1.16', '1.19')
				? {
					// Added in 20w06a (1.16, pack format 5)
					// Removed in 22w19a (1.19, pack format 10)
					locatebiome: {
						children: {
							biome: {
								argument: {
									options: {
										category: 'worldgen/biome',
										// Allowed in 1.18.2-pre1 (1.18.2, pack format 9)
										allowTag: ReleaseVersion.cmp(release, '1.18.2') >= 0,
									},
								},
							},
						},
					},
				}
				: {}),
			loot: {
				children: {
					give: {
						children: {
							players: LootSource,
						},
					},
					insert: {
						children: {
							targetPos: LootSource,
						},
					},
					replace: {
						children: {
							block: {
								children: {
									targetPos: {
										children: {
											slot: {
												children: {
													...LootSource.children,
													count: LootSource,
												},
											},
										},
									},
								},
							},
							entity: {
								children: {
									entities: {
										children: {
											slot: {
												children: {
													...LootSource.children,
													count: LootSource,
												},
											},
										},
									},
								},
							},
						},
					},
					spawn: {
						children: {
							targetPos: LootSource,
						},
					},
				},
			},
			me: {
				permissions: AlwaysPass,
			},
			msg: {
				permissions: AlwaysPass,
			},
			op: {
				permissions: requirePermission('admins'),
			},
			pardon: {
				permissions: requirePermission('admins'),
			},
			'pardon-ip': {
				permissions: requirePermission('admins'),
			},
			...(ReleaseVersion.cmp(release, '1.17') >= 0
				? {
					// Added in 1.17 Pre-release 1 (1.17, pack format 7)
					perf: {
						permissions: requirePermission('owners'),
					},
				}
				: {}),
			...(ReleaseVersion.cmp(release, '1.19') >= 0
				? {
					// Added in 22w18a (1.19, pack format 10)
					place: {
						children: {
							jigsaw: {
								children: {
									pool: {
										children: {
											target: {
												argument: {
													options: {
														options: {
															category: 'jigsaw_block_name',
															allowUnknown: true,
														},
													},
												},
											},
										},
									},
								},
							},
							template: {
								children: {
									template: {
										argument: {
											options: {
												options: {
													category: 'structure',
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			playsound: Sound,
			...(ReleaseVersion.cmp(release, '26.3') >= 0
				? {
					posteffect: {
						children: {
							add: {
								children: {
									targets: {
										children: {
											posteffect: {
												argument: {
													options: {
														category: 'post_effect',
													},
												},
											},
										},
									},
								},
							},
							remove: {
								children: {
									targets: {
										children: {
											posteffect: {
												argument: {
													options: {
														category: 'post_effect',
													},
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			publish: {
				permissions: requirePermission('owners'),
			},
			...(ReleaseVersion.cmp(release, '1.20.2') >= 0
				? {
					// Added in 23w31a (1.20.2, pack format 16)
					random: {
						children: {
							reset: {
								children: {
									sequence: {
										argument: {
											options: {
												category: 'random_sequence',
												allowUnknown: true,
											},
										},
									},
								},
							},
							roll: {
								children: {
									range: {
										argument: {
											minSpan: 1,
											maxSpan: 2147483646,
										},
										children: {
											sequence: {
												argument: {
													options: {
														category: 'random_sequence',
														allowUnknown: true,
													},
												},
											},
										},
									},
								},
							},
							value: {
								children: {
									range: {
										argument: {
											minSpan: 1,
											maxSpan: 2147483646,
										},
										children: {
											sequence: {
												argument: {
													options: {
														category: 'random_sequence',
														allowUnknown: true,
													},
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			recipe: {
				children: {
					give: RecipeTargets,
					take: RecipeTargets,
				},
			},
			'save-all': {
				permissions: requirePermission('owners'),
			},
			'save-off': {
				permissions: requirePermission('owners'),
			},
			'save-on': {
				permissions: requirePermission('owners'),
			},
			schedule: {
				children: {
					function: {
						children: {
							function: {
								children: {
									time: {
										argument: {
											min: 1,
										},
									},
								},
							},
						},
					},
					clear: {
						children: {
							function: {
								argument: {
									type: 'minecraft:function',
								},
							},
						},
					},
				},
			},
			scoreboard: {
				children: {
					objectives: {
						children: {
							add: {
								children: {
									objective: {
										argument: {
											type: 'minecraft:objective',
											usageType: 'implementation',
										},
									},
								},
							},
						},
					},
					players: {
						children: {
							add: ObjectiveWriteTargets,
							operation: ObjectiveWriteTargets,
							remove: ObjectiveWriteTargets,
							reset: ObjectiveWriteTargets,
							set: ObjectiveWriteTargets,
						},
					},
				},
			},
			setidletimeout: {
				permissions: requirePermission('admins'),
			},
			stop: {
				permissions: requirePermission('owners'),
			},
			stopsound: {
				children: {
					targets: {
						children: {
							'*': Sound,
							ambient: Sound,
							block: Sound,
							hostile: Sound,
							master: Sound,
							music: Sound,
							neutral: Sound,
							player: Sound,
							record: Sound,
							...(ReleaseVersion.cmp(release, '1.21.9') >= 0
								? {
									ui: Sound,
								}
								: {}),
							voice: Sound,
							weather: Sound,
						},
					},
				},
			},
			...(ReleaseVersion.cmp(release, '1.21.11') >= 0
				? {
					stopwatch: {
						children: {
							create: {
								children: {
									id: {
										argument: {
											options: {
												category: 'stopwatch',
												usageType: 'implementation',
											},
										},
									},
								},
							},
							query: {
								children: {
									id: {
										argument: {
											options: {
												category: 'stopwatch',
											},
										},
									},
								},
							},
							remove: {
								children: {
									id: {
										argument: {
											options: {
												category: 'stopwatch',
											},
										},
									},
								},
							},
							restart: {
								children: {
									id: {
										argument: {
											options: {
												category: 'stopwatch',
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			summon: {
				children: {
					entity: {
						children: {
							pos: {
								children: {
									nbt: {
										argument: {
											options: {
												dispatcher: 'minecraft:entity',
												dispatchedBy: 'entity',
											} satisfies Partial<NbtParserOptions>,
										},
									},
								},
							},
						},
					},
				},
			},
			tag: {
				children: {
					targets: {
						children: {
							add: {
								children: {
									name: {
										argument: {
											type: 'spyglassmc:tag',
											usageType: 'implementation',
										},
									},
								},
							},
							remove: {
								children: {
									name: {
										argument: {
											type: 'spyglassmc:tag',
										},
									},
								},
							},
						},
					},
				},
			},
			team: {
				children: {
					add: {
						children: {
							team: {
								argument: {
									type: 'minecraft:team',
									usageType: 'implementation',
								},
							},
						},
					},
				},
			},
			teammsg: {
				permissions: AlwaysPass,
			},
			/**
			 * Original command syntax:
			 * 1. `teleport <destination: entity(single)>`
			 * 2. `teleport <location: vec3>`
			 * 3. `teleport <targets: entity(multiple)> <...arguments>`
			 *
			 * It is impossible for Spyglass to differentiate between (1) and (3) when it encounters a single entity
			 * at the position of the first argument, due to its lack of ability to backtrack.
			 *
			 * Therefore, we have compromised to patch the trees to something like this:
			 * - `teleport <location: vec3>`
			 * - `teleport <targets: entity(multiple)> [<...arguments>]`
			 *
			 * Diff:
			 * - Removed (1) `teleport <destination: entity(single)>`.
			 * - Marked `<...arguments>` in (3) as optional.
			 *
			 * The downside of this patch is that entity selectors tracking multiple entities can now be used as the
			 * `<destination>` argument. We will see how this work.
			 */
			teleport: {
				children: {
					destination: undefined,
					targets: {
						executable: true,
					},
				},
			},
			tell: {
				permissions: AlwaysPass,
			},
			...(ReleaseVersion.cmp(release, '1.21.5') >= 0
				? {
					test: {
						children: {
							create: {
								children: {
									id: {
										argument: {
											options: {
												category: 'test_instance',
												allowUnknown: true,
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			...(ReleaseVersion.cmp(release, '1.20.3') >= 0
				? {
					// Added in 23w43a (1.20.3, pack format 22)
					tick: {
						permissions: requirePermission('admins'),
					},
				}
				: {}),
			tm: {
				permissions: AlwaysPass,
			},
			...(ReleaseVersion.cmp(release, '1.20.5') >= 0
				? {
					// Added in 24w04a (1.20.5, pack format 29)
					transfer: {
						permissions: requirePermission('admins'),
					},
				}
				: {}),
			trigger: {
				permissions: AlwaysPass,
				children: {
					objective: {
						argument: {
							options: {
								category: 'objective',
								accessType: SymbolAccessType.Write,
							},
						},
					},
				},
			},
			w: {
				permissions: AlwaysPass,
			},
			...(ReleaseVersion.cmp(release, '1.21.6') >= 0
				? {
					waypoint: {
						children: {
							modify: {
								children: {
									waypoint: {
										children: {
											style: {
												children: {
													set: {
														children: {
															style: {
																argument: {
																	options: {
																		category: 'waypoint_style',
																	},
																},
															},
														},
													},
												},
											},
										},
									},
								},
							},
						},
					},
				}
				: {}),
			whitelist: {
				permissions: requirePermission('admins'),
			},
		},
	}
}

const AdvancementTargets: PartialTreeNode = Object.freeze({
	children: {
		targets: {
			children: {
				from: {
					children: {
						advancement: {
							argument: {
								options: {
									category: 'advancement',
								},
							},
						},
					},
				},
				only: {
					children: {
						advancement: {
							argument: {
								options: {
									category: 'advancement',
								},
							},
							children: {
								criterion: {
									argument: {
										options: {
											type: 'spyglassmc:criterion',
											usageType: 'reference',
										},
									},
								},
							},
						},
					},
				},
				through: {
					children: {
						advancement: {
							argument: {
								options: {
									category: 'advancement',
								},
							},
						},
					},
				},
				until: {
					children: {
						advancement: {
							argument: {
								options: {
									category: 'advancement',
								},
							},
						},
					},
				},
			},
		},
	},
})

/**
 * Return the command tree patch for anything related to data sources as used in
 * `data`, `execute if` and `execute store` commands.
 *
 * A **vault** refers to a block, an entity, or a storage that contains NBT data.
 *
 * e.g., in a syntax like
 * `block <targetPos>|entity <target>|storage <target>) <targetPath>`, the
 * `<targetPos>` and `<target>` arguments identify a vault, and the
 * `<targetPath>` argument is an NBT path that points to data in the vault.
 *
 * @param vaultKey Key of the argument identifying a vault. This argument should
 *                 be a vec3, an entity, or a storage resource location.
 * @param nbtKey Key of the argument containing an NBT tag or an NBT path.
 * @param nbtAccessType Access type for the NBT argument. This is only
 *                      meaningful for NBT paths and should be enforced by the
 *                      NBT path checker.
 *                      Note this usually match `vaultAccessType`. The only case
 *                      where they don't match is in `data merge`, where the
 *                      vault is being written to while the NBT argument is
 *                      being read from.
 *                      @default {@link SymbolAccessType.Read}
 * @param vaultAccessType Access type for the vault. This is only meaningful for
 *                        storage vaults and should be enforced by the resource
 *                        location checker.
 *                        @see {@link nbtAccessType}
 *                        @default {@link SymbolAccessType.Read}
 * @param children Optional patch for children after the NBT argument.
 */
function getDataPatch(
	release: ReleaseVersion,
	vaultKey: 'source' | 'target',
	nbtKey: 'nbt' | 'path' | 'sourcePath' | 'targetPath' | 'value',
	{
		children,
		isPredicate = false,
		isMerge = false,
		nbtAccessType = SymbolAccessType.Read,
		vaultAccessType = SymbolAccessType.Read,
	}: {
		children?:
			| ((
				type: 'block' | 'entity' | 'storage',
			) => PartialTreeNode['children'])
			| undefined
		isPredicate?: boolean | undefined
		isMerge?: boolean | undefined
		nbtAccessType?: SymbolAccessType | undefined
		vaultAccessType?: SymbolAccessType | undefined
	} = {},
) {
	const blockKey = ReleaseVersion.cmp(release, '26.3') < 0 ? `${vaultKey}Pos` : vaultKey
	return Object.freeze({
		children: {
			block: {
				children: {
					[blockKey]: {
						children: {
							[nbtKey]: {
								argument: {
									options: {
										dispatcher: 'minecraft:block',
										dispatchedBy: blockKey,
										accessType: nbtAccessType,
										isPredicate,
										isMerge,
									} satisfies Partial<NbtParserOptions>,
								},
								...children ? { children: children('block') } : {},
							},
						},
					},
				},
			},
			entity: {
				children: {
					[vaultKey]: {
						children: {
							[nbtKey]: {
								argument: {
									options: {
										dispatcher: 'minecraft:entity',
										dispatchedBy: vaultKey,
										accessType: nbtAccessType,
										isPredicate,
										isMerge,
									} satisfies Partial<NbtParserOptions>,
								},
								...children ? { children: children('entity') } : {},
							},
						},
					},
				},
			},
			storage: {
				children: {
					[vaultKey]: {
						argument: {
							options: {
								category: 'storage',
								accessType: vaultAccessType,
								usageType: 'implementation',
							} satisfies ResourceLocationOptions,
						},
						children: {
							[nbtKey]: {
								argument: {
									options: {
										dispatcher: 'minecraft:storage',
										dispatchedBy: vaultKey,
										accessType: nbtAccessType,
										isPredicate,
										isMerge,
									} satisfies Partial<NbtParserOptions>,
								},
								...children ? { children: children('storage') } : {},
							},
						},
					},
				},
			},
		},
	})
}

const getDataModifySource = (
	release: ReleaseVersion,
	type: 'block' | 'entity' | 'storage',
	{
		isMerge = false,
		isListIndex = false,
	}: {
		isMerge?: boolean | undefined
		isListIndex?: boolean | undefined
	} = {},
): PartialTreeNode => {
	const targetKey = type === 'block' && ReleaseVersion.cmp(release, '26.3') < 0
		? `targetPos`
		: 'target'
	return Object.freeze({
		children: {
			from: getDataPatch(release, 'source', 'sourcePath'),
			string: getDataPatch(release, 'source', 'sourcePath'),
			value: {
				children: {
					value: {
						argument: {
							options: {
								dispatcher: `minecraft:${type}`,
								dispatchedBy: targetKey,
								indexedBy: 'targetPath',
								isMerge,
								isListIndex,
							} satisfies Partial<NbtParserOptions>,
						},
					},
				},
			},
		},
	})
}

const getExecuteCondition = (release: ReleaseVersion): PartialTreeNode =>
	Object.freeze({
		children: {
			data: getDataPatch(release, 'source', 'path', {
				isPredicate: true,
			}),
			predicate: {
				children: {
					predicate: {
						argument: {
							options: {
								category: 'predicate',
							},
						},
					},
				},
			},
			stopwatch: {
				children: {
					id: {
						argument: {
							options: {
								category: 'stopwatch',
							},
						},
					},
				},
			},
		},
	})

const getExecuteStoreTarget = (release: ReleaseVersion): PartialTreeNode =>
	Object.freeze({
		children: {
			...getDataPatch(release, 'target', 'path', {
				nbtAccessType: SymbolAccessType.Write,
				vaultAccessType: SymbolAccessType.Write,
			})
				.children,
			bossbar: {
				children: {
					id: {
						argument: {
							options: {
								category: 'bossbar',
								accessType: SymbolAccessType.Write,
							},
						},
					},
				},
			},
			score: {
				children: {
					targets: {
						argument: {
							usageType: 'implementation',
						},
						children: {
							objective: {
								argument: {
									accessType: SymbolAccessType.Write,
								},
							},
						},
					},
				},
			},
		},
	})

const LootSource: PartialTreeNode = Object.freeze({
	children: {
		fish: {
			children: {
				loot_table: {
					argument: {
						options: {
							category: 'loot_table',
						},
					},
				},
			},
		},
		loot: {
			children: {
				loot_table: {
					argument: {
						options: {
							category: 'loot_table',
						},
					},
				},
			},
		},
	},
})

const ObjectiveWriteTargets: PartialTreeNode = Object.freeze({
	children: {
		targets: {
			argument: {
				usageType: 'implementation',
			},
			children: {
				objective: {
					argument: {
						accessType: SymbolAccessType.Write,
					},
				},
			},
		},
	},
})

const RecipeTargets: PartialTreeNode = Object.freeze({
	children: {
		targets: {
			children: {
				recipe: {
					argument: {
						options: {
							category: 'recipe',
						},
					},
				},
			},
		},
	},
})

const Sound: PartialTreeNode = Object.freeze({
	children: {
		sound: {
			argument: {
				options: {
					category: 'sound_event',
				},
			},
		},
	},
})
