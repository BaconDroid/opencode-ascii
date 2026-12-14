#!/usr/bin/env python3
"""Validate src/substitutions.ts against the vendored AnyAscii subset.

WHOLESALE vendoring of AnyAscii (ISC, Hunter WB <hunterwb.com>): every
substitution value is the AnyAscii 0.3.3 replacement verbatim. The plugin
itself stays MIT (see LICENSE); the upstream attribution lives in
LICENSE.anyascii and in the README section "Table sourcing (AnyAscii)".

Pinned input:
  vendor/anyascii/table-0.3.3-subset.tsv   the 6596 mapped rows of AnyAscii
      tag 0.3.3 that survive the rules below, verified by SHA-256 below. This file is the
      vendored reference: --check recoups every table value against it.

Provenance, recorded (not verified — the file is not checked in):
  AnyAscii tag 0.3.3, full table 123799 rows, SHA-256 pinned in
  FULL_TABLE_SHA256 below. The subset holds the mapped rows minus the
  :shortcode: targets (rule 4).

RE-VENDORING NOTE — read before bumping the AnyAscii tag or re-syncing the
subset. The upstream AnyAscii table maps many symbols and emoji to Discord-style
:shortcode: labels (:rocket:, :thumbsup:, :black_large_square:). Those mappings
were dropped by decision: a label reads as injected prose and the plugin's job
is transliteration, not emoji naming. The subset is therefore NOT a straight
slice of upstream — it is upstream filtered through the exclusion rules below.
If you pull a newer AnyAscii release, regenerate the full table, re-filter it
with the same rules and re-pin PINNED_SHA256, PINNED_COUNTS and
FULL_TABLE_SHA256/ROWS in this file; do not copy the raw mapped rows. The
shortcode filter is `^:[a-z0-9_]+:$` against the replacement value.

Exclusion rules — a table entry is NEVER accepted when:
  1. it transliterates a Latin letter: U+00A0-U+036F is inside the keep-set
     and passes through raw, so a mapping like `é` -> `e` would corrupt the
     very text the keep-set preserves. The only rows from that run are the ten
     curated Latin-1 symbol rows (U+00A0, U+00A1, U+00AB, U+00AC, U+00B1,
     U+00B7, U+00BB, U+00BF, U+00D7, U+00F7);
  2. its codepoint is in none of the blocks declared in CATEGORY_BLOCKS - and
     no block is ever opened beyond those lists. Each block belongs to exactly
     one category, assigned by the row majority, so the keep-set is
     unambiguous;
  3. its AnyAscii replacement is the empty string (there is nothing to map),
  4. its AnyAscii replacement is a Discord-style :shortcode: label
     (`^:[a-z0-9_]+:$`) — dropped wholesale, not transliterated,
  5. its AnyAscii replacement is longer than MAX_TARGET_CHARS (4) — dropped
     from the tables and from the subset. The character then falls back to
     raw pass-through inside the keep-set (rule R1 of the strip) or to
     deletion outside it. `Mercury`, `Neptune` and the other planet and
     hexagram labels are dropped this way.

  Rule 2 subsumes scripts: no declared block covers a script block (Greek,
  Cyrillic, Arabic, Hebrew, CJK, kana, Hangul, Thai, Devanagari, ...), so a
  script entry is refused as outside every declared block. The currency sign,
  the emoji-only blocks and every other undeclared block are refused the same
  way. This script asserts every rule on every run, including that no block is
  claimed by two categories.

  Category placement is pinned by count only (see PINNED_COUNTS) and declared by
  CATEGORY_BLOCKS: whole blocks, one category each, assigned by the category
  holding most of a block's rows. A block's rows live in that category's table,
  so the pinned counts also pin ownership, and the validator rejects a row that
  sits outside its block's category. `symbols` was carved out of `punctuation`
  (Currency, Letterlike, Control Pictures, OCR, Enclosed Alphanumerics) and
  `technical` out of `emojis` (Miscellaneous Technical); both are
  translate-or-delete in the strip, unlike their former parents.

  The strip's keep-set (R1 in src/substitutions.ts) is the blocks of
  `punctuation` and `latinExtensions`, plus U+0000-U+036F. Latin-1 Supplement
  belongs to `latinExtensions`, but it sits inside that base range either way,
  so the keep-set is unchanged. A codepoint in the keep-set without a row passes
  through raw; a codepoint in the blocks of `symbols`, `frames`, `shapes`,
  `arrows`, `math`, `emojis` and `technical` without a row is deleted; anything
  outside every declared block is deleted. Emoticons and
  Symbols and Pictographs Extended-A hold no usable row - every upstream target
  there is a :shortcode: label - so they are listed in EMPTY_BLOCKS and their
  codepoints are deleted.

  Halfwidth and Fullwidth Forms U+FF00-U+FFEF belongs wholly to latinExtensions,
  kana U+FF61-U+FF9F included (U+FF61 maps to `.`). There is no sub-block split:
  a category takes a block or it does not.

Assumed (documented, not upstream): dropping every :shortcode: label, the
category placement above, and the frames/shapes split itself.

Usage:
  python3 scripts/vendor-anyascii.py [--check]

  --check  verify only (no write); exits non-zero on any drift.
  Without --check, drifted values are re-synced from the subset in place:
  entry order, spellings of keys, comments and quoting style are preserved
  and only the replacement strings change. A sync still exits non-zero if
  structural errors (duplicates, scope violations, undecodable spellings)
  are found.

Exit status is non-zero on any verification failure: subset hash drift, a
per-category count drift, a spelling that decodes elsewhere, a non-ASCII
target, a duplicate key, a scope violation (<2 entries per block, a declared
block with no rows, a row outside every declared block, a block claimed twice),
a Latin letter, a
:shortcode: label (rule 4), a
target longer than MAX_TARGET_CHARS (rule 5), a
table value that differs from the subset row,
or a subset row missing from the tables (completeness: every subset row must
be curated).
"""

