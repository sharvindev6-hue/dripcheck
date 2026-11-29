import { describe, expect, it } from 'vitest'
import { MAX_STORED_EDGE, sanitizeImage, sniffImageMime } from './images'

async function jpegWithExif(width: number, height: number): Promise<Buffer> {
  return sharpBuffer(width, height)
}

async function sharpBuffer(width: number, height: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 60, b: 120 } },
  })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 90 })
    .toBuffer()
}

async function plainJpeg(width: number, height: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp({
    create: { width, height, channels: 3, background: { r: 40, g: 60, b: 120 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer()
}

describe('sniffImageMime', () => {
  it('recognises the formats the app accepts', async () => {
    expect(sniffImageMime(await jpegWithExif(64, 48))).toBe('image/jpeg')
    expect(sniffImageMime(await sharpBuffer(64, 48).then(toPng))).toBe('image/png')
    expect(sniffImageMime(await sharpBuffer(64, 48).then(toWebp))).toBe('image/webp')
  })

  it('rejects text, SVG and truncated input', () => {
    expect(sniffImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(sniffImageMime(Buffer.from('<?php echo 1; ?>'))).toBeNull()
    expect(sniffImageMime(Buffer.from([0xff, 0xd8, 0xff]))).toBeNull()
    expect(sniffImageMime(Buffer.alloc(0))).toBeNull()
  })
})

async function toPng(input: Buffer): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp(input).png().toBuffer()
}

async function toWebp(input: Buffer): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp(input).webp().toBuffer()
}

describe('sanitizeImage', () => {
  it('strips EXIF (including orientation) and stores WebP', async () => {
    const { default: sharp } = await import('sharp')
    const input = await jpegWithExif(2400, 1200)

    const before = await sharp(input).metadata()
    expect(before.orientation).toBe(6)

    const out = await sanitizeImage(input)
    const after = await sharp(out.data).metadata()

    expect(after.format).toBe('webp')
    expect(after.orientation).toBeUndefined()
    expect(after.exif).toBeUndefined()
    expect(out.contentType).toBe('image/webp')
  })

  it('caps the long edge without enlarging small photos', async () => {
    // The fixture carries orientation 6, so auto-orient turns 2400x1200 into
    // a 1200x2400 portrait before the cap is applied.
    const out = await sanitizeImage(await jpegWithExif(2400, 1200))
    expect(out.height).toBe(MAX_STORED_EDGE)
    expect(out.width).toBe(MAX_STORED_EDGE / 2)

    const small = await sanitizeImage(await plainJpeg(320, 200))
    expect(small.width).toBe(320)
    expect(small.height).toBe(200)
  })

  it('refuses bytes that are not an image', async () => {
    await expect(sanitizeImage(Buffer.from('not an image at all'))).rejects.toThrow()
    await expect(sanitizeImage(Buffer.alloc(0))).rejects.toThrow()
  })
})
