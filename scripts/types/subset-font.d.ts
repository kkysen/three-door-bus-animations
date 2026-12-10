// The part of `subset-font`'s API the exporters use; the package ships no types.
declare module "subset-font" {
  type Axis = number | { min: number; max: number; default?: number };
  interface Options {
    targetFormat?: "sfnt" | "woff" | "woff2";
    variationAxes?: Record<string, Axis>;
    noHinting?: boolean;
  }
  export default function subsetFont(
    buffer: Uint8Array,
    text: string,
    options?: Options,
  ): Promise<Uint8Array>;
}
