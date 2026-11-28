export const PACK_UNITS = ["g", "ml", "each"] as const
export type PackUnit = (typeof PACK_UNITS)[number]
export type Pack = { packSize: number; packUnit: PackUnit }

export type BasePer = "kg" | "L" | "each"
export type PricePerBaseUnit = { cents: number; per: BasePer }

const SIZE_UNIT = "(KGS?|GMS?|GR|G|MLS?|LITRES?|LITERS?|LTRS?|LT|L)"
const BEFORE = "(?<![\\w.])"
const AFTER = "(?![A-Z0-9])"
const NUMBER = "(\\d+(?:\\.\\d+)?)"

// built with RegExp so the ES2017 tsconfig target does not reject lookbehind
const MULTIPACK = new RegExp(`${BEFORE}(\\d+)\\s*[X×*]\\s*${NUMBER}\\s*${SIZE_UNIT}${AFTER}`, "gi")
const SIZE = new RegExp(`${BEFORE}${NUMBER}\\s*${SIZE_UNIT}${AFTER}`, "gi")
// "12/12PK" is read as a pack of 12, the number right before PK
const COUNT = new RegExp(`${BEFORE}(?:\\d+\\s*\\/\\s*)?(\\d+)\\s*(?:PACK|PKT|PK)${AFTER}`, "gi")
const DOZEN = new RegExp(`${BEFORE}(HALF\\s+)?DOZEN${AFTER}`, "gi")
const MARKDOWN = /\(\s*MARKDOWN\s*\)/gi
const SPECIAL_OFFER = new RegExp(`\\/\\s*SO${AFTER}`, "gi")
// a bare % marks a promotion; 2% (milk fat) stays part of the name
const PROMO_PERCENT = new RegExp("(?<!\\d)%", "g")
const STORE_CODE = new RegExp(`${BEFORE}#?\\d{4,}(?![\\w.])`, "g")
const WORD_START = new RegExp("(^|[\\s\\-/(&])(\\p{L})", "gu")

// "12S" on egg cartons is a count of 12
const COUNT_S = new RegExp(`${BEFORE}(\\d+)S${AFTER}`, "gi")
// a bare number right before a size ("8 8ML") or at the end ("PACK 300") is an OCR misread, not a pack
const NOISY_SIZE = new RegExp(`${BEFORE}\\d+(?:\\.\\d+)?\\s+${NUMBER}\\s*${SIZE_UNIT}${AFTER}`, "i")
const TRAILING_NUMBER = /(?<![\w.])(?<!SIZE\s+)\d{1,3}(?:\.\d+)?\s*$/i
const UNIT_SIZE = new RegExp(`^${NUMBER}\\s*${SIZE_UNIT}$`, "i")
const UNIT_DOZEN = /^(?:DOZEN|DOZ)$/i
const PIECE_UNIT = /^(?:EA|EACH|PCS?|PIECES?)$/i
// "KOMBUCHA 8 mL" is a misread 800ml or 330ml bottle: a single-digit g/ml size needs a count or the unit column behind it
const SMALLEST_LONE_SIZE = 10

// a fractional quantity in one of these units is a weighed or measured amount: one sale unit is 1 kg, 1 g, 1 L or 1 ml
const PACK_BY_SALE_UNIT = new Map<string, Pack>([
  ["kg", { packSize: 1000, packUnit: "g" }],
  ["kgs", { packSize: 1000, packUnit: "g" }],
  ["g", { packSize: 1, packUnit: "g" }],
  ["l", { packSize: 1000, packUnit: "ml" }],
  ["ml", { packSize: 1, packUnit: "ml" }],
])

function sizeToBase(amount: number, unit: string): Pack {
  const upper = unit.toUpperCase()
  if (upper.startsWith("K")) return { packSize: amount * 1000, packUnit: "g" }
  if (upper.startsWith("G")) return { packSize: amount, packUnit: "g" }
  if (upper.startsWith("M")) return { packSize: amount, packUnit: "ml" }
  return { packSize: amount * 1000, packUnit: "ml" }
}

