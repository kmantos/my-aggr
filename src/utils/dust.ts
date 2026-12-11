// "snap" to dust (stream pills, old high / low labels): copies of an
// element, each showing a share of its "dust" (left side first), drift up and
// to the right one after another
export const DUST_LAYERS = 16
// 0.4s in all: 250ms per layer, the last one starting 150ms in
export const DUST_DURATION = 250
export const DUST_STAGGER = 9.375
export const DUST_TOTAL = DUST_DURATION + DUST_LAYERS * DUST_STAGGER

let dustMasks: string[] = null

export function getDustMasks() {
  if (dustMasks) {
    return dustMasks
  }

  const width = 96
  const height = 12
  const canvases = []

  for (let i = 0; i < DUST_LAYERS; i++) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvases.push(canvas.getContext('2d'))
  }

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      // mostly by position (left goes first), partly random
      const layer = Math.min(
        DUST_LAYERS - 1,
        Math.floor((DUST_LAYERS * (Math.random() + (2 * x) / width)) / 3)
      )

      canvases[layer].fillStyle = 'white'
      canvases[layer].fillRect(x, y, 1, 1)
    }
  }

  dustMasks = canvases.map(context => context.canvas.toDataURL())

  return dustMasks
}

/**
 * shows one share of the dust on a copy of the element and blows it away
 * @param layer copy of the element
 * @param index share (0 to DUST_LAYERS - 1)
 */
export function animateDustLayer(layer: HTMLElement, index: number) {
  const mask = `url(${getDustMasks()[index]})`

  layer.style.setProperty('-webkit-mask-image', mask)
  layer.style.setProperty('mask-image', mask)
  layer.style.setProperty('-webkit-mask-size', '100% 100%')
  layer.style.setProperty('mask-size', '100% 100%')
  layer.style.setProperty('-webkit-mask-repeat', 'no-repeat')
  layer.style.setProperty('mask-repeat', 'no-repeat')

  const x = 40 + Math.random() * 60 + index * 3
  const y = -(15 + Math.random() * 35)
  const angle = (Math.random() - 0.5) * 30

  layer.animate(
    [
      { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
      {
        transform: `translate(${x}px, ${y}px) rotate(${angle}deg)`,
        opacity: 0
      }
    ],
    {
      duration: DUST_DURATION,
      delay: index * DUST_STAGGER,
      easing: 'cubic-bezier(0.4, 0, 0.8, 0.6)',
      fill: 'both'
    }
  )
}
