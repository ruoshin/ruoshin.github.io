import { Color, SRGBColorSpace } from "three";

/** A scene color. `css` starting with `--` names a custom property on
 *  `<html>`; anything else is a literal CSS color (hex, oklch(), …). */
export type Paint = {
  css: string;
  /** Post-process applied after the CSS value is resolved (e.g. lighten). */
  tweak?: (color: Color) => void;
};

let probe: CanvasRenderingContext2D | null = null;

/** Resolve any CSS color string (including oklch) to a three.js Color by
 *  letting the browser paint one pixel — three's own parser doesn't know
 *  oklch, and the theme tokens are all defined in it. */
export function cssColor(value: string, target = new Color()): Color {
  if (!probe) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    probe = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!probe) return target.set("#888888");
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#888888";
  probe.fillStyle = value;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return target.setRGB(r / 255, g / 255, b / 255, SRGBColorSpace);
}

/** Resolves paints against the page's CSS tokens. Each distinct CSS value
 *  is read and converted once, however many materials share it. */
export class Palette {
  private style = getComputedStyle(document.documentElement);
  private cache = new Map<string, Color>();

  /** The CSS value behind a paint: a token's current value, or the literal. */
  css(spec: string): string {
    return spec.startsWith("--") ? this.style.getPropertyValue(spec).trim() : spec;
  }

  /** Write the paint's color into `color` (a material's, usually). */
  bind(color: Color, paint: Paint): Color {
    const css = this.css(paint.css);
    let base = this.cache.get(css);
    if (!base) {
      base = cssColor(css);
      this.cache.set(css, base);
    }
    color.copy(base);
    paint.tweak?.(color);
    return color;
  }
}