from __future__ import annotations

import hashlib
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLE = ROOT / "vendor" / "anyascii" / "table-0.3.3-subset.tsv"
OUTPUT = ROOT / "src" / "substitutions.ts"

PINNED_TAG = "0.3.3"
PINNED_SHA256 = "aedf38c852e188dc17ee59d1b45126698b43459f6fda72f8285729f027a5ac6e"
FULL_TABLE_SHA256 = "63d405125a149ed646b6f932be96414e2db4b9ff5c3cb1fac49f6386a6fb1fa9"
FULL_TABLE_ROWS = 123799

ORDER = [
    "punctuation",
    "symbols",
    "frames",
    "shapes",
    "arrows",
    "math",
    "emojis",
    "technical",
    "latinExtensions",
]
EXPORT_OF = {
    "punctuation": "PUNCTUATION",
    "symbols": "SYMBOLS",
    "frames": "FRAMES",
    "shapes": "SHAPES",
    "arrows": "ARROWS",
    "math": "MATH",
    "emojis": "EMOJIS",
    "technical": "TECHNICAL",
    "latinExtensions": "LATIN_EXTENSIONS",
}
PINNED_COUNTS = {
    "punctuation": 258,
    "symbols": 325,
    "frames": 128,
    "shapes": 459,
    "arrows": 642,
    "math": 2176,
    "emojis": 1213,
    "technical": 238,
    "latinExtensions": 1157,
}

# Rule 4: Discord-style label targets are dropped wholesale, never curated.
# Rule 5: a target longer than MAX_TARGET_CHARS is dropped the same way.
MAX_TARGET_CHARS = 4
SHORTCODE = re.compile(r":[a-z0-9_]+:")

