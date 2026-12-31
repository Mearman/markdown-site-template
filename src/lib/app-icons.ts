/** A PNG generated from `app/icon.svg` at build time, since the repository holds no binary files. */
export interface AppIcon {
  /** The file name under `/icons/`. */
  readonly name: string;
  /** The manifest purpose, or undefined for an icon the manifest does not list. */
  readonly purpose: 'any' | 'maskable' | undefined;
  /** The width and height in pixels. */
  readonly size: number;
  /** The share of the square the drawing covers. The rest is the drawing's own background colour, so the result has square, opaque corners. */
  readonly scale: number;
}

/** The share of a maskable icon the drawing covers, which keeps the whole drawing inside the circle of 40% radius that every mask shows: https://www.w3.org/TR/appmanifest/#icon-masks */
const maskableScale = 0.8;

export const appIcons: readonly AppIcon[] = [
  { name: 'icon-192.png', purpose: 'any', scale: 1, size: 192 },
  { name: 'icon-512.png', purpose: 'any', scale: 1, size: 512 },
  { name: 'maskable-512.png', purpose: 'maskable', scale: maskableScale, size: 512 },
  { name: 'apple-touch-icon.png', purpose: undefined, scale: 1, size: 180 },
];
