import { describe, expect, it } from "vitest"
import { fitWithin, PHOTO_MAX_EDGE, photoOutput, photoSource } from "@/lib/images/fit"

describe("photoSource", () => {
  it("sends JPEG, PNG and WebP as they are and offers the original on failure", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", " IMAGE/JPEG "]) {
      expect(photoSource(type, "photo.jpg")).toEqual({ format: "web", transcode: false, offerOriginal: true })
    }
  })

  it("trusts a web MIME type over the file name", () => {
    expect(photoSource("image/jpeg", "IMG_0001.HEIC").format).toBe("web")
  })

  it("always transcodes HEIC/HEIF and never offers its original", () => {
    const heif = { format: "heif", transcode: true, offerOriginal: false }
    expect(photoSource("image/heic", "IMG_0001.HEIC")).toEqual(heif)
    expect(photoSource("image/heif", "photo")).toEqual(heif)
    expect(photoSource("image/heic-sequence", "photo")).toEqual(heif)
    expect(photoSource("", "IMG_0001.HEIC")).toEqual(heif)
    expect(photoSource("application/octet-stream", "IMG_0001.heif")).toEqual(heif)
  })

  it("transcodes an empty or unknown type but still offers the original", () => {
    const other = { format: "other", transcode: true, offerOriginal: true }
    expect(photoSource("", "image.jpg")).toEqual(other)
    expect(photoSource("", "")).toEqual(other)
    expect(photoSource("image/avif", "photo.avif")).toEqual(other)
  })
})

describe("fitWithin", () => {
  it("scales a landscape photo so the long edge is the maximum", () => {
    expect(fitWithin(4032, 3024, PHOTO_MAX_EDGE)).toEqual({ width: 2400, height: 1800, scaled: true })
  })

  it("scales a portrait photo by its height", () => {
    expect(fitWithin(3024, 4032, PHOTO_MAX_EDGE)).toEqual({ width: 1800, height: 2400, scaled: true })
    expect(fitWithin(1000, 4000, 2400)).toEqual({ width: 600, height: 2400, scaled: true })
  })

  it("leaves an already small image unchanged, including one exactly at the limit", () => {
    expect(fitWithin(1200, 1600, PHOTO_MAX_EDGE)).toEqual({ width: 1200, height: 1600, scaled: false })
    expect(fitWithin(2400, 1000, PHOTO_MAX_EDGE)).toEqual({ width: 2400, height: 1000, scaled: false })
  })

  it("keeps a square image square", () => {
    expect(fitWithin(3000, 3000, PHOTO_MAX_EDGE)).toEqual({ width: 2400, height: 2400, scaled: true })
  })

  it("never rounds a very thin image down to zero", () => {
    expect(fitWithin(10000, 1, PHOTO_MAX_EDGE)).toEqual({ width: 2400, height: 1, scaled: true })
  })

  it("returns null for zero, negative or invalid sizes", () => {
    expect(fitWithin(0, 1000, PHOTO_MAX_EDGE)).toBeNull()
    expect(fitWithin(1000, 0, PHOTO_MAX_EDGE)).toBeNull()
    expect(fitWithin(-5, 1000, PHOTO_MAX_EDGE)).toBeNull()
    expect(fitWithin(Number.NaN, 1000, PHOTO_MAX_EDGE)).toBeNull()
    expect(fitWithin(Number.POSITIVE_INFINITY, 1000, PHOTO_MAX_EDGE)).toBeNull()
    expect(fitWithin(1000, 1000, 0)).toBeNull()
  })
})

describe("photoOutput", () => {
  const now = new Date("2026-11-29T08:34:05.000Z")

  it("names a JPEG blob receipt-<Auckland timestamp>.jpg", () => {
    expect(photoOutput("image/jpeg", now)).toEqual({ name: "receipt-20261129-213405.jpg", type: "image/jpeg" })
  })

  it("names a PNG fallback blob .png", () => {
    expect(photoOutput("image/png", now)).toEqual({ name: "receipt-20261129-213405.png", type: "image/png" })
  })

  it("uses the Auckland calendar day across midnight UTC", () => {
    expect(photoOutput("image/jpeg", new Date("2026-11-29T11:00:00.000Z"))?.name).toBe("receipt-20261130-000000.jpg")
  })

  it("returns null for any other or missing blob type", () => {
    expect(photoOutput("", now)).toBeNull()
    expect(photoOutput("image/webp", now)).toBeNull()
  })
})
