import test from 'node:test'
import assert from 'node:assert/strict'
import postcss from 'postcss'
import { displayTypePlugin } from './display-type-plugin.js'

test('adds two points to explicit, responsive, and shorthand sizes, preserving inheritance and dimensions', async () => {
  const { css } = await postcss([displayTypePlugin()]).process('.card{font-size:14px;padding:14px}.title{font-size:clamp(22px,2vw,32px)!important}.note{font-size:var(--note)}button{font:inherit}.toast{font:600 13px/1.6 sans-serif}@media print{.report{font-size:8pt}}', { from: undefined })
  assert.match(css, /font-size:calc\(14px \+ 2pt\);padding:14px/)
  assert.match(css, /font-size:calc\(clamp\(22px,2vw,32px\) \+ 2pt\)!important/)
  assert.match(css, /font-size:calc\(var\(--note\) \+ 2pt\)/)
  assert.match(css, /font:inherit/)
  assert.match(css, /font:600 calc\(13px \+ 2pt\)\/1.6 sans-serif/)
  assert.match(css, /@media print\{.report\{font-size:8pt\}\}/)
})