# Every category is a set of WHOLE Unicode blocks, and each block belongs to
# exactly one category. Ownership follows the row majority, and a block's rows
# live in that category's table - so `pinned counts` also pin the owner.
#
# `symbols` (Letterlike, Enclosed Alphanumerics, Currency, Control Pictures,
# OCR) and `technical` (Miscellaneous Technical) are translate-or-delete: an
# unmapped codepoint there is deleted by the strip, not passed through raw.
#
# Block names and bounds are checked against Blocks-18.0.0.txt.
CATEGORY_BLOCKS: dict[str, list[tuple[str, int, int]]] = {
    "punctuation": [
        ("General Punctuation", 0x2000, 0x206F),
        ("Superscripts and Subscripts", 0x2070, 0x209F),
        ("Supplemental Punctuation", 0x2E00, 0x2E7F),
        ("Vertical Forms", 0xFE10, 0xFE1F),
        ("Small Form Variants", 0xFE50, 0xFE6F),
    ],
    "symbols": [
        ("Currency Symbols", 0x20A0, 0x20CF),
        ("Letterlike Symbols", 0x2100, 0x214F),
        ("Control Pictures", 0x2400, 0x243F),
        ("Optical Character Recognition", 0x2440, 0x245F),
        ("Enclosed Alphanumerics", 0x2460, 0x24FF),
    ],
    "frames": [
        ("Box Drawing", 0x2500, 0x257F),
    ],
    "shapes": [
        ("Block Elements", 0x2580, 0x259F),
        ("Geometric Shapes", 0x25A0, 0x25FF),
        ("Geometric Shapes Extended", 0x1F780, 0x1F7FF),
        ("Symbols for Legacy Computing", 0x1FB00, 0x1FBFF),
    ],
    "arrows": [
        ("Arrows", 0x2190, 0x21FF),
        ("Supplemental Arrows-A", 0x27F0, 0x27FF),
        ("Supplemental Arrows-B", 0x2900, 0x297F),
        ("Supplemental Arrows-C", 0x1F800, 0x1F8FF),
        ("Miscellaneous Symbols and Arrows", 0x2B00, 0x2BFF),
    ],
    "math": [
        ("Mathematical Operators", 0x2200, 0x22FF),
        ("Number Forms", 0x2150, 0x218F),
        ("Mathematical Alphanumeric Symbols", 0x1D400, 0x1D7FF),
        ("Supplemental Mathematical Operators", 0x2A00, 0x2AFF),
        ("Miscellaneous Mathematical Symbols-A", 0x27C0, 0x27EF),
        ("Miscellaneous Mathematical Symbols-B", 0x2980, 0x29FF),
        ("Counting Rod Numerals", 0x1D360, 0x1D37F),
        ("Rumi Numeral Symbols", 0x10E60, 0x10E7F),
        ("Aegean Numbers", 0x10100, 0x1013F),
        ("Mayan Numerals", 0x1D2E0, 0x1D2FF),
        ("Kaktovik Numerals", 0x1D2C0, 0x1D2DF),
        ("Coptic Epact Numbers", 0x102E0, 0x102FF),
        ("Common Indic Number Forms", 0xA830, 0xA83F),
        ("Arabic Mathematical Alphabetic Symbols", 0x1EE00, 0x1EEFF),
        ("Indic Siyaq Numbers", 0x1EC70, 0x1ECBF),
        ("Ottoman Siyaq Numbers", 0x1ED00, 0x1ED4F),
    ],
    "emojis": [
        ("Miscellaneous Symbols", 0x2600, 0x26FF),
        ("Miscellaneous Symbols and Pictographs", 0x1F300, 0x1F5FF),
        ("Transport and Map Symbols", 0x1F680, 0x1F6FF),
        ("Dingbats", 0x2700, 0x27BF),
        ("Emoticons", 0x1F600, 0x1F64F),
        ("Mahjong Tiles", 0x1F000, 0x1F02F),
        ("Domino Tiles", 0x1F030, 0x1F09F),
        ("Playing Cards", 0x1F0A0, 0x1F0FF),
        ("Enclosed Alphanumeric Supplement", 0x1F100, 0x1F1FF),
        ("Enclosed Ideographic Supplement", 0x1F200, 0x1F2FF),
        ("Ornamental Dingbats", 0x1F650, 0x1F67F),
        ("Alchemical Symbols", 0x1F700, 0x1F77F),
        ("Supplemental Symbols and Pictographs", 0x1F900, 0x1F9FF),
        ("Chess Symbols", 0x1FA00, 0x1FA6F),
        ("Symbols and Pictographs Extended-A", 0x1FA70, 0x1FAFF),
    ],
    "technical": [
        ("Miscellaneous Technical", 0x2300, 0x23FF),
    ],
    "latinExtensions": [
        ("Latin-1 Supplement", 0x0080, 0x00FF),
        ("Phonetic Extensions", 0x1D00, 0x1D7F),
        ("Phonetic Extensions Supplement", 0x1D80, 0x1DBF),
        ("Combining Diacritical Marks Supplement", 0x1DC0, 0x1DFF),
        ("Latin Extended Additional", 0x1E00, 0x1EFF),
        ("Latin Extended-C", 0x2C60, 0x2C7F),
        ("Latin Extended-D", 0xA720, 0xA7FF),
        ("Latin Extended-E", 0xAB30, 0xAB6F),
        ("Latin Extended-F", 0x10780, 0x107BF),
        ("Latin Extended-G", 0x1DF00, 0x1DFFF),
        ("Alphabetic Presentation Forms", 0xFB00, 0xFB4F),
        ("Halfwidth and Fullwidth Forms", 0xFF00, 0xFFEF),
    ],
}

