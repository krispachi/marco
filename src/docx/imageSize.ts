export type RasterType = 'png' | 'jpg' | 'gif' | 'bmp';

export interface ImageInfo {
  type: RasterType;
  /** Size in pixels. */
  width: number;
  height: number;
}

/**
 * Reads the type and pixel size of an image from its header. Only formats that Word
 * can show are recognized; anything else (SVG, WebP, AVIF) returns undefined.
 */
export function readImageInfo(data: Uint8Array): ImageInfo | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const length = data.byteLength;

  // PNG: signature, then the IHDR chunk with width and height.
  if (length >= 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) {
    return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) };
  }

  // GIF: "GIF87a" or "GIF89a", then little-endian width and height.
  if (length >= 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) {
    return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }

  // BMP: "BM", size in the info header. The height is negative for top-down images.
  if (length >= 26 && data[0] === 0x42 && data[1] === 0x4d) {
    return { type: 'bmp', width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) };
  }

  // JPEG: walk the segments until a start-of-frame marker, which holds the size.
  if (length >= 4 && data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < length) {
      if (data[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = data[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      const isStartOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isStartOfFrame) {
        return { type: 'jpg', height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
      }
      offset += 2 + view.getUint16(offset + 2);
    }
  }
  return undefined;
}
