import { describe, expect, it } from "vitest"
import { fileDownloadHeaders, filePreviewHeaders, isInertPreviewType } from "@/lib/files/serve-headers"
import { REPORT_SANDBOX } from "@/lib/reports/headers"

describe("isInertPreviewType", () => {
  it("treats the verified raster types the preview generator emits and PDFs as inert", () => {
    for (const type of ["image/webp", "image/jpeg", "image/png", "IMAGE/WEBP", "application/pdf", "image/png; q=1"]) {
      expect(isInertPreviewType(type)).toBe(true)
    }
  })

  it("treats markup, SVG, XML, unverified images and unknown types as able to run script", () => {
    for (const type of [
      "text/html",
      "image/svg+xml",
      "application/xhtml+xml",
      "text/xml",
      "application/xml",
      "text/plain",
      "application/octet-stream",
      "image/unknown",
      "image/gif",
      "image/heic",
      "image/jpg",
      "",
    ]) {
      expect(isInertPreviewType(type)).toBe(false)
    }
  })
})

describe("filePreviewHeaders", () => {
  it("keeps receipts previewing inline without a sandbox", () => {
    const headers = filePreviewHeaders("image/webp", "a.1.webp")
    expect(headers["Content-Type"]).toBe("image/webp")
    expect(headers["Content-Disposition"]).toMatch(/^inline; filename="a\.1\.webp"/)
    expect(headers["X-Content-Type-Options"]).toBe("nosniff")
    expect(headers["Content-Security-Policy"]).toBeUndefined()
  })

  it("serves html, svg and the decoder-failure fallback under the report sandbox, never the app's origin", () => {
    for (const type of ["text/html", "image/svg+xml", "image/unknown"]) {
      const headers = filePreviewHeaders(type, "x")
      expect(headers["Content-Security-Policy"]).toBe(`sandbox ${REPORT_SANDBOX}`)
      expect(headers["Content-Security-Policy"]).not.toContain("allow-same-origin")
      expect(headers["X-Content-Type-Options"]).toBe("nosniff")
      expect(headers["Referrer-Policy"]).toBe("no-referrer")
    }
  })

  it("falls back to a generic type and filename", () => {
    const headers = filePreviewHeaders("", "")
    expect(headers["Content-Type"]).toBe("application/octet-stream")
    expect(headers["Content-Disposition"]).toBe(`inline; filename="file"; filename*=UTF-8''file`)
  })
})

describe("fileDownloadHeaders", () => {
  it("downloads as an attachment with a safe filename, sandboxed and unsniffed", () => {
    const headers = fileDownloadHeaders("text/html", 'Счёт "1".html')
    expect(headers["Content-Disposition"]).toBe(
      `attachment; filename="_ 1.html"; filename*=UTF-8''%D0%A1%D1%87%D1%91%D1%82%201.html`
    )
    expect(headers["Content-Type"]).toBe("text/html")
    expect(headers["X-Content-Type-Options"]).toBe("nosniff")
    expect(headers["Content-Security-Policy"]).toBe(`sandbox ${REPORT_SANDBOX}`)
  })
})
