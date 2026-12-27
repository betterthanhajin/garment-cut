# Garment Cut

[Try the live demo](https://garment-cut.vercel.app/) · [Install](#install) · [API and pose coordinates](docs/API.md) · [Limitations](#choosing-photos) · [MIT license](LICENSE)

Cut a garment out of a flat-lay photo with JavaScript. Use the transparent PNG on its own, or place a top on a front-facing portrait. For a quick preview, open the demo and select **Try on**. The jacket and portrait are already loaded.

The library works with RGBA pixels in a browser, a Web Worker or Node.js. It ships as an ES module with TypeScript definitions and zero runtime dependencies. The live demo processes photos in the browser without uploading them.

![A red varsity jacket, its transparent cutout, and the separate front and sleeve textures returned by Garment Cut](docs/images/extraction.png)

## Run the demo

[Open Garment Cut](https://garment-cut.vercel.app/) on your phone or desktop. No installation or sign-in is required. Try the three sample images or choose your own photos, then save the results as PNGs. Photos stay in your browser.

- **Extract** lets you compare the input, cutout and fabric panels. Choose your own image or switch from the jacket to the [sample dress](docs/images/dress.png). Select a type to override the outline estimate or to analyze a bag, a shoe or headwear.
- **Try on** places the jacket on the sample portrait. Choose a different top or portrait, then select **Adjust fit**. Drag the points or move them with the arrow keys. **Save PNG** exports the result without the guides.

![A jacket and a front-facing portrait beside the 2D try-on rendered from the actual jacket pixels](docs/images/try-on.png)

The input photos were generated for this demo. These screenshots show the running app. The cutouts, clothing panels and fitted jacket come from the JavaScript library.

### Run from source

With Git and Node.js 18.12 or newer, run the following commands.

```sh
git clone https://github.com/betterthanhajin/garment-cut.git
cd garment-cut
npm run demo
```

Open [localhost on port 4173](http://127.0.0.1:4173/). No package installation is needed.

### Build a standalone demo

To share the demo as one file, run these commands in the cloned repository.

```sh
npm ci
npm run build:demo
```

Open `dist/index.html` directly, send a copy, or serve it unchanged on a static host at any path. The file includes the library, styles, sample images and MIT license. It uses manual joint placement for new portraits and makes no network requests after loading. The optional automatic detector is available when running from source.

With Google Chrome installed, run `npm run test:demo` to rebuild the file and check extraction, manual fitting and PNG downloads offline at a mobile viewport size.

### Optional automatic pose detection

The live demo uses adjustable points for new portraits. To estimate joints automatically, run `npm run demo:pose` in the cloned repository. Stop the local server first if it is running. This downloads a pinned [MediaPipe Pose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) runtime and Lite model to `.pose/`. The [setup script](examples/setup-pose.mjs) verifies each downloaded file before use.

The model runs locally in the browser. If detection fails, you can still place the points yourself. The optional detector is separate from the library and is never used to segment the garment. The demo serves files on loopback and reads chosen photos in the browser.

## Install

Install directly from GitHub in an existing JavaScript or TypeScript project.

```sh
npm install git+https://github.com/betterthanhajin/garment-cut.git
```

### Extract a transparent PNG in the browser

Pass a canvas containing one item, with each side between 12 and 1200 pixels. The returned cutout is tightly cropped. Its `bounds` tell you where the crop came from.

```js
import { analyzeGarment } from 'garment-cut';

export function cutOut(canvas) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const item = analyzeGarment(ctx.getImageData(0, 0, width, height));
  if (!item) return null;

  const cut = item.cutout;
  const output = document.createElement('canvas');
  output.width = cut.width;
  output.height = cut.height;
  const pixels = new ImageData(cut.data, cut.width, cut.height);
  output.getContext('2d').putImageData(pixels, 0, 0);
  return new Promise(resolve => output.toBlob(resolve, 'image/png'));
}
```

The [API guide](docs/API.md) includes a working pose for the sample portrait and shows how to use the same pixel buffers outside the browser.

| Function | Input | Output |
| --- | --- | --- |
| `analyzeGarment` | A top, dress or skirt laid flat | Cutout, colors, fitted front texture, silhouette and available sleeve panels |
| `analyzeAccessory` | A bag, side view of a single shoe, or headwear, with its category | Cutout, texture, trim color and estimated variant |
| `tryOnTop` | A portrait, an analyzed top and joint coordinates | A new RGBA image at the portrait's resolution |

## How it works

A pale shirt on a white surface can disappear into the background on one side and cast a dark shadow on the other. The [background model](src/garment.js) samples all four edges of the photo to estimate how the color changes across the frame. The [image tests](test/garment.test.mjs) cover light fabric, uneven illumination and soft shadows with synthetic inputs. Run `node --test test/garment.test.mjs` to try these cases without the browser.

1. [Estimate the background](src/garment.js) from the edges, accounting for gradual changes in lighting. Isolate the foreground and measure its outline row by row.
2. [Find the panels](src/top-panels.js) using the silhouette and visible seams. Sample the front and sleeves separately so a contrasting sleeve can keep its own stripes.
3. [Warp the top](src/try-on.js) onto the portrait. The torso follows the shoulders and hips. The sleeves follow the arms. The renderer samples the original fabric, adds shading and composites it over a copy of the portrait.

## Choosing photos

Use a single front-facing item with a little space around it, a plain or transparent background and sleeves that are easy to distinguish from the body. Crop away shopping controls, price labels and extra views. White fabric on white, deep shadows, lace and folded arms can confuse the outline.

Try-on supports **tops in a front view**. Choose a portrait with the shoulders, wrists and hips visible and arms slightly away from the torso. Hair, crossed arms or loose clothing may show through or be covered. The result is a styling preview. It cannot determine clothing size, reconstruct the back, simulate fabric physics or predict the physical fit.

## Development

Run `npm test` for synthetic image tests covering extraction, accessory variants, sleeve layouts, pose validation and compositing. To exercise the UI, see the [browser example](examples/demo.js).

[MIT](LICENSE) © 2026 betterthanhajin. Optional downloads are governed by their respective upstream terms.
