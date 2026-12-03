const clamp = value => Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))

/** Read a sticky story from geometry, including reverse scroll and restored positions. */
export function landingStoryState(top, height, frameHeight, stickyTop, count = 4) {
  const travel = Math.max(0, height - frameHeight)
  const progress = travel > 0 ? clamp((stickyTop - top) / travel) : 0
  return { progress, index: Math.min(count - 1, Math.floor(progress * count)) }
}

/** Distance to a step's centre; endpoints retain a readable first and last frame. */
export function landingStepOffset(index, travel, count = 4) {
  return count > 1 ? clamp(index / (count - 1)) * Math.max(0, travel) : 0
}

/** Full-page reading progress excludes the viewport, so the footer reaches 100%. */
export function landingPageProgress(top, height, viewportTop, viewportHeight) {
  return height > viewportHeight ? clamp((viewportTop - top) / (height - viewportHeight)) : 0
}

/** Continuous entry progress: effects finish by the time a section is centred. */
export function landingSectionProgress(top, height, viewportTop, viewportHeight) {
  return clamp((viewportTop + viewportHeight - top) / Math.max(1, (height + viewportHeight) * .5))
}
