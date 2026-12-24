// Black or white text on a pet's color, whichever reads better on it: by WCAG's contrast, black from a luminance of
// 0.179 up
export function textOn(hex: string): string {
  const v = parseInt(hex.slice(1), 16);
  const lin = (shift: number) => {
    const c = ((v >> shift) & 255) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(16) + 0.7152 * lin(8) + 0.0722 * lin(0) > 0.179 ? "black" : "white";
}
