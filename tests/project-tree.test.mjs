import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildProjectDisplayItems,
  computeGroupedReorderedIds,
  computeReorderedIds,
  computeRootProjectCompletion,
  createProjectTree,
  MAX_TREE_INDENT,
} from '../src/project-tree.ts'

const project = (id, parentId = null, sortOrder = 1024, isExpanded = true, status = 'active', archivedAt = null) => ({
  id,
  title: id,
  parentId,
  sortOrder,
  isExpanded,
  status,
  archivedAt,
})

test('reordering a group preserves the saved positions of items in other groups', () => {
  const ids = ['logged-a', 'unlogged-a', 'logged-b', 'unlogged-b']
  const group = ['unlogged-a', 'unlogged-b']

  assert.deepEqual(computeGroupedReorderedIds(ids, group, 'unlogged-b', 'unlogged-a', 'before'), [
    'logged-a', 'unlogged-b', 'logged-b', 'unlogged-a',
  ])
  assert.equal(computeGroupedReorderedIds(ids, group, 'unlogged-a', 'logged-a', 'before'), null)
  assert.equal(computeGroupedReorderedIds(ids, group, 'unlogged-a', 'unlogged-b', 'before'), null)
})

test('tree rows use stable sibling order across multiple roots', () => {
  const projects = [project('z'), project('child-b', 'a', 2048), project('a'), project('child-a', 'a')]
  const tree = createProjectTree(projects)
  assert.deepEqual(tree.rows.map((row) => [row.project.id, row.depth, row.hasChildren, row.isLastSibling]), [
    ['a', 0, true, false], ['child-a', 1, false, false], ['child-b', 1, false, true], ['z', 0, false, true],
  ])
  assert.deepEqual(tree.grouped.get('a').map((item) => item.id), ['child-a', 'child-b'])
  assert.equal(tree.hasBranches, true)
  assert.deepEqual(projects.map((item) => item.id), ['z', 'child-b', 'a', 'child-a'])
})

test('ancestor guides continue only for ancestors with following siblings', () => {
  const tree = createProjectTree([
    project('root'), project('a', 'root'), project('b', 'root', 2048),
    project('a1', 'a'), project('a2', 'a', 2048), project('a11', 'a1'), project('b1', 'b'),
  ])
  assert.deepEqual(tree.rows.map((row) => [row.project.id, row.continuationDepths]), [
    ['root', []], ['a', []], ['a1', [0]], ['a11', [0, 1]], ['a2', [0]], ['b', []], ['b1', []],
  ])
  assert.equal(tree.rows.find((row) => row.project.id === 'a2').isLastSibling, true)
  assert.equal(tree.rows.find((row) => row.project.id === 'a11').isLastSibling, true)
})

test('collapsed branches hide descendants while retaining sibling and parent metadata', () => {
  const projects = [project('root'), project('a', 'root', 1024, false), project('hidden', 'a'), project('b', 'root', 2048)]
  const tree = createProjectTree(projects)
  assert.deepEqual(tree.rows.map((row) => row.project.id), ['root', 'a', 'b'])
  assert.equal(tree.rows[1].hasChildren, true)
  assert.equal(tree.rows[1].isLastSibling, false)
  assert.equal(tree.grouped.get('a')[0].id, 'hidden')

  const collapsed = projects.map((item) => ({ ...item, isExpanded: false }))
  assert.deepEqual(createProjectTree(collapsed).rows.map((row) => row.project.id), ['root'])
  collapsed[0].isExpanded = true
  assert.deepEqual(createProjectTree(collapsed).rows.map((row) => row.project.id), ['root', 'a', 'b'])
})

test('empty trees and root-only lists have no expandable parent', () => {
  assert.deepEqual(createProjectTree([]).rows, [])
  assert.equal(createProjectTree([]).hasBranches, false)
  assert.equal(createProjectTree([project('a'), project('b')]).hasBranches, false)
})

test('very deep trees render iteratively with bounded guide metadata and actual depths', () => {
  const projects = [project('root')]
  for (let depth = 1; depth <= 10000; depth += 1) {
    const parentId = depth === 1 ? 'root' : `a-${depth - 1}`
    projects.push(project(`a-${depth}`, parentId), project(`b-${depth}`, parentId, 2048))
  }
  const tree = createProjectTree(projects)
  assert.equal(tree.rows.length, projects.length)
  assert.equal(tree.rows[10000].depth, 10000)
  assert.equal(tree.rows[10000].project.id, 'a-10000')
  assert.equal(tree.rows[10000].continuationDepths.length, MAX_TREE_INDENT)
  assert.ok(tree.rows.every((row) => row.continuationDepths.length <= MAX_TREE_INDENT))
})

test('duplicate IDs and cyclic malformed input cannot make traversal hang', () => {
  const tree = createProjectTree([project('root'), project('child', 'root'), project('root', 'child'), project('cycle', 'cycle')])
  assert.deepEqual(tree.rows.map((row) => row.project.id), ['root', 'child'])
})

test('temporary expansion reveals children for inline child creation without mutating persisted state', () => {
  const projects = [project('root', null, 1024, false), project('child', 'root', 1024, true), project('sibling', null, 2048, true)]
  const collapsed = createProjectTree(projects)
  assert.deepEqual(collapsed.rows.map((row) => row.project.id), ['root', 'sibling'])

  const tempExpanded = new Set(['root'])
  const revealed = createProjectTree(projects, tempExpanded)
  assert.deepEqual(revealed.rows.map((row) => row.project.id), ['root', 'child', 'sibling'])
  assert.equal(projects[0].isExpanded, false)

  const display = buildProjectDisplayItems(revealed.rows, 'root', tempExpanded)
  assert.deepEqual(display.map((item) => item.kind === 'project' ? item.row.project.id : `input:${item.parent.id}@${item.depth}`), [
    'root', 'child', 'input:root@1', 'sibling',
  ])
  // Existing last direct child keeps vertical guide unbroken to the inline child input.
  assert.equal(display[1].kind === 'project' && display[1].row.isLastSibling, false)
})

