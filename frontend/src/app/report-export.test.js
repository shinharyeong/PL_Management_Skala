import test from 'node:test'
import assert from 'node:assert/strict'
import { snapshotReportCanvases } from './report-export.js'

test('차트 이미지를 읽기 전에는 인쇄용 복제본을 완료하지 않는다', async t => {
  let image, replaced = false, done = false
  const previous = globalThis.Image
  t.after(() => { if (previous === undefined) delete globalThis.Image; else globalThis.Image = previous })
  globalThis.Image = class {
    constructor() { image = this; this.style = {} }
    decode() { return Promise.resolve() }
  }
  const source = { querySelectorAll: () => [{ width: 600, height: 300, getAttribute: () => '영업이익', toDataURL: () => 'data:image/png;base64,chart' }] }
  const clone = { querySelectorAll: () => [{ replaceWith(value) { replaced = value } }] }
  const ready = snapshotReportCanvases(source, clone).then(() => { done = true })
  await Promise.resolve()
  assert.equal(done, false)
  assert.equal(replaced, false)
  image.onload()
  await ready
  assert.equal(replaced.src, 'data:image/png;base64,chart')
  assert.equal(replaced.alt, '영업이익')
})

test('차트 로드 실패 시 빈 차트를 출력하지 않고 오류를 전달한다', async t => {
  let image
  const previous = globalThis.Image
  t.after(() => { if (previous === undefined) delete globalThis.Image; else globalThis.Image = previous })
  globalThis.Image = class { constructor() { image = this; this.style = {} } }
  const source = { querySelectorAll: () => [{ width: 1, height: 1, getAttribute: () => '', toDataURL: () => 'broken' }] }
  const clone = { querySelectorAll: () => [{ replaceWith() { assert.fail('failed image was exported') } }] }
  const ready = snapshotReportCanvases(source, clone)
  image.onerror()
  await assert.rejects(ready, /차트 이미지/)
})
