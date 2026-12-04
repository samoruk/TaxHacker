import sharp from "sharp"
import { afterEach, describe, expect, it, vi } from "vitest"
import { isShrinkable, shrinkImage, webpName } from "./shrink-image"

function solid(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } })
}

async function frames(count: number): Promise<Buffer[]> {
  const colors = [
    { r: 255, g: 0, b: 0 },
    { r: 0, g: 0, b: 255 },
  ]
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      sharp({ create: { width: 16, height: 16, channels: 3, background: colors[i % colors.length] } })
        .png()
        .toBuffer()
    )
  )
}

function expectUnchanged(
  result: Awaited<ReturnType<typeof shrinkImage>>,
  buffer: Buffer,
  filename: string,
  mimetype: string
) {
  expect(result.shrunk).toBe(false)
  expect(result.buffer).toBe(buffer)
  expect(result.filename).toBe(filename)
  expect(result.mimetype).toBe(mimetype)
}

describe("webpName", () => {
  it("replaces an upper-case extension", () => {
    expect(webpName("IMG_1234.JPG")).toBe("IMG_1234.webp")
  })

  it("appends .webp to a name with no extension", () => {
    expect(webpName("receipt")).toBe("receipt.webp")
  })

  it("replaces only the last extension of a dotted name", () => {
    expect(webpName("shop.receipt.2024.png")).toBe("shop.receipt.2024.webp")
  })

  it("keeps a leading-dot name whole", () => {
    expect(webpName(".jpg")).toBe(".jpg.webp")
  })
})

describe("isShrinkable", () => {
  it("accepts single-page raster formats and AVIF", () => {
    for (const format of ["jpeg", "png", "webp", "tiff"] as const) {
      expect(isShrinkable({ format })).toBe(true)
    }
    expect(isShrinkable({ format: "heif", compression: "av1", pages: 1 })).toBe(true)
  })

  it("rejects HEIC, GIF, SVG, PDF, multi-page input and unknown formats", () => {
    expect(isShrinkable({ format: "heif", compression: "hevc" })).toBe(false)
    expect(isShrinkable({ format: "gif" })).toBe(false)
    expect(isShrinkable({ format: "svg" })).toBe(false)
    expect(isShrinkable({ format: "pdf" })).toBe(false)
    expect(isShrinkable({ format: "webp", pages: 2 })).toBe(false)
    expect(isShrinkable({ format: "jp2" })).toBe(false)
  })
})

describe("shrinkImage", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("converts a 4000x3000 JPEG to a 2400 px WebP", async () => {
    const buffer = await solid(4000, 3000).jpeg().toBuffer()
    const result = await shrinkImage({ buffer, filename: "IMG_1234.JPG", mimetype: "image/jpeg" })
    expect(result.shrunk).toBe(true)
    expect(result.filename).toBe("IMG_1234.webp")
    expect(result.mimetype).toBe("image/webp")
    const out = await sharp(result.buffer).metadata()
    expect(out.format).toBe("webp")
    expect(out.width).toBe(2400)
    expect(out.height).toBe(1800)
  })

  it("applies EXIF orientation and strips EXIF from the output", async () => {
    const buffer = await solid(200, 100)
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret", Artist: "someone" } })
      .withMetadata({ orientation: 6 })
      .toBuffer()
    const input = await sharp(buffer).metadata()
    expect(input.orientation).toBe(6)
    expect(input.exif).toBeDefined()

    const result = await shrinkImage({ buffer, filename: "rotated.jpg", mimetype: "image/jpeg" })
    expect(result.shrunk).toBe(true)
    const out = await sharp(result.buffer).metadata()
    expect(out.width).toBe(100)
    expect(out.height).toBe(200)
    expect(out.exif).toBeUndefined()
    expect(out.orientation).toBeUndefined()
  })

  it("converts a small PNG within 2400 px without enlarging it", async () => {
    const buffer = await solid(300, 120).png().toBuffer()
    const result = await shrinkImage({ buffer, filename: "scan.png", mimetype: "image/png" })
    expect(result.shrunk).toBe(true)
    expect(result.filename).toBe("scan.webp")
    const out = await sharp(result.buffer).metadata()
    expect(out.format).toBe("webp")
    expect(out.width).toBe(300)
    expect(out.height).toBe(120)
  })

  it("converts a real JPEG uploaded with an empty type", async () => {
    const buffer = await solid(500, 400).jpeg().toBuffer()
    const result = await shrinkImage({ buffer, filename: "photo", mimetype: "" })
    expect(result.shrunk).toBe(true)
    expect(result.filename).toBe("photo.webp")
    expect(result.mimetype).toBe("image/webp")
  })

  it("keeps PDF bytes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const buffer = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n")
    const result = await shrinkImage({ buffer, filename: "invoice.pdf", mimetype: "application/pdf" })
    expectUnchanged(result, buffer, "invoice.pdf", "application/pdf")
  })

  it("keeps a GIF labelled as JPEG", async () => {
    const buffer = await solid(64, 64).gif().toBuffer()
    const result = await shrinkImage({ buffer, filename: "fake.jpg", mimetype: "image/jpeg" })
    expectUnchanged(result, buffer, "fake.jpg", "image/jpeg")
  })

  it("keeps a 2-frame animated WebP", async () => {
    const buffer = await sharp(await frames(2), { join: { animated: true } })
      .webp()
      .toBuffer()
    expect((await sharp(buffer).metadata()).pages).toBe(2)
    const result = await shrinkImage({ buffer, filename: "anim.webp", mimetype: "image/webp" })
    expectUnchanged(result, buffer, "anim.webp", "image/webp")
  })

  it("keeps a 2-page TIFF", async () => {
    const buffer = await sharp(await frames(2), { join: { animated: true } })
      .tiff()
      .toBuffer()
    expect((await sharp(buffer).metadata()).pages).toBe(2)
    const result = await shrinkImage({ buffer, filename: "scan.tiff", mimetype: "image/tiff" })
    expectUnchanged(result, buffer, "scan.tiff", "image/tiff")
  })

  it("keeps truncated JPEG bytes", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const full = await solid(800, 600).jpeg().toBuffer()
    const buffer = full.subarray(0, Math.floor(full.length / 2))
    const result = await shrinkImage({ buffer, filename: "cut.jpg", mimetype: "image/jpeg" })
    expectUnchanged(result, buffer, "cut.jpg", "image/jpeg")
    expect(errors).toHaveBeenCalled()
  })
})
