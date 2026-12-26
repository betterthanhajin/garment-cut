/** Row-major, 8-bit RGBA. Browser ImageData can be passed directly. */
export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** The renderer allocates ordinary ArrayBuffers, suitable for new ImageData().
 * The slice result type captures that guarantee across TypeScript versions. */
export interface OutputPixels extends PixelBuffer {
  data: ReturnType<Uint8ClampedArray['slice']>;
}

export interface Bounds {
  /** Left and top edges in the input image, in pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type GarmentKind = 'top' | 'dress' | 'skirt';
export type AccessoryKind = 'bag' | 'shoes' | 'headwear';
export type HexColor = `#${string}`;

export interface GarmentOptions {
  /** Override the shape estimate when the garment category is known. */
  kind?: GarmentKind;
}

export interface GarmentShape {
  /** Relative waist positions in the fitted panel and detected silhouette. */
  waistY: number;
  sourceWaistY: number;
  hemWidthRatio: number;
  /** Only set for the paired long-sleeve fit. Measurements are in source pixels. */
  profile?: 'sweater' | 'hooded';
  bodyWidth?: number;
  bodyHeight?: number;
}

export interface Extraction {
  bounds: Bounds;
  /** Cropped foreground with transparent padding. */
  cutout: OutputPixels;
  /** Opaque rectangular texture, remapped for rendering. */
  front: OutputPixels;
  color: HexColor;
}

export type SleevePanels =
  | { sleeveLayout: 'paired'; leftArm: OutputPixels; rightArm: OutputPixels; sleeve: null }
  | { sleeveLayout: 'single'; leftArm: null; rightArm: null; sleeve: OutputPixels }
  | { sleeveLayout: 'none'; leftArm: null; rightArm: null; sleeve: null };

export type Garment = Extraction & SleevePanels & {
  type: GarmentKind;
  shape: GarmentShape;
  sleeves: 'long' | 'short' | 'none';
  hooded: boolean;
  sleeveColor: HexColor;
  hemColor: HexColor;
  strapColor: HexColor | undefined;
};

export type Accessory = Extraction & { trimColor: HexColor } & (
  | { type: 'bag'; variant: 'satchel' | 'crescent' }
  | { type: 'shoes'; variant: 'sneaker' | 'flat'; toeLeft: boolean }
  | { type: 'headwear'; variant: 'brim' | 'beret' | 'bow' | 'clip' }
);

export interface Point { x: number; y: number }

/** Pixel coordinates, with left and right as seen in the photo. */
export interface Pose {
  leftShoulder: Point;
  rightShoulder: Point;
  leftHip: Point;
  rightHip: Point;
  /** Required for short and long sleeves. */
  leftElbow?: Point;
  rightElbow?: Point;
  /** Required for long sleeves. */
  leftWrist?: Point;
  rightWrist?: Point;
}

/** Analyze a single front-facing garment. Returns null on invalid input or an unusable fit. */
export function analyzeGarment(image: PixelBuffer, options?: GarmentOptions): Garment | null;

/** The caller supplies the accessory family. The variant is estimated from its outline. */
export function analyzeAccessory<T extends AccessoryKind>(
  image: PixelBuffer,
  type: T
): Extract<Accessory, { type: T }> | null;

/** Composite a top onto a frontal photo. Returns null if the input or pose is unsuitable. */
export function tryOnTop(person: PixelBuffer, garment: Garment, pose: Pose): OutputPixels | null;
