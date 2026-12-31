const hexColour = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

/* The constants of the WCAG 2 relative luminance definition: sRGB channel weights, the linear segment and the gamma curve. */
const srgb = { flare: 0.05, gamma: 2.4, linearDivisor: 12.92, linearThreshold: 0.040_45, maxChannel: 255, offset: 0.055, weightBlue: 0.0722, weightGreen: 0.7152, weightRed: 0.2126 } as const;
const hexBase = 16;
const hexDigits = 2;

/** A colour as its red, green and blue channels, each from 0 to 1. */
export type Channels = readonly [number, number, number];

/**
 * The sRGB channels of a colour.
 * @param colour - A `#rrggbb` colour.
 * @returns Its gamma-encoded red, green and blue, each from 0 to 1.
 * @throws Error - when the colour is not `#rrggbb`.
 */
export function channelsOf(colour: string): Channels {
  const match = hexColour.exec(colour);
  if (match === null) {
    throw new Error(`${colour} is not a #rrggbb colour`);
  }
  const [, red, green, blue] = match;
  const channel = (digits: string | undefined): number => Number.parseInt(digits ?? '', hexBase) / srgb.maxChannel;

  return [channel(red), channel(green), channel(blue)];
}

/**
 * A function applied to each channel of a colour.
 * @param channels - Red, green and blue.
 * @param change - What to do to one channel.
 * @returns The three channels changed.
 */
export function eachChannel(channels: Channels, change: (channel: number) => number): Channels {
  return [change(channels[0]), change(channels[1]), change(channels[2])];
}

/**
 * The `#rrggbb` colour of some sRGB channels, each clamped to the gamut and rounded to the nearest of the 256 levels.
 * @param channels - Gamma-encoded red, green and blue.
 * @returns The colour, in lower case.
 */
export function hexOf(channels: Channels): string {
  return `#${channels.map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * srgb.maxChannel).toString(hexBase).padStart(hexDigits, '0')).join('')}`;
}

/**
 * The sRGB transfer function undone: a gamma-encoded channel as linear light.
 * @param channel - A gamma-encoded channel from 0 to 1.
 * @returns The linear channel from 0 to 1.
 */
export function linearise(channel: number): number {
  return channel <= srgb.linearThreshold ? channel / srgb.linearDivisor : ((channel + srgb.offset) / (1 + srgb.offset)) ** srgb.gamma;
}

/**
 * The sRGB transfer function: a linear channel gamma-encoded, the inverse of `linearise`.
 * @param channel - A linear channel from 0 to 1.
 * @returns The gamma-encoded channel from 0 to 1.
 */
export function encode(channel: number): number {
  return channel <= srgb.linearThreshold / srgb.linearDivisor ? channel * srgb.linearDivisor : (1 + srgb.offset) * channel ** (1 / srgb.gamma) - srgb.offset;
}

/**
 * The WCAG 2 relative luminance of a colour given as linear channels.
 * @param linear - Linear red, green and blue.
 * @returns The luminance from 0 to 1.
 */
export function luminanceOfLinear(linear: Channels): number {
  return srgb.weightRed * linear[0] + srgb.weightGreen * linear[1] + srgb.weightBlue * linear[2];
}

function luminance(colour: string): number {
  return luminanceOfLinear(eachChannel(channelsOf(colour), linearise));
}

/**
 * The WCAG 2 contrast ratio between two opaque colours, the same whichever is given first.
 * @param a - A `#rrggbb` colour.
 * @param b - Another `#rrggbb` colour.
 * @returns A ratio from 1 to 21.
 * @throws Error - when either colour is not `#rrggbb`.
 */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);

  return ((light ?? 0) + srgb.flare) / ((dark ?? 0) + srgb.flare);
}
