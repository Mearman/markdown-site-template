import { channelsOf, eachChannel, encode, hexOf, linearise, luminanceOfLinear } from './contrast';
import type { Channels } from './contrast';

/** The colour-vision deficiencies the site's colours are checked under: the three dichromacies and total colour blindness. */
export const VISIONS = ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'] as const;

export type Vision = (typeof VISIONS)[number];

/* A row gives one output channel as weights of the input's red, green and blue; a matrix is the red, green and blue rows. */
interface Row {
  readonly blue: number;
  readonly green: number;
  readonly red: number;
}

interface Matrix {
  readonly blue: Row;
  readonly green: Row;
  readonly red: Row;
}

/* The full-severity (1.0) simulation matrices of Machado, Oliveira and Fernandes, "A Physiologically-based Model for Simulation of Color Vision Deficiency", IEEE TVCG 15(6), 2009, as the authors publish them at https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html (snapshot https://web.archive.org/web/20261027105830/https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html). They act on linear RGB, not on gamma-encoded sRGB: applying a simulation to encoded values is the common mistake https://daltonlens.org/understanding-cvd-simulation/ describes (snapshot https://web.archive.org/web/20260627153901/https://daltonlens.org/understanding-cvd-simulation/). */
const machado: Readonly<Record<Exclude<Vision, 'achromatopsia'>, Matrix>> = {
  deuteranopia: {
    blue: { blue: 0.968_881, green: 0.042_94, red: -0.011_82 },
    green: { blue: 0.047_413, green: 0.672_501, red: 0.280_085 },
    red: { blue: -0.227_968, green: 0.860_646, red: 0.367_322 },
  },
  protanopia: {
    blue: { blue: 1.051_998, green: -0.048_116, red: -0.003_882 },
    green: { blue: 0.099_216, green: 0.786_281, red: 0.114_503 },
    red: { blue: -0.204_868, green: 1.052_583, red: 0.152_286 },
  },
  tritanopia: {
    blue: { blue: 0.303_9, green: 0.691_367, red: 0.004_733 },
    green: { blue: 0.147_602, green: 0.930_809, red: -0.078_411 },
    red: { blue: -0.178_779, green: -0.076_749, red: 1.255_528 },
  },
};

function times(matrix: Matrix, linear: Channels): Channels {
  const [red, green, blue] = linear;
  const row = (weights: Row): number => weights.red * red + weights.green * green + weights.blue * blue;

  return [row(matrix.red), row(matrix.green), row(matrix.blue)];
}

/**
 * How a colour looks to someone with a colour-vision deficiency: a dichromacy through the Machado 2009 matrices in linear RGB, and achromatopsia as the grey of the colour's own WCAG relative luminance.
 * @param colour - A `#rrggbb` colour.
 * @param vision - The deficiency.
 * @returns The simulated colour as `#rrggbb`, clamped to the sRGB gamut.
 * @throws Error - when the colour is not `#rrggbb`.
 */
export function simulate(colour: string, vision: Vision): string {
  const linear = eachChannel(channelsOf(colour), linearise);
  if (vision === 'achromatopsia') {
    const grey = luminanceOfLinear(linear);

    return hexOf(eachChannel([grey, grey, grey], encode));
  }

  return hexOf(eachChannel(eachChannel(times(machado[vision], linear), (channel) => Math.min(1, Math.max(0, channel))), encode));
}