# Declared blocks that hold no row upstream: every target there is a
# :shortcode: label. Listed so the >=2-rows-per-block guard can exempt them.
EMPTY_BLOCKS = {"Emoticons", "Symbols and Pictographs Extended-A"}


def blocks_of(cp: int) -> list[tuple[str, str]]:
    return [
        (cat, name)
        for cat in ORDER
        for name, lo, hi in CATEGORY_BLOCKS[cat]
        if lo <= cp <= hi
    ]


def block_name(cp: int) -> str:
    found = blocks_of(cp)
    return found[0][1] if found else f"unlisted (U+{cp:04X})"

def ts_decode(body: str) -> str:
    """Decode a TS string-literal body (no surrounding quotes)."""
    out: list[str] = []
    i = 0
    while i < len(body):
        c = body[i]
        if c != "\\":
            out.append(c)
            i += 1
            continue
        n = body[i + 1]
        if n == "u":
            if body[i + 2] == "{":
                j = body.index("}", i + 3)
                out.append(chr(int(body[i + 3 : j], 16)))
                i = j + 1
            else:
                out.append(chr(int(body[i + 2 : i + 6], 16)))
                i += 6
        elif n == "n":
            out.append("\n")
            i += 2
        elif n == "t":
            out.append("\t")
            i += 2
        elif n in "\\\"'":
            out.append(n)
            i += 2
        else:
            raise ValueError(f"unknown escape \\{n} in {body!r}")
    return "".join(out)


def ts_encode(value: str, quote: str) -> str:
    """Encode an ASCII value as a TS string-literal body for the given quote."""
    body = value.replace("\\", "\\\\")
    if quote == '"':
        body = body.replace('"', '\\"')
    else:
        body = body.replace("'", "\\'")
    return body


def split_entry_value(rest: str) -> tuple[str, str, str]:
    """Split `"<to>"... ],<trailing>` into (quote, to_body, trailing).

    `rest` starts just after `["<from>", `.
    """
    q = rest[0]
    if q not in "\"'":
        raise ValueError(f"entry value does not start with a quote: {rest!r}")
    i = 1
    while True:
        j = rest.index(q, i)
        # A quote preceded by an odd run of backslashes is escaped.
        k, run = j - 1, 0
        while k >= i and rest[k] == "\\":
            run += 1
            k -= 1
        if run % 2 == 0:
            break
        i = j + 1
    to_body = rest[1:j]
    tail = rest[j + 1 :]
    if not tail.startswith("],"):
        raise ValueError(f"entry value not followed by '],': {rest!r}")
    return q, to_body, tail[2:]


