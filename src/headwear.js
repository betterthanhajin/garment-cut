import { dominantColor, paintPanel, visibleInk } from './accessory.js'

// Solve for the broad silhouette, leaving the exact choice up to the wearer.
// Ignore small holes in a print and outlying rows such as a beret's stem.
function suggest({ left, right, top, bottom, mask, image, rows }) {
  const w = right - left + 1, h = bottom - top + 1
  const fill = (u, v) => {
    let area = 0, count = 0
    for (let x = left + Math.floor(u*w); x < left + Math.ceil(v*w); x++) {
      for (let y = top; y <= bottom; y++) {
        if (mask[y * image.width + x] === 3) area++
      }
      count++
    }
    return area / (count*h)
  }
  const knot = fill(.45, .55)
  const wings = Math.min(fill(.075,.25), fill(.75,.925))
  if (w/h > 3.65) return 'clip'
  if (wings > .29 && knot < wings*.80) return 'bow'
  const span = ({rowLeft, rowRight}) => (rowRight - rowLeft + 1)/w
  const band = (a,b) => rows.slice(Math.floor(h*a), Math.ceil(h*b)).map(span).sort((a,b)=>a-b)
  const upper = band(.23,.56), lower = band(.58,.94)
  const crown = upper[Math.floor(upper.length*.64)]
  const lip = lower[Math.floor(lower.length*.83)]
  if (lip > .78 && crown < lip*.80) return 'brim'
  if (w/h > 2.96 && wings > .47 && knot > .63) return 'clip'
  return 'beret'
}

export function fitHeadwear(analysis) {
  if (!analysis?.image || !analysis.rows?.length || !analysis.mask) return null
  const { left, right, top, bottom, mask, image } = analysis
  const w = right-left+1, h = bottom-top+1
  if (w < 12 || h < 11) return null
  const variant = suggest(analysis)
  const sample = (u1, v1, u2, v2, fallback) => dominantColor(image, add => {
    for (let y = top+Math.floor(v1*h); y < top+Math.ceil(v2*h); y+=2) {
      for (let x = left+Math.floor(u1*w); x < left+Math.ceil(u2*w); x+=2) {
        if (mask[y*image.width+x] === 3) add(x,y)
      }
    }
  }, fallback)
  const color = sample(.06,.10,.94,.94,'#874155')
  const trimColor = variant === 'bow' ? sample(.45,.39,.55,.61,color)
    : variant === 'clip' ? sample(.05,.36,.21,.64,color)
    : variant === 'brim' ? sample(.31,.55,.69,.63,color) : sample(.25,.85,.75,.97,color)
  const columns = Array.from({length:w},(_,i)=>({x:left+i,top,bottom}))
  // The garment mask closes narrow notches. Remove any backdrop pixels it
  // carried across the outline, while keeping pale motifs inside the item.
  const clean = mask.slice(), ink = visibleInk(analysis)
  const gap = Math.max(3, Math.round(Math.min(w,h)*.023))
  for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
    const i = y*image.width+x
    if (mask[i] !== 3) continue
    if (x-left >= gap && right-x >= gap &&
      mask[i-gap]===3 && mask[i+gap]===3 &&
      mask[i-image.width*gap]===3 && mask[i+image.width*gap]===3) continue
    if (!ink(x,y)) clean[i] = 0
  }
  const front = paintPanel({...analysis,mask:clean},columns,top,bottom,color)
  return {variant,color,trimColor,front}
}