// 0.33 * 1000 is 330.00000000000006 in floating point
function tidy(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function firstMatch(pattern: RegExp, text: string): RegExpExecArray | null {
  pattern.lastIndex = 0
  const match = pattern.exec(text)
  pattern.lastIndex = 0
  return match
}

function valid(pack: Pack): Pack | null {
  return Number.isFinite(pack.packSize) && pack.packSize > 0 ? { ...pack, packSize: tidy(pack.packSize) } : null
}

// size is one unit of the pack (one can of a 6X330ML), count how many of them are in it
type PackEvidence = { size: Pack | null; count: number | null }

function nameEvidence(text: string): PackEvidence {
  const multipack = firstMatch(MULTIPACK, text)
  if (multipack) return { size: sizeToBase(Number(multipack[2]), multipack[3]), count: Number(multipack[1]) }

  const size = firstMatch(SIZE, text)
  const count = firstMatch(COUNT, text) ?? firstMatch(COUNT_S, text)
  const dozen = firstMatch(DOZEN, text)
  return {
    size: size ? sizeToBase(Number(size[1]), size[2]) : null,
    count: count ? Number(count[1]) : dozen ? (dozen[1] ? 6 : 12) : null,
  }
}

function unitEvidence(unit: string): PackEvidence {
  const size = UNIT_SIZE.exec(unit)
  if (size) return { size: sizeToBase(Number(size[1]), size[2]), count: null }
  return { size: null, count: UNIT_DOZEN.test(unit) ? 12 : null }
}

function sameSize(a: Pack, b: Pack): boolean {
  return a.packUnit === b.packUnit && tidy(a.packSize) === tidy(b.packSize)
}

function isFractional(quantity: number | null | undefined): quantity is number {
  return typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0 && !Number.isInteger(quantity)
}

// a weighed line above $1000 per kg or L had its quantity misread (raspberries at 0.125 g for $6.99)
const MAX_MEASURED_CENTS_PER_BASE = 100_000

// a fractional g/ml quantity is often a misread pack size, but grams are never reread as kilograms
function isPlausibleMeasure(saleUnit: Pack, text: string, quantity: number, total: number | null | undefined): boolean {
  if (saleUnit.packSize !== 1) return true
  const named = nameEvidence(text).size
  // a name that states the same amount ("SAFFRON 0.5G" at 0.5 g) vouches for it, however dear
  if (named) return sameSize(named, { packSize: quantity, packUnit: saleUnit.packUnit })
  if (typeof total === "number" && Number.isFinite(total) && total > 0) {
    return (total / quantity) * 1000 <= MAX_MEASURED_CENTS_PER_BASE
  }
  return true
}

// conflicting or noisy evidence returns null: an unknown price is better than a wrong price per kg
export function parsePack(
  name: string | null | undefined,
  unit?: string | null,
  quantity?: number | null,
  total?: number | null
): Pack | null {
  const text = name ?? ""
  const unitText = unit?.trim() ?? ""
  const saleUnit = PACK_BY_SALE_UNIT.get(unitText.toLowerCase())
  if (saleUnit && isFractional(quantity)) {
    return isPlausibleMeasure(saleUnit, text, quantity, total) ? { ...saleUnit } : null
  }

  const fromUnit = unitEvidence(unitText)

  if (firstMatch(NOISY_SIZE, text) || TRAILING_NUMBER.test(text)) {
    // a unit column of 200g still vouches for the 200G in a noisy "COFFEE BEANS 5 200G"
    const named = firstMatch(SIZE, text)
    if (named && fromUnit.size && sameSize(sizeToBase(Number(named[1]), named[2]), fromUnit.size)) {
      return valid(fromUnit.size)
    }
    return null
  }

  const fromName = nameEvidence(text)

  if (fromName.size && fromUnit.size) {
    // a unit column of 330ml or 1980ml beside a 6X330ML name agrees with it
    const whole = { ...fromName.size, packSize: (fromName.count ?? 1) * fromName.size.packSize }
    if (!sameSize(fromName.size, fromUnit.size) && !sameSize(whole, fromUnit.size)) return null
  }
  if (fromName.count !== null && fromUnit.count !== null && fromName.count !== fromUnit.count) return null
  const size = fromName.size ?? fromUnit.size
  const count = fromName.count ?? fromUnit.count

  if (size) {
    if (saleUnit && saleUnit.packUnit !== size.packUnit) return null
    if (size.packSize < SMALLEST_LONE_SIZE && count === null && !fromUnit.size) return null
    return valid({ ...size, packSize: (count ?? 1) * size.packSize })
  }
  // a whole number of kg or ml with no size in the name could be a weight or a count of packs
  if (saleUnit) return null
  if (count !== null) return valid({ packSize: count, packUnit: "each" })
  // a whole number of pieces with no size or count in the name is priced per piece
  if (PIECE_UNIT.test(unitText) && typeof quantity === "number" && Number.isInteger(quantity) && quantity > 0) {
    return { packSize: 1, packUnit: "each" }
  }
  return null
}

function titleCase(text: string): string {
  return text.toLowerCase().replace(WORD_START, (_, before: string, letter: string) => before + letter.toUpperCase())
}

function stripPackAndMarkers(name: string): string {
  return name
    .replace(MULTIPACK, " ")
    .replace(COUNT, " ")
    .replace(COUNT_S, " ")
    .replace(SIZE, " ")
    .replace(DOZEN, " ")
    .replace(MARKDOWN, " ")
    .replace(SPECIAL_OFFER, " ")
    .replace(PROMO_PERCENT, " ")
    .replace(STORE_CODE, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-,.:;/]+|[\s\-,.:;/]+$/g, "")
}

export function normalizeProductName(name: string | null | undefined): string {
  const original = (name ?? "").replace(/\s+/g, " ").trim()
  const cleaned = stripPackAndMarkers(original)
  return titleCase(cleaned || original)
}

export function productKey(name: string | null | undefined): string {
  return (name ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase()
}

const PER_BASE: Record<PackUnit, { per: BasePer; scale: number }> = {
  g: { per: "kg", scale: 1000 },
  ml: { per: "L", scale: 1000 },
  each: { per: "each", scale: 1 },
}

export function isPackUnit(value: unknown): value is PackUnit {
  return PACK_UNITS.some((unit) => unit === value)
}

export function pricePerBaseUnit({
  total,
  quantity,
  packSize,
  packUnit,
}: {
  total: number | null | undefined
  quantity: number | null | undefined
  packSize: number | null | undefined
  packUnit: string | null | undefined
}): PricePerBaseUnit | null {
  if (!isPackUnit(packUnit)) return null
  if (typeof total !== "number" || typeof quantity !== "number" || typeof packSize !== "number") return null
  if (!(total > 0) || !(quantity > 0) || !(packSize > 0)) return null

  const { per, scale } = PER_BASE[packUnit]
  const cents = Math.round((total / (quantity * packSize)) * scale)
  return Number.isFinite(cents) ? { cents, per } : null
}

export function formatPack(packSize: number | null | undefined, packUnit: string | null | undefined): string | null {
  if (!isPackUnit(packUnit) || typeof packSize !== "number" || !(packSize > 0)) return null
  if (packUnit === "g" && packSize >= 1000) return `${tidy(packSize / 1000)} kg`
  if (packUnit === "ml" && packSize >= 1000) return `${tidy(packSize / 1000)} L`
  return `${tidy(packSize)} ${packUnit}`
}
