// Apply the requested screen-only +2pt preview without changing layout dimensions.
// Inherited sizes stay inherited, so nested text is not enlarged repeatedly.
export function displayTypePlugin() {
  return {
    postcssPlugin: 'display-type-plus-two-points',
    Once(root) {
      root.walkDecls(declaration => {
        let parent = declaration.parent
        while (parent) {
          if (parent.type === 'atrule' && (parent.name === 'font-face' || (parent.name === 'media' && /\bprint\b/.test(parent.params)))) return
          parent = parent.parent
        }
        if (declaration.prop === 'font-size' && /^(?:[\d.]|calc\(|clamp\(|min\(|max\(|var\()/i.test(declaration.value)) {
          declaration.value = `calc(${declaration.value} + 2pt)`
        } else if (declaration.prop === 'font') {
          declaration.value = declaration.value.replace(/(^|\s)(\d*\.?\d+(?:px|pt|rem|em))(?=[/\s])/, '$1calc($2 + 2pt)')
        }
      })
    },
  }
}
