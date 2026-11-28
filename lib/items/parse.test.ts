import { describe, expect, it } from "vitest"
import { formatPack, normalizeProductName, parsePack, pricePerBaseUnit, productKey } from "@/lib/items/parse"

describe("parsePack", () => {
  it("reads packs from real receipt names", () => {
    expect(parsePack("RASPBERRIES 125G")).toEqual({ packSize: 125, packUnit: "g" })
    expect(parsePack("FORTUNE FAVOURS MYSTIC HAZY 6X330ML")).toEqual({ packSize: 1980, packUnit: "ml" })
    expect(parsePack("OTAKI VALLEY FREE RANGE EGGS 12/12PK")).toEqual({ packSize: 12, packUnit: "each" })
    expect(parsePack("TONGARIRO NATURAL SPRING WATER BOX 10L")).toEqual({ packSize: 10000, packUnit: "ml" })
    expect(parsePack("ONGARIO NATURAL SPRING WATER 2L 8 PACK")).toEqual({ packSize: 16000, packUnit: "ml" })
    expect(parsePack("GURNARD FILLETS (MARKDOWN)")).toBeNull()
    expect(parsePack("MEYER CHEESE CUMIN 800G 13G")).toEqual({ packSize: 800, packUnit: "g" })
  })

  it("converts kg, litres and decimals to the base unit", () => {
    expect(parsePack("FLOUR 1KG")).toEqual({ packSize: 1000, packUnit: "g" })
    expect(parsePack("MILK 1.5L")).toEqual({ packSize: 1500, packUnit: "ml" })
    expect(parsePack("COLA 0.33L")).toEqual({ packSize: 330, packUnit: "ml" })
    expect(parsePack("yoghurt 4 x 125 g")).toEqual({ packSize: 500, packUnit: "g" })
  })

  it("reads count packs and dozens as each", () => {
    expect(parsePack("SPARKLING WATER 12PK")).toEqual({ packSize: 12, packUnit: "each" })
    expect(parsePack("FREE RANGE EGGS DOZEN")).toEqual({ packSize: 12, packUnit: "each" })
    expect(parsePack("FREE RANGE EGGS HALF DOZEN")).toEqual({ packSize: 6, packUnit: "each" })
  })

  it("uses the sale unit only for a fractional, weighed quantity", () => {
    expect(parsePack("GARLIC", "kg", 0.095)).toEqual({ packSize: 1000, packUnit: "g" })
    expect(parsePack("APPLES GRANNY SMITH", "kg", 0.695)).toEqual({ packSize: 1000, packUnit: "g" })
    expect(parsePack("RASPBERRIES 125G", " KG ", 0.5)).toEqual({ packSize: 1000, packUnit: "g" })
    expect(parsePack("OLIVES", "g", 12.5)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("RASPBERRIES 125G", "each")).toEqual({ packSize: 125, packUnit: "g" })
    expect(parsePack("BANANAS", "constructor")).toBeNull()
  })

  it("returns no pack for an implausible fractional g or ml quantity", () => {
    expect(parsePack("Raspberries", "g", 0.125, 699)).toBeNull()
    expect(parsePack("RASPBERRIES 125G", "g", 0.125)).toBeNull()
    expect(parsePack("RASPBERRIES 125G", "g", 0.125, 699)).toBeNull()
    expect(parsePack("SOY SAUCE 500ML", "ml", 0.5, 450)).toBeNull()
    expect(parsePack("JUICE", "ml", 0.25, 300)).toBeNull()
  })

  it("keeps a plausible fractional g or ml quantity and never rereads grams as kilograms", () => {
    expect(parsePack("OLIVES", "g", 250.5, 1250)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("MINCE 250.5G", "g", 250.5, 1250)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("Raspberries", "g", 0.125)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("Raspberries", "g", 0.125, 0)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("RASPBERRIES 125G", "kg", 0.125, 699)).toEqual({ packSize: 1000, packUnit: "g" })
  })

  it("skips the price ceiling when the name states the same fractional amount", () => {
    expect(parsePack("Saffron 0.5g", "g", 0.5, 999)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("VANILLA EXTRACT 0.5ML", "ml", 0.5, 2500)).toEqual({ packSize: 1, packUnit: "ml" })
    expect(parsePack("Saffron", "g", 0.5, 999)).toBeNull()
  })

  it("reads a whole quantity with a size in the name as a count of packs", () => {
    expect(parsePack("STONELEIGH PINOT GRIS 750ML", "ml", 1)).toEqual({ packSize: 750, packUnit: "ml" })
    expect(parsePack("CHEF SENG SESAME OIL 375ML", "ml", 1)).toEqual({ packSize: 375, packUnit: "ml" })
    expect(parsePack("LH WHITE SESAME SEED 500g", "g", 1)).toEqual({ packSize: 500, packUnit: "g" })
    expect(parsePack("EVEREST BLISS COFFEE BEANS 200G", "kg", 2)).toEqual({ packSize: 200, packUnit: "g" })
    expect(parsePack("RASPBERRIES 125G", " KG ")).toEqual({ packSize: 125, packUnit: "g" })
  })

  it("returns no pack for a whole quantity of a sale unit without a size", () => {
    expect(parsePack("EVEREST BLISS COFFEE BEANS", "kg", 2)).toBeNull()
    expect(parsePack("GARLIC", "kg")).toBeNull()
    expect(parsePack("OLIVES", "g", 250)).toBeNull()
  })

  it("returns no pack when the name and the unit disagree", () => {
    expect(parsePack("RASPBERRIES 125G", "ml", 1)).toBeNull()
    expect(parsePack("RASPBERRIES 125G", "250g", 1)).toBeNull()
    expect(parsePack("EGGS 6PK", "dozen", 1)).toBeNull()
    expect(parsePack("EGGS 12PK", "kg", 1)).toBeNull()
  })

  it("reads a size or count from the unit column", () => {
    expect(parsePack("ANCHOR SOUR CREAM ORIGINAL 2PK", "250g", 1)).toEqual({ packSize: 500, packUnit: "g" })
    expect(parsePack("MOMOJO KEFIR", "900ml", 1)).toEqual({ packSize: 900, packUnit: "ml" })
    expect(parsePack("MOMOJO KEFIR 900ML", "900 ml", 1)).toEqual({ packSize: 900, packUnit: "ml" })
    expect(parsePack("FREE RANGE EGGS", "dozen", 1)).toEqual({ packSize: 12, packUnit: "each" })
    expect(parsePack("FORTUNE FAVOURS MYSTIC HAZY 6X330ML", "330ml", 1)).toEqual({ packSize: 1980, packUnit: "ml" })
    expect(parsePack("FORTUNE FAVOURS MYSTIC HAZY 6X330ML", "1980ml", 1)).toEqual({
      packSize: 1980,
      packUnit: "ml",
    })
  })

  it("reads 12S as a count", () => {
    expect(parsePack("HENERGY CAGE FREE EGGS SIZE 7 12S", "each", 1)).toEqual({ packSize: 12, packUnit: "each" })
    expect(parsePack("EGGS SIZE 7")).toBeNull()
  })

  it("returns no pack for OCR noise around the size", () => {
    expect(parsePack("GOOD BUZZ KOMBUCHA FEIJOA 8 8ML", "each", 1)).toBeNull()
    expect(parsePack("TOMATOES PREMIO ON VINE PACK 300", "each", 1)).toBeNull()
    expect(parsePack("SOURDOUGH 123456")).toBeNull()
    expect(parsePack("RASPBERRIES 125G 123456")).toEqual({ packSize: 125, packUnit: "g" })
  })

  it("keeps a noisy name's size when the unit column vouches for it", () => {
    expect(parsePack("JEDS COFFEE CO BEANS 5 200g", "200g", 1)).toEqual({ packSize: 200, packUnit: "g" })
    expect(parsePack("JEDS COFFEE CO BEANS 5 200g", "0.2kg", 1)).toEqual({ packSize: 200, packUnit: "g" })
    expect(parsePack("JEDS COFFEE CO BEANS 5 200g", "250g", 1)).toBeNull()
    expect(parsePack("JEDS COFFEE CO BEANS 5 200g", "each", 1)).toBeNull()
    expect(parsePack("TOMATOES PREMIO ON VINE PACK 300", "300g", 1)).toBeNull()
  })

  it("returns no pack for a single-digit g or ml size nothing else supports", () => {
    expect(parsePack("GOOD BUZZ KOMBUCHA FEIJOA 8 mL", "each", 1)).toBeNull()
    expect(parsePack("GOOD BUZZ KOMBUCHA FEIJOA 8 mL", "ml", 1)).toBeNull()
    expect(parsePack("GOOD BUZZ KOMBUCHA FEIJOA 8 mL")).toBeNull()
    expect(parsePack("INSTANT YEAST 9.5G")).toBeNull()
    expect(parsePack("STOCK SACHETS 10X5G")).toEqual({ packSize: 50, packUnit: "g" })
    expect(parsePack("SAFFRON 1G", "1g", 1)).toEqual({ packSize: 1, packUnit: "g" })
    expect(parsePack("CHILLI FLAKES 10G")).toEqual({ packSize: 10, packUnit: "g" })
    expect(parsePack("MILK 1L")).toEqual({ packSize: 1000, packUnit: "ml" })
  })

  it("returns null for names without a pack", () => {
    expect(parsePack("BANANAS")).toBeNull()
    expect(parsePack("")).toBeNull()
    expect(parsePack(null)).toBeNull()
    expect(parsePack("VITAMIN B12")).toBeNull()
    expect(parsePack("SOUP 0G")).toBeNull()
  })

  it("prices a whole number of pieces per piece", () => {
    expect(parsePack("AVOCADO HASS", "ea", 3)).toEqual({ packSize: 1, packUnit: "each" })
    expect(parsePack("LEMONS", "EACH", 1)).toEqual({ packSize: 1, packUnit: "each" })
    expect(parsePack("CROISSANT", "pcs", 4)).toEqual({ packSize: 1, packUnit: "each" })
    expect(parsePack("CROISSANT", "piece", 2)).toEqual({ packSize: 1, packUnit: "each" })
  })

  it("lets a size or count in the name win over a piece unit", () => {
    expect(parsePack("MILK 2L", "ea", 2)).toEqual({ packSize: 2000, packUnit: "ml" })
    expect(parsePack("FREE RANGE EGGS 12PK", "each", 1)).toEqual({ packSize: 12, packUnit: "each" })
  })

  it("gives no piece pack for a fractional or missing quantity or a noisy name", () => {
    expect(parsePack("AVOCADO HASS", "ea", 1.5)).toBeNull()
    expect(parsePack("AVOCADO HASS", "ea", 0)).toBeNull()
    expect(parsePack("AVOCADO HASS", "ea")).toBeNull()
    expect(parsePack("TOMATOES PREMIO ON VINE PACK 300", "ea", 1)).toBeNull()
    expect(parsePack("AVOCADO HASS", "box", 2)).toBeNull()
  })
})

