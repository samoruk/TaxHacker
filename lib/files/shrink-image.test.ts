import sharp from "sharp"
import { afterEach, describe, expect, it, vi } from "vitest"
import { crc32 } from "zlib"
import { isAnimatedPng, isShrinkable, shrinkImage, webpName } from "./shrink-image"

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

type PngChunk = { type: string; data: Buffer }

function pngChunks(png: Buffer): PngChunk[] {
  const chunks: PngChunk[] = []
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset)
    chunks.push({
      type: png.toString("latin1", offset + 4, offset + 8),
      data: png.subarray(offset + 8, offset + 8 + length),
    })
    offset += 12 + length
  }
  return chunks
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "latin1"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function uint32s(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((value, i) => out.writeUInt32BE(value, i * 4))
  return out
}

function frameControl(sequence: number, width: number, height: number): Buffer {
  const delay = Buffer.from([0, 1, 0, 10, 0, 0])
  return pngChunk("fcTL", Buffer.concat([uint32s(sequence, width, height, 0, 0), delay]))
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// sharp cannot write APNG, so two of its PNGs are stitched into one
async function animatedPng(): Promise<Buffer> {
  const [first, second] = (await frames(2)).map(pngChunks)
  const header = first.find((chunk) => chunk.type === "IHDR")!
  const width = header.data.readUInt32BE(0)
  const height = header.data.readUInt32BE(4)
  const idat = (chunks: PngChunk[]) => chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data)
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header.data),
    pngChunk("acTL", uint32s(2, 0)),
    frameControl(0, width, height),
    ...idat(first).map((data) => pngChunk("IDAT", data)),
    frameControl(1, width, height),
    ...idat(second).map((data, i) => pngChunk("fdAT", Buffer.concat([uint32s(2 + i), data]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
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

describe("isAnimatedPng", () => {
  it("finds acTL before the first IDAT", async () => {
    expect(isAnimatedPng(await animatedPng())).toBe(true)
  })

  it("rejects a truncated acTL, an acTL of the wrong length, an acTL after IDAT and a missing IHDR", async () => {
    const still = pngChunks(await solid(16, 16).png().toBuffer())
    const header = pngChunk("IHDR", still.find((chunk) => chunk.type === "IHDR")!.data)
    const idat = pngChunk("IDAT", still.find((chunk) => chunk.type === "IDAT")!.data)
    const actl = pngChunk("acTL", uint32s(2, 0))
    const iend = pngChunk("IEND", Buffer.alloc(0))
    expect(isAnimatedPng(Buffer.concat([PNG_SIGNATURE, header, actl, idat, iend]))).toBe(true)
    expect(isAnimatedPng(Buffer.concat([PNG_SIGNATURE, header, actl.subarray(0, actl.length - 2)]))).toBe(false)
    expect(isAnimatedPng(Buffer.concat([PNG_SIGNATURE, header, pngChunk("acTL", uint32s(2)), idat, iend]))).toBe(false)
    expect(isAnimatedPng(Buffer.concat([PNG_SIGNATURE, header, idat, actl, iend]))).toBe(false)
    expect(isAnimatedPng(Buffer.concat([PNG_SIGNATURE, actl, header, idat, iend]))).toBe(false)
  })

  it("is false for a still PNG, other formats and truncated bytes", async () => {
    const still = await solid(16, 16).png().toBuffer()
    expect(isAnimatedPng(still)).toBe(false)
    expect(isAnimatedPng(await solid(16, 16).jpeg().toBuffer())).toBe(false)
    expect(isAnimatedPng(still.subarray(0, 20))).toBe(false)
    expect(isAnimatedPng(Buffer.alloc(0))).toBe(false)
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
    const out = await sharp(result.buffer).metadata()
    expect(out.format).toBe("webp")
    expect(out.width).toBe(500)
    expect(out.height).toBe(400)
  })

  // kept small: AV1 encoding on sharp's wasm build takes seconds for a 2400 px image
  it("converts a real AVIF to WebP", async () => {
    const buffer = await solid(300, 200).avif().toBuffer()
    const input = await sharp(buffer).metadata()
    expect(input.format).toBe("heif")
    expect(input.compression).toBe("av1")
    const result = await shrinkImage({ buffer, filename: "photo.avif", mimetype: "image/avif" })
    expect(result.shrunk).toBe(true)
    expect(result.filename).toBe("photo.webp")
    expect(result.mimetype).toBe("image/webp")
    const out = await sharp(result.buffer).metadata()
    expect(out.format).toBe("webp")
    expect(out.width).toBe(300)
    expect(out.height).toBe(200)
  })

  it("keeps PDF, HTML and empty bytes without logging an error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const uploads = [
      {
        buffer: Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"),
        filename: "invoice.pdf",
        mimetype: "application/pdf",
      },
      { buffer: Buffer.from("<html><body>receipt</body></html>"), filename: "receipt.html", mimetype: "text/html" },
      { buffer: Buffer.alloc(0), filename: "empty.jpg", mimetype: "image/jpeg" },
    ]
    for (const upload of uploads) {
      expectUnchanged(await shrinkImage(upload), upload.buffer, upload.filename, upload.mimetype)
    }
    expect(errors).not.toHaveBeenCalled()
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

  it("keeps a 2-frame animated PNG", async () => {
    const buffer = await animatedPng()
    const chunks = pngChunks(buffer)
    expect(chunks.find((chunk) => chunk.type === "acTL")!.data.readUInt32BE(0)).toBe(2)
    expect(chunks.filter((chunk) => chunk.type === "fcTL")).toHaveLength(2)
    expect(chunks.some((chunk) => chunk.type === "fdAT")).toBe(true)
    const input = await sharp(buffer).metadata()
    expect(input.format).toBe("png")
    expect(input.pages ?? 1).toBe(1)
    const result = await shrinkImage({ buffer, filename: "anim.png", mimetype: "image/png" })
    expectUnchanged(result, buffer, "anim.png", "image/png")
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

  it("keeps and logs a JPEG whose header is cut off", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const buffer = (await solid(800, 600).jpeg().toBuffer()).subarray(0, 20)
    const result = await shrinkImage({ buffer, filename: "stub.jpg", mimetype: "image/jpeg" })
    expectUnchanged(result, buffer, "stub.jpg", "image/jpeg")
    expect(errors).toHaveBeenCalled()
  })
})
