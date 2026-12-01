import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seoulDeadline, valuesFor } from './domain.js'

test('valuesFor reads server baseline/current amounts', () => {
  assert.deepEqual(valuesFor({ baselineAmount: '100', currentAmount: '120' }), { base: '100', current: '120' })
})
test('deadline parsing uses Seoul time and rejects invalid calendar values', () => {
  assert.equal(seoulDeadline('2027-01-01T18:00'), Date.parse('2027-01-01T09:00:00Z'))
  for (const invalid of ['', '2027-02-30T18:00', '2027-13-01T18:00', '2027-01-01T24:00', '2027-01-01T18:60', null]) {
    assert.equal(Number.isNaN(seoulDeadline(invalid)), true, String(invalid))
  }
})
