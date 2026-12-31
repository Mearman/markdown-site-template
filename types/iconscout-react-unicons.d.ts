declare module '@iconscout/react-unicons' {
  import type { ComponentType, SVGProps } from 'react';

  /* The package ships no types. Each icon is a component taking a size and colour, plus any SVG attribute. */
  export interface Unicon {
    readonly color?: string;
    readonly size?: number | string;
  }

  export type UniconComponent = ComponentType<Unicon & Omit<SVGProps<SVGSVGElement>, 'color' | 'size'>>;

  export const UilBooks: UniconComponent;
  export const UilBrightness: UniconComponent;
  export const UilDesktop: UniconComponent;
  export const UilExternalLinkAlt: UniconComponent;
  export const UilFileAlt: UniconComponent;
  export const UilGithubAlt: UniconComponent;
  export const UilMoon: UniconComponent;
  export const UilMoonEclipse: UniconComponent;
  export const UilNewspaper: UniconComponent;
  export const UilPen: UniconComponent;
  export const UilSun: UniconComponent;
  export const UilTagAlt: UniconComponent;
}
