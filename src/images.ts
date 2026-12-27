import { Image } from 'react-native';
import type { FlumeHost } from './store';

// The next number `require` gives an image. They go up by one from 1.
let next = 1;

// Tells native about the images required since the last call. A cell holds only the number of one, and the thread it runs on
// cannot look it up.
export function sendImages(host: Pick<FlumeHost, 'addImages'>): void {
  const images: [number, string, number, number][] = [];
  try {
    for (let source = Image.resolveAssetSource(next); source != null; ) {
      images.push([next, source.uri ?? '', source.width ?? 0, source.height ?? 0]);
      next++;
      source = Image.resolveAssetSource(next);
    }
  } catch {
    // One that cannot be resolved is passed over from the next render on, and a cell that shows it warns.
    next++;
  }
  if (images.length > 0) host.addImages(images);
}