test('computeReorderedIds places dragged item accurately before or after target and ignores no-ops', () => {
  assert.deepEqual(computeReorderedIds(['a', 'b', 'c'], 'a', 'c', 'before'), ['b', 'a', 'c'])
  assert.deepEqual(computeReorderedIds(['a', 'b', 'c'], 'a', 'c', 'after'), ['b', 'c', 'a'])
  assert.deepEqual(computeReorderedIds(['a', 'b', 'c'], 'c', 'a', 'before'), ['c', 'a', 'b'])
  assert.deepEqual(computeReorderedIds(['a', 'b', 'c'], 'c', 'a', 'after'), ['a', 'c', 'b'])
  assert.equal(computeReorderedIds(['a', 'b', 'c'], 'a', 'b', 'before'), null)
  assert.equal(computeReorderedIds(['a', 'b', 'c'], 'b', 'a', 'after'), null)
  assert.equal(computeReorderedIds(['a', 'b', 'c'], 'a', 'a', 'before'), null)
  assert.equal(computeReorderedIds(['a', 'b'], 'missing', 'b', 'after'), null)
})

test('computeRootProjectCompletion counts non-canceled descendants, prunes canceled subtrees, and only emits roots with countable children', () => {
  const projects = [
    // Root 1: nested active/completed + canceled branch with active/completed children + collapsed & archived children
    project('r1', null, 1024, true, 'active'),
    project('r1-a', 'r1', 1024, false, 'active'),
    project('r1-a1', 'r1-a', 1024, true, 'completed', '2026-11-30T00:00:00Z'),
    project('r1-a2', 'r1-a', 2048, true, 'active'),
    project('r1-b', 'r1', 2048, true, 'completed'),
    project('r1-c', 'r1', 3072, true, 'canceled'),
    project('r1-c1', 'r1-c', 1024, true, 'active'),
    project('r1-c2', 'r1-c', 2048, true, 'completed'),

    // Root 2: completed root with 1 completed child and 1 canceled child -> 100%
    project('r2', null, 2048, false, 'completed'),
    project('r2-a', 'r2', 1024, true, 'completed'),
    project('r2-b', 'r2', 2048, true, 'canceled'),

    // Root 3: leaf root with no children -> omitted
    project('r3', null, 3072, true, 'active'),

    // Root 4: root whose children are all canceled -> omitted
    project('r4', null, 4096, true, 'active'),
    project('r4-a', 'r4', 1024, true, 'canceled'),
    project('r4-a1', 'r4-a', 1024, true, 'completed'),

    // Root 5: canceled root with children -> omitted
    project('r5', null, 5120, true, 'canceled'),
    project('r5-a', 'r5', 1024, true, 'completed'),
  ]

  const map = computeRootProjectCompletion(projects)

  // r1 countable descendants: r1-a (active), r1-a1 (completed, archived), r1-a2 (active), r1-b (completed) => 2 / 4 = 50%
  assert.deepEqual(map.get('r1'), { completed: 2, total: 4, percent: 50 })
  assert.deepEqual(map.get('r2'), { completed: 1, total: 1, percent: 100 })
  assert.equal(map.has('r3'), false)
  assert.equal(map.has('r4'), false)
  assert.equal(map.has('r5'), false)
  // Non-root projects never appear in the map
  assert.equal(map.has('r1-a'), false)
  assert.equal(map.has('r1-b'), false)
})

test('computeRootProjectCompletion clamps incomplete ratios below 100% and handles deep trees and cycles safely', () => {
  const many = [project('root', null, 1024, true, 'active')]
  for (let i = 0; i < 199; i += 1) {
    many.push(project(`done-${i}`, 'root', i + 1, true, 'completed'))
  }
  many.push(project('still-active', 'root', 200, true, 'active'))

  const nearComplete = computeRootProjectCompletion(many)
  assert.deepEqual(nearComplete.get('root'), { completed: 199, total: 200, percent: 99 })

  // Deep tree (10,000 levels) without stack overflow
  const deep = [project('deep-root', null, 1024, true, 'active')]
  for (let depth = 1; depth <= 10000; depth += 1) {
    const parentId = depth === 1 ? 'deep-root' : `d-${depth - 1}`
    deep.push(project(`d-${depth}`, parentId, 1024, true, depth % 2 === 0 ? 'completed' : 'active'))
  }
  const deepMap = computeRootProjectCompletion(deep)
  assert.deepEqual(deepMap.get('deep-root'), { completed: 5000, total: 10000, percent: 50 })

  // Cyclic malformed input terminates safely
  const cyclic = [
    project('c-root', null, 1024, true, 'active'),
    project('c-1', 'c-root', 1024, true, 'completed'),
    project('c-root', 'c-1', 1024, true, 'active'),
    project('orphan-cycle', 'orphan-cycle', 1024, true, 'active'),
  ]
  const cyclicMap = computeRootProjectCompletion(cyclic)
  assert.deepEqual(cyclicMap.get('c-root'), { completed: 1, total: 1, percent: 100 })
})
