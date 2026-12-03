import JSZip from "jszip"
import { Readable } from "stream"

// the size an archive declares can lie, so the bytes are counted as they inflate and reading stops past the limit;
// null means the entry is larger than maxBytes; onBytes sees every inflated chunk, also those then thrown away
export function readZipEntryBounded(
  entry: JSZip.JSZipObject,
  maxBytes: number,
  onBytes?: (bytes: number) => void
): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const stream = entry.nodeStream("nodebuffer") as Readable
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const settle = (finish: () => void) => {
      if (settled) return
      settled = true
      finish()
    }

    stream.on("data", (chunk: Buffer) => {
      if (settled) return
      total += chunk.length
      onBytes?.(chunk.length)
      if (total > maxBytes) {
        stream.pause()
        stream.removeAllListeners("data")
        settle(() => resolve(null))
        return
      }
      chunks.push(chunk)
    })
    stream.on("error", (error) => settle(() => reject(error)))
    stream.on("end", () => settle(() => resolve(Buffer.concat(chunks, total))))
  })
}
