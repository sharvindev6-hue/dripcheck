// Image intake hardening.
//
// Wardrobe photos are personal data. Two problems are solved here:
//   1. Trust: the declared MIME type is only a hint. Every upload is sniffed
//      from its magic bytes, so a renamed SVG/HTML/polyglot file cannot reach
//      Storage, the vision models or the cutout pipeline as an "image".
//   2. Privacy: phone photos carry EXIF, including GPS coordinates. Originals
//      were previously uploaded straight from the browser, metadata intact.
//      `sanitizeImage` re-encodes through sharp, which applies the EXIF
//      orientation and then writes a fresh WebP with no metadata at all.

import sharp from 'sharp'

/** Refuse decompression bombs; a 4 MB file can otherwise decode to gigabytes. */
export const MAX_IMAGE_PIXELS = 40_000_000
/** Longest stored edge, in pixels. Phone photos are far larger than we show. */
export const MAX_STORED_EDGE = 1600
export const STORED_IMAGE_TYPE = 'image/webp'

export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/heic' | 'image/heif'

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1'])

/** Identify an image from its bytes. Unknown or non-image input returns null. */
export function sniffImageMime(input: Uint8Array): ImageMime | null {
  if (input.byteLength < 12) return null
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength)

  // JPEG: SOI marker followed by any segment marker.
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'

  if (bytes.subarray(0, 8).equals(PNG_MAGIC)) return 'image/png'

  if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }

  // ISO-BMFF: size(4) + 'ftyp' + major brand.
  if (bytes.toString('ascii', 4, 8) === 'ftyp') {
    const brand = bytes.toString('ascii', 8, 12)
    if (HEIF_BRANDS.has(brand)) {
      return brand === 'mif1' || brand === 'msf1' ? 'image/heif' : 'image/heic'
    }
  }

  return null
}

export interface SanitizedImage {
  data: Buffer
  contentType: typeof STORED_IMAGE_TYPE
  width: number
  height: number
}

/**
 * Re-encode an uploaded photo for storage: auto-orient, cap the long edge,
 * drop every metadata block (EXIF/GPS/ICC/XMP) and normalise the format.
 *
 * Throws when the bytes cannot be decoded. HEIC is the common case: sharp only
 * decodes it when libheif is available, so callers must surface a clear
 * "convert this photo" error rather than storing the untrusted original.
 */
export async function sanitizeImage(input: Buffer): Promise<SanitizedImage> {
  if (input.byteLength === 0) throw new Error('image_empty')

  const pipeline = sharp(input, {
    limitInputPixels: MAX_IMAGE_PIXELS,
    failOn: 'error',
    animated: false,
  })

  const metadata = await pipeline.metadata()
  if (!metadata.width || !metadata.height) throw new Error('image_unreadable')

  const { data, info } = await pipeline
    .rotate()
    .resize({
      width: MAX_STORED_EDGE,
      height: MAX_STORED_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .webp({ quality: 82, effort: 4 })
    .toBuffer({ resolveWithObject: true })

  return { data, contentType: STORED_IMAGE_TYPE, width: info.width, height: info.height }
}
