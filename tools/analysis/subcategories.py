import re

SUB_CATEGORIES = (
    "fresh produce",
    "meat & seafood",
    "dairy & eggs",
    "bakery",
    "deli",
    "pantry",
    "frozen",
    "snacks & sweets",
    "drinks",
    "alcohol",
    "household",
    "personal care",
    "baby",
    "health",
    "discount",
    "fees",
    "other",
)

SYNONYMS = {
    "vegetables": "fresh produce",
    "dairy": "dairy & eggs",
    "meat": "meat & seafood",
    "seafood": "meat & seafood",
    "fish": "meat & seafood",
    "protein": "meat & seafood",
    "proteins": "meat & seafood",
    "grocery": "pantry",
    "baking": "pantry",
    "nuts": "pantry",
    "canned goods": "pantry",
    "canned fish": "pantry",
    "breakfast": "pantry",
    "oils": "pantry",
    "cooking oil": "pantry",
    "broth": "pantry",
    "grains": "pantry",
    "condiments": "pantry",
    "dry goods": "pantry",
    "snacks": "snacks & sweets",
    "confectionery": "snacks & sweets",
    "desserts": "snacks & sweets",
    "beverage": "drinks",
    "beverages": "drinks",
    "frozen fruit": "frozen",
    "cleaning supplies": "household",
    "baby care": "baby",
    "others": "other",
}

# the JS \s set: Python's \s differs (it adds U+001C..U+001F and drops U+FEFF)
JS_WHITESPACE = re.compile("[\t\n\v\f\r    -     　﻿]+")


# JS `.replace(/\s+/g, " ").trim()`: once every run is one space, trim only has spaces left to strip
def collapse_whitespace(text: str) -> str:
    return JS_WHITESPACE.sub(" ", text).strip(" ")


def normalize_sub_category(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    key = collapse_whitespace(value).lower()
    if not key:
        return None
    if key in SUB_CATEGORIES:
        return key
    return SYNONYMS.get(key, "other")
