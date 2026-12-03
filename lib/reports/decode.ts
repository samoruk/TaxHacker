const BOM_ENCODINGS: { bom: number[]; encoding: string }[] = [
  { bom: [0xef, 0xbb, 0xbf], encoding: "utf-8" },
  { bom: [0xff, 0xfe], encoding: "utf-16le" },
  { bom: [0xfe, 0xff], encoding: "utf-16be" },
]

// postgres rejects U+0000 in text columns, so every report string bound for the database drops it
export function stripNul(text: string): string {
  return text.includes("\u0000") ? text.replace(/\u0000/g, "") : text
}

// a BOM picks the encoding, as the browser does when it renders the stored bytes; anything else is read as UTF-8
export function reportEncoding(bytes: Uint8Array): string {
  const match = BOM_ENCODINGS.find(({ bom }) => bom.every((byte, index) => bytes[index] === byte))
  return match?.encoding ?? "utf-8"
}

export function decodeReportBytes(bytes: Uint8Array): string {
  return new TextDecoder(reportEncoding(bytes)).decode(bytes)
}