def load_table() -> dict[int, str]:
    raw = TABLE.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != PINNED_SHA256:
        raise SystemExit(
            f"table hash drift: {TABLE} is {digest}, pinned {PINNED_SHA256} "
            f"(AnyAscii tag {PINNED_TAG}). Re-pin deliberately, never silently."
        )
    table: dict[int, str] = {}
    for line in raw.decode("utf-8").split("\n"):
        if not line:
            continue
        parts = line.split("\t")
        table[ord(parts[0])] = parts[1] if len(parts) > 1 else ""
    return table


def main(check_only: bool) -> None:
    table = load_table()
    errors: list[str] = []
    short_rows = sorted(cp for cp, v in table.items() if SHORTCODE.fullmatch(v))
    if short_rows:
        errors.append(
            "subset still holds :shortcode: rows (rule 4): "
            + ", ".join(f"U+{cp:04X}" for cp in short_rows[:20])
        )
    long_rows = sorted(cp for cp, v in table.items() if len(v) > MAX_TARGET_CHARS)
    if long_rows:
        errors.append(
            f"subset still holds targets longer than {MAX_TARGET_CHARS} (rule 5): "
            + ", ".join(f"U+{cp:04X}" for cp in long_rows[:20])
        )

    text = OUTPUT.read_text(encoding="utf-8")
    lines = text.split("\n")

    found_exports = re.findall(r"^export const (\w+): Array<\[string, string\]> =", text, re.M)
    if found_exports != [EXPORT_OF[c] for c in ORDER]:
        errors.append(
            f"export order drifted: {found_exports} != "
            f"{[EXPORT_OF[c] for c in ORDER]}"
        )

    seen: dict[int, str] = {}
    counts: dict[str, int] = {}
    per_block: dict[str, int] = {}
    out_lines = list(lines)
    synced = 0

    for cat in ORDER:
        name = EXPORT_OF[cat]
        start = next(
            i for i, l in enumerate(lines)
            if l == f"export const {name}: Array<[string, string]> = ["
        )
        end = next(i for i in range(start, len(lines)) if lines[i] == "];")
        n = 0
        for idx in range(start + 1, end):
            line = lines[idx]
            if not line.startswith('  ["'):
                if line.strip() not in ("",) and not line.startswith("  //"):
                    errors.append(f"{name}: unparsed line {idx + 1}: {line!r}")
                continue
            m = re.match(r'^  \["((?:\\.|[^"\\])*)", (.*)$', line)
            if not m:
                errors.append(f"{name}: unparsed entry line {idx + 1}: {line!r}")
                continue
            from_body, rest = m.group(1), m.group(2)
            # 1. key spelling decodes to a single codepoint
            try:
                ch = ts_decode(from_body)
            except ValueError as exc:
                errors.append(f"{name}:{idx + 1}: bad from_body: {exc}")
                continue
            if len(ch) != 1:
                errors.append(
                    f"{name}:{idx + 1}: from_body is not one character"
                )
                continue
            cp = ord(ch)
            if '"' in from_body:
                errors.append(f"U+{cp:04X}: bare quote in from_body")
            # 2. value spelling decodes to ASCII, quoting sane
            try:
                q, to_body, trailing = split_entry_value(rest)
            except ValueError as exc:
                errors.append(f"{name}:{idx + 1}: {exc}")
                continue
            try:
                target = ts_decode(to_body)
            except ValueError as exc:
                errors.append(f"U+{cp:04X}: bad to_body: {exc}")
                continue
            if not re.fullmatch(r"[\x20-\x7E]*", target):
                errors.append(f"U+{cp:04X}: non-ASCII target {target!r}")
            if len(target) > MAX_TARGET_CHARS:
                errors.append(
                    f"U+{cp:04X}: target {target!r} is longer than "
                    f"MAX_TARGET_CHARS ({MAX_TARGET_CHARS}) - rule 5"
                )
            if '"' in target and q == '"':
                errors.append(f"U+{cp:04X}: bare quote in double-quoted target")
            # 3. wholesale proof: the value equals the subset row verbatim
            actual = table.get(cp)
            if actual is None:
                errors.append(f"U+{cp:04X}: no row in {TABLE.name}")
            elif target != actual:
                if check_only:
                    errors.append(
                        f"U+{cp:04X}: table value {target!r} != "
                        f"subset {actual!r}"
                    )
                else:
                    nq = "'" if '"' in actual and "'" not in actual else '"'
                    new_line = (
                        f'  ["{from_body}", {nq}{ts_encode(actual, nq)}{nq}],'
                        + trailing
                    )
                    out_lines[idx] = new_line
                    synced += 1
                    target = actual
            # 3. no duplicate key, inside a declared range, never Latin, no
            # :shortcode: - membership is the range test, not a block lookup
            if cp in seen:
                errors.append(
                    f"U+{cp:04X}: duplicate of {seen[cp]} (last writer would win)"
                )
            seen[cp] = name
            hits = blocks_of(cp)
            if not hits:
                errors.append(f"U+{cp:04X}: outside every declared block")
            elif hits[0][0] != cat:
                errors.append(
                    f"U+{cp:04X}: in {hits[0][0]}'s block ({hits[0][1]}) but "
                    f"curated in {cat}"
                )
            for _, block_label in hits:
                per_block[block_label] = per_block.get(block_label, 0) + 1
            if 0x00A0 <= cp <= 0x036F and unicodedata.category(chr(cp)).startswith("L"):
                errors.append(f"U+{cp:04X}: transliterates a Latin letter")
            if SHORTCODE.fullmatch(target):
                errors.append(f"U+{cp:04X}: :shortcode: label target (rule 4)")
            n += 1
        counts[cat] = n
        if n != PINNED_COUNTS[cat]:
            errors.append(
                f"{name}: {n} entries != pinned {PINNED_COUNTS[cat]}"
            )

    declared = {name for cat in ORDER for name, _, _ in CATEGORY_BLOCKS[cat]}
    duplicate = sorted(
        name for name in declared
        if sum(1 for cat in ORDER for n, _, _ in CATEGORY_BLOCKS[cat] if n == name) > 1
    )
    if duplicate:
        errors.append(f"blocks claimed by two categories: {duplicate}")
    unfilled = sorted(declared - set(per_block) - EMPTY_BLOCKS)
    if unfilled:
        errors.append(f"declared blocks with no rows: {unfilled}")
    stray = sorted(set(per_block) - declared)
    if stray:
        errors.append(f"rows counted in undeclared blocks: {stray}")
    thin = sorted(label for label, n in per_block.items() if n < 2)
    if thin:
        errors.append(f"blocks with a single entry (needs >= 2): {thin}")

    # Completeness (wholesale proof): every subset row must be curated.
    # Leftovers fail the run — curation can no longer drift behind the
    # pinned subset.
    missing = sorted(cp for cp in table if cp not in seen)
    if missing:
        errors.append(
            f"subset rows missing from the tables ({len(missing)}): "
            + ", ".join(f"U+{cp:04X}" for cp in missing[:20])
        )

    total = sum(counts.values())
    print(f"AnyAscii tag {PINNED_TAG} ({TABLE.name}, sha256 ok, wholesale)")
    print(
        "entries: "
        + " ".join(f"{c}={counts[c]}" for c in ORDER)
        + f" total={total}"
    )
    print(
        f"blocks: {len(declared)} declared, {len(per_block)} with rows "
        f"(min entries per block: {min(per_block.values())})"
    )
    print("subset rows curated: "
          f"{len(table) - len(missing)}/{len(table)}")

    if errors:
        print(f"\n{len(errors)} VERIFICATION ERRORS:", file=sys.stderr)
        for err in errors[:40]:
            print(f"  - {err}", file=sys.stderr)
        raise SystemExit(1)

    if check_only:
        print("check ok: tables, subset and scope verify; no write.")
        return
    current = OUTPUT.read_text(encoding="utf-8")
    new_text = "\n".join(out_lines)
    if current == new_text:
        print(f"up to date: {OUTPUT.relative_to(ROOT)} unchanged.")
    else:
        OUTPUT.write_text(new_text, encoding="utf-8")
        print(f"synced {synced} value(s) in {OUTPUT.relative_to(ROOT)}.")


if __name__ == "__main__":
    main(check_only="--check" in sys.argv[1:])
