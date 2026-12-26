import { analyzeAccessory, analyzeGarment, tryOnTop } from 'garment-cut';
import type { PixelBuffer, Pose } from 'garment-cut';

declare const photo: ImageData, person: PixelBuffer, pose: Pose;
const top = analyzeGarment(photo, { kind: 'top' });
if (top) {
  const cut = top.cutout;
  new ImageData(cut.data, cut.width, cut.height);
  if (top.sleeveLayout === 'paired') {
    const left: PixelBuffer = top.leftArm;
    const right: PixelBuffer = top.rightArm;
    void [left, right];
  }
  if (top.sleeveLayout === 'single') {
    const sleeve: PixelBuffer = top.sleeve;
    void sleeve;
  }
  const preview = tryOnTop(person, top, pose);
  if (preview) new ImageData(preview.data, preview.width, preview.height);
}
const shoe = analyzeAccessory(photo, 'shoes');
if (shoe) {
  const value: boolean = shoe.toeLeft;
  void value;
}
// @ts-expect-error A bag does not have an orientation field for shoes.
analyzeAccessory(photo, 'bag')?.toeLeft;
// @ts-expect-error Unknown garment types are rejected.
analyzeGarment(photo, { kind: 'shoes' });
// @ts-expect-error An accessory requires an explicit family.
analyzeAccessory(photo);
