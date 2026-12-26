// A sweater laid flat can have no daylight at all between the sleeves
// and the body. Find the hem and both cuffs before treating it as a skirt.
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const span = row => row.rowRight - row.rowLeft + 1;
const middle = row => (row.rowLeft + row.rowRight) / 2;

function percentile(list, fraction) {
  return list.sort((a,b) => a-b)[Math.round((list.length - 1) * fraction)];
}

export function longTop(rows) {
  const height = rows.length;
  const band = (a, b) => rows.slice(Math.floor(a * height), Math.ceil(b * height));
  const lower = band(.52, .82);
  const width = percentile(lower.map(span), .85);
  if (width < 28 || height < .73 * width || height > 1.72 * width) return null;
  if (lower.filter(row => row.width > .81 * width).length < lower.length * .55) return null;

  const center = percentile(lower.map(middle), .5);
  const hem = rows.findLastIndex(row => row.bodyLeft <= center - width * .2
    && row.bodyRight >= center + width * .2);
  if (hem < height * .66) return null;

  // Below a shorter body only the cuffs remain. A low hollow at the
  // middle of the outline is insufficient: there must be fabric on both sides.
  const tails = rows.slice(hem + 1).filter(row => row.rowLeft < center - .34 * width
    && row.rowRight > center + .34 * width && row.width < .32 * width);
  const cuffs = tails.length >= Math.max(3, height * .026);

  // A hood has a tall, narrow crown, followed by a second, much broader
  // shoulder slope. A waistband that simply flares towards the hem does not.
  const crown = percentile(band(.14, .24).map(span), .5);
  const rounded = percentile(band(0, .06).map(span), .5) < crown * .86
    && percentile(band(.09, .16).map(span), .5) > crown * .82;
  const hooded = rounded && crown > .22 * width && crown < .49 * width
    && percentile(band(.21, .29).map(span), .5) <= crown * 1.08
    && percentile(band(.44, .57).map(span), .5) > .7 * width
    && (cuffs || percentile(band(.93, .98).map(span), .5) < .96 * width);
  if (!cuffs && !hooded) return null;

  const start = rows.findIndex(row => row.width >= width * (hooded ? .58 : .33)
    && row.bodyLeft < center && row.bodyRight > center);
  if (start < 0 || start >= hem * .53) return null;
  const cuffWidth = cuffs ? percentile(tails.map(row => row.width), .65) : width * .19;
  const bodyWidth = Math.round(clamp(width - 2 * cuffWidth, .53 * width, .68 * width));
  return { start, hem, center, width, bodyWidth, hooded };
}

// Follow the shoulder line down to the hem instead of stretching the
// outermost pixel in every row into a horizontal streak.
export function topPattern({ rows, panels, mask, top, image }) {
  const { start, hem, bodyWidth, width, center, hooded } = panels;
  const end = hem - Math.round((hem - start) * .012);
  const inset = Math.max(1, Math.round(width * .012));
  const front = v => {
    const rowIndex = Math.round(start + (end - start) * v);
    const row = rows[rowIndex];
    const rise = Math.min(1, v / .32);
    const half = bodyWidth * (.48 - (hooded ? .08 : .22) * (1 - rise) ** 2);
    const radius = Math.max(1, Math.min(Math.round(half),
      Math.floor(center - row.bodyLeft - inset), Math.floor(row.bodyRight - center - inset)));
    return { rowIndex, left: Math.round(center - radius), right: Math.round(center + radius) };
  };

  function arm(side) {
    const path = [];
    for (let y = start; y < rows.length; y += 1) {
      const row = rows[y];
      const outer = side < 0 ? row.rowLeft : row.rowRight;
      const offset = (top + y) * image.width;
      const limit = center + side * bodyWidth * .49;
      let inner = outer;
      // A gap next to the cuff must not be resampled as a sleeve stripe.
      while ((inner - limit) * side > 1 && mask[offset + inner - side] === 3) inner -= side;
      const span = Math.abs(outer - inner);
      if (span < Math.max(4, width * .047)) continue;
      const trim = Math.max(1, Math.round(span * .15));
      path.push({ rowIndex: y, left: Math.min(inner, outer) + trim, right: Math.max(inner, outer) - trim });
    }
    return path;
  }
  return { front, left: arm(-1), right: arm(1), height: end - start + 1 };
}
