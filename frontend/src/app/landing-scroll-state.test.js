import test from 'node:test'
import assert from 'node:assert/strict'
import { landingStoryState, landingStepOffset, landingPageProgress, landingSectionProgress } from './landing-scroll-state.js'

test('scrolling down and back up visits every workflow step without overshooting either end', () => {
  const index = top => landingStoryState(top, 1800, 660, 96).index
  assert.deepEqual([200, 96, -240, -580, -1044, -1500].map(index), [0, 0, 1, 2, 3, 3])
  assert.deepEqual([-1044, -580, -240, 96].map(index), [3, 2, 1, 0])
  assert.equal(landingStoryState(0, 660, 660, 96).progress, 0)
})

test('clicking a tab lands in its own scroll segment, including restored and final positions', () => {
  for (let index = 0; index < 4; index++) {
    const offset = landingStepOffset(index, 1140)
    assert.equal(landingStoryState(96 - offset, 1800, 660, 96).index, index)
  }
  assert.equal(landingStepOffset(3, 0), 0)
})

test('reading progress works for a nested viewport and short pages never divide by zero', () => {
  assert.equal(landingPageProgress(40, 3000, 40, 800), 0)
  assert.equal(landingPageProgress(-1060, 3000, 40, 800), .5)
  assert.equal(landingPageProgress(-2160, 3000, 40, 800), 1)
  assert.equal(landingPageProgress(-3000, 3000, 40, 800), 1)
  assert.equal(landingPageProgress(0, 400, 0, 800), 0)
})

test('section motion stays bounded before entry and finishes while content is readable', () => {
  assert.equal(landingSectionProgress(1000, 600, 0, 800), 0)
  assert.ok(landingSectionProgress(600, 600, 0, 800) > 0)
  assert.equal(landingSectionProgress(100, 600, 0, 800), 1)
  assert.equal(landingSectionProgress(-1000, 600, 0, 800), 1)
})