describe("normalizeProductName", () => {
  it("cleans real receipt names", () => {
    expect(normalizeProductName("RASPBERRIES 125G")).toBe("Raspberries")
    expect(normalizeProductName("FORTUNE FAVOURS MYSTIC HAZY 6X330ML")).toBe("Fortune Favours Mystic Hazy")
    expect(normalizeProductName("OTAKI VALLEY FREE RANGE EGGS 12/12PK")).toBe("Otaki Valley Free Range Eggs")
    expect(normalizeProductName("TONGARIRO NATURAL SPRING WATER BOX 10L")).toBe("Tongariro Natural Spring Water Box")
    expect(normalizeProductName("ONGARIO NATURAL SPRING WATER 2L 8 PACK")).toBe("Ongario Natural Spring Water")
    expect(normalizeProductName("GURNARD FILLETS (MARKDOWN)")).toBe("Gurnard Fillets")
    expect(normalizeProductName("MEYER CHEESE CUMIN 800G 13G")).toBe("Meyer Cheese Cumin")
  })

  it("drops promo markers, store codes and doubled spaces", () => {
    expect(normalizeProductName("% BEEF  MINCE /SO")).toBe("Beef Mince")
    expect(normalizeProductName("123456 SOURDOUGH BREAD")).toBe("Sourdough Bread")
    expect(normalizeProductName("MILK LITE 2% 2L")).toBe("Milk Lite 2%")
    expect(normalizeProductName("SOUP /SOUTH")).toBe("Soup /South")
    expect(normalizeProductName("HENERGY CAGE FREE EGGS SIZE 7 12S")).toBe("Henergy Cage Free Eggs Size 7")
  })

  it("keeps the original text when nothing is left after cleaning", () => {
    expect(normalizeProductName("125G")).toBe("125g")
    expect(normalizeProductName("  ")).toBe("")
    expect(normalizeProductName(null)).toBe("")
  })

  it("title-cases words after hyphens and brackets", () => {
    expect(normalizeProductName("SALT-REDUCED (ORGANIC) BUTTER")).toBe("Salt-Reduced (Organic) Butter")
  })
})

