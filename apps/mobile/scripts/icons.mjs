// Run with: node scripts/icons.mjs (from apps/mobile). Needs the sharp package from the workspace root.
// Generates OMNI's app icons from the same geometry as ui/Wordmark.tsx's Mark.
import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets') + '/';
const INK = '#121211', MARIGOLD = '#F2A93B';
function ring(canvas, diameter, color, bg) {
  const stroke = diameter * 0.2, r = (diameter - stroke) / 2, circ = 2 * Math.PI * r, c = canvas / 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">
  ${bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : ''}
  <circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}"
    stroke-dasharray="${circ * 0.86} ${circ * 0.14}" stroke-dashoffset="${-circ * 0.195}" transform="rotate(-90 ${c} ${c})"/>
</svg>`);
}
const jobs = [
  ['icon.png', 1024, ring(1024, 540, MARIGOLD, INK)],
  ['android-icon-background.png', 1024, Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="100%" height="100%" fill="${INK}"/></svg>`)],
  // Adaptive icons are cropped to the centre 66%, so the mark stays well inside it.
  ['android-icon-foreground.png', 1024, ring(1024, 480, MARIGOLD)],
  ['android-icon-monochrome.png', 1024, ring(1024, 480, '#FFFFFF')],
  ['splash-icon.png', 512, ring(512, 440, MARIGOLD)],
  ['favicon.png', 48, ring(48, 34, MARIGOLD, INK)],
  // Android status-bar icons must be a white silhouette on transparency.
  ['notification-icon.png', 96, ring(96, 76, '#FFFFFF')],
];
await (async () => {
  for (const [name, size, svg] of jobs) {
    await sharp(svg).resize(size, size).png({ compressionLevel: 9 }).toFile(out + name);
    console.log('wrote', name, size);
  }
})();
