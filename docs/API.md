# Garment Cut API

[Quick start](../README.md) · [TypeScript declarations](../src/index.d.ts) · [Browser demo source](../examples/demo.js)

All three exports are synchronous. They return `null` when they cannot use the supplied image, category or pose. Check the result before drawing it. A non-null result is an estimate. Review the cutout before relying on the category or sleeve layout.

## Pixels in and out

```ts
interface PixelBuffer {
  width: number
  height: number
  data: Uint8ClampedArray
}
```

Use row-major red, green, blue and alpha bytes. Start in the top-left corner. The array must contain exactly `width * height * 4` entries. Each side of a garment or accessory input must be an integer from 12 through 1200. The portrait must also fit within 1200 × 1200 pixels. Preserve the aspect ratio when resizing.

Browser `ImageData` works directly. For Node.js, use an image decoder of your choice. Decode the image and apply its orientation before passing the pixels in. Given a Node `Buffer` with raw RGBA bytes, create a view without copying the underlying allocation.

```js
function rgbaView(bytes, width, height) {
  return {
    width, height,
    data: new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength),
  };
}
```

JPEG and PNG file bytes are encoded. Decode them first. The library has no DOM, file, network or image codec dependencies. For frequent fits on a large portrait, consider moving the work to a Web Worker.

## analyzeGarment(image, options?)

```js
import { analyzeGarment } from 'garment-cut';

const detected = analyzeGarment(pixels);
const chosen = analyzeGarment(pixels, { kind: 'top' });
if (chosen?.sleeveLayout === 'paired') {
  console.log(chosen.leftArm.width, chosen.rightArm.width);
}
```

`kind` accepts `'top'`, `'dress'` or `'skirt'`. Omit it to estimate the category from the silhouette. An override can correct the category of a usable cutout. A photo with no foreground still returns `null`.

| Field | Meaning |
| --- | --- |
| `bounds` | `{x, y, width, height}` of the crop, in original input pixels |
| `cutout` | Cropped RGBA image, with pixels outside the selected item cleared to transparent black |
| `front` | Opaque rectangular fabric texture fitted from the visible front |
| `type`, `sleeves`, `hooded` | Category, estimated `'long'`, `'short'` or `'none'` sleeve length, and a hood flag |
| `color`, `sleeveColor`, `hemColor`, `strapColor` | Sampled or fallback hex colors. `strapColor` can be undefined |
| `shape` | Relative waist and hem measurements, plus additional panel measurements for some long-sleeved tops |
| `sleeveLayout` | Discriminant for the available sleeve textures below |

`'paired'` provides separate `leftArm` and `rightArm` buffers. `'single'` provides one representative `sleeve` texture. `'none'` has no usable sleeve panel. Unused fields are `null`. Panel availability and sleeve length are independent.

## analyzeAccessory(image, type)

```js
import { analyzeAccessory } from 'garment-cut';

const shoe = analyzeAccessory(pixels, 'shoes');
if (shoe) console.log(shoe.variant, shoe.toeLeft, shoe.trimColor);
```

Choose the family explicitly. Each result has `type`, `variant`, `bounds`, `cutout`, `front`, `color` and `trimColor`.

| Type | View | Possible variants |
| --- | --- | --- |
| `'bag'` | Front of one bag | `satchel`, `crescent` |
| `'shoes'` | One shoe viewed from the side | `sneaker`, `flat`. The result also includes `toeLeft` |
| `'headwear'` | Front of one item | `brim`, `beret`, `bow`, `clip` |

## tryOnTop(person, garment, pose)

Use the `'top'` result of `analyzeGarment`. This function reads the cutout directly, preserving the original collar, artwork and cuffs. Treat the garment buffers as immutable. If you edit the source image, analyze it again.

Coordinates belong to the **displayed portrait**. The left shoulder is on the viewer's left. X increases to the right and Y increases downward. Apply any mirroring or resizing to both the image and its points. The [optional detector adapter](../examples/pose.js) converts anatomical landmark indices to image sides while keeping each arm together.

| Estimated sleeves | Required points on each side |
| --- | --- |
| `none` | Shoulder, hip |
| `short` | Shoulder, hip, elbow |
| `long` | Shoulder, hip, elbow, wrist |

This example uses the [900 × 1200 sample portrait](../examples/images/model.jpg) and [jacket](../examples/images/jacket.jpg). Pass their decoded RGBA pixels, resizing the jacket to a 700-pixel long edge as in the demo. For a different portrait, place or detect new points.

```js
import { analyzeGarment, tryOnTop } from 'garment-cut';

export function fitSample(person, jacket) {
  const top = analyzeGarment(jacket, { kind: 'top' });
  if (!top) return null;

  const point = (x, y) => ({
    x: x * person.width / 900,
    y: y * person.height / 1200,
  });
  return tryOnTop(person, top, {
    leftShoulder: point(262, 402), rightShoulder: point(626, 402),
    leftElbow:    point(243, 679), rightElbow:    point(647, 679),
    leftWrist:    point(191, 977), rightWrist:    point(691, 977),
    leftHip:      point(317, 883), rightHip:      point(571, 883),
  });
}
```

The function returns a new `PixelBuffer` with the same dimensions as the portrait, or `null` for an unusable fit. Missing joints, points measured in normalized fractions instead of pixels, reversed sides and a collapsed torso are common reasons to recheck the pose.

## Troubleshooting

- **Background remains in the crop.** Leave a small, even margin around one garment. Try a more contrasting background or supply a transparent PNG.
- **The front texture looks stretched.** Use `cutout` to display the item's actual outline. The `front` buffer is a rectangle intended for texture mapping.
- **An arm covers the wrong side.** Check the left and right shoulders in image space. Keep each elbow and wrist paired with the same shoulder.
- **A long sleeve ends early.** Include the whole cuff in the clothing photo and both wrists in the portrait. Move the guide points to the visible joints.