describe("productKey", () => {
  it("groups names regardless of case and spacing", () => {
    expect(productKey("  Free Range   Eggs ")).toBe("free range eggs")
    expect(productKey("FREE RANGE EGGS")).toBe(productKey("free range eggs"))
    expect(productKey(null)).toBe("")
  })

  it("normalises to NFC, so composed and decomposed accents group together", () => {
    expect(productKey("Cre\u0300me Frai\u0302che")).toBe("crème fraîche")
    expect(productKey("Cre\u0300me Frai\u0302che")).toBe(productKey("CRÈME FRAÎCHE"))
  })
})

describe("pricePerBaseUnit", () => {
  it("prices loose garlic per kg", () => {
    expect(pricePerBaseUnit({ total: 475, quantity: 0.095, packSize: 1000, packUnit: "g" })).toEqual({
      cents: 5000,
      per: "kg",
    })
  })

  it("prices packs per litre and per each", () => {
    expect(pricePerBaseUnit({ total: 999, quantity: 2, packSize: 1980, packUnit: "ml" })).toEqual({
      cents: 252,
      per: "L",
    })
    expect(pricePerBaseUnit({ total: 1299, quantity: 1, packSize: 12, packUnit: "each" })).toEqual({
      cents: 108,
      per: "each",
    })
  })

  it("returns null when the pack is unknown", () => {
    expect(pricePerBaseUnit({ total: 450, quantity: 1, packSize: null, packUnit: null })).toBeNull()
    expect(pricePerBaseUnit({ total: 450, quantity: 1, packSize: 100, packUnit: "oz" })).toBeNull()
    expect(pricePerBaseUnit({ total: 450, quantity: 1, packSize: 0, packUnit: "g" })).toBeNull()
  })

  it("returns null for zero or negative totals and quantity 0", () => {
    expect(pricePerBaseUnit({ total: 0, quantity: 1, packSize: 125, packUnit: "g" })).toBeNull()
    expect(pricePerBaseUnit({ total: -200, quantity: 1, packSize: 125, packUnit: "g" })).toBeNull()
    expect(pricePerBaseUnit({ total: 450, quantity: 0, packSize: 125, packUnit: "g" })).toBeNull()
    expect(pricePerBaseUnit({ total: 450, quantity: -1, packSize: 125, packUnit: "g" })).toBeNull()
    expect(pricePerBaseUnit({ total: 450, quantity: null, packSize: 125, packUnit: "g" })).toBeNull()
    expect(pricePerBaseUnit({ total: NaN, quantity: 1, packSize: 125, packUnit: "g" })).toBeNull()
  })
})

describe("formatPack", () => {
  it("shows grams and millilitres, switching to kg and L from 1000", () => {
    expect(formatPack(125, "g")).toBe("125 g")
    expect(formatPack(1000, "g")).toBe("1 kg")
    expect(formatPack(1980, "ml")).toBe("1.98 L")
    expect(formatPack(330, "ml")).toBe("330 ml")
    expect(formatPack(12, "each")).toBe("12 each")
  })

  it("returns null when the pack is unknown or invalid", () => {
    expect(formatPack(null, "g")).toBeNull()
    expect(formatPack(125, null)).toBeNull()
    expect(formatPack(125, "oz")).toBeNull()
    expect(formatPack(0, "g")).toBeNull()
  })
})
