# opencode-ascii

An [OpenCode](https://opencode.ai) **V2** plugin that automatically substitutes unicode characters with ASCII-safe equivalents in AI responses and file edits. It targets the V2 plugin API (`@opencode/plugin`) and does not load in V1; 0.2.0 is the last V1-compatible version.

## Why?

LLMs love to reach for typographic characters — em-dashes, curly quotes, arrows, emoji — that look great in a browser but cause friction in terminals, code, config files, and plain-text tooling. Tool output has the same problem, and harder: `cat`-ing a file, `ls`-ing a directory or `grep`-ping a repo surfaces whatever the project contains, with no model involved to substitute anything. This plugin intercepts output at three points:

- **Assistant text and compaction summaries** (`ctx.session.hook("context")`, plus the same callback on the `compaction` and `generate` request kinds and an inert registration on `title`) — rewrites assistant `text` parts and provider `compaction` content parts (`type: "compaction"`) in the transcript sent to the model. The fallback `<conversation-checkpoint>` summary replays as a user text message and is left raw. User-authored text and tool messages are untouched (provider `compaction` parts are the one exception), and **titles and reasoning parts are left raw** (see [AI text in V2](#ai-text-in-v2)). V2 has no post-stream hook, so already-stored and already-rendered output is untouched.
- **File write/edit tool calls** (`ctx.tool.hook("execute.before")`) — rewrites `write` and `edit` tool input before execution. `patch` (called `apply_patch` in V1) is deliberately left alone; see [patch is not rewritten](#patch-is-not-rewritten).
- **Tool results** (`ctx.tool.hook("execute.after")`) — rewrites the model-visible body of a tool result (`result.content` parts, including the host's serialization of a structured `output`). The `result.output` value itself is never mutated.

## Installation

Requires OpenCode **v2.0.30 or newer** (V2 plugin API). Point OpenCode at a
local clone of this fork; the npm caveat below explains why there is no package
name to install.

> **The npm name `opencode-ascii` is owned by [d3vv3](https://github.com/d3vv3/opencode-ascii).**
> This fork cannot publish under that name, and the registry refuses the upload.
> The published package is the **V1-only** release, so a V2 config listing
> `"plugins": ["opencode-ascii"]` loads a plugin that fails on the V2 API.
> Everything documented below — the `stripNonLatin` option, the `frames` and
> `shapes` categories, and the result-rewriting feature (V1
> `tool.execute.after`; V2 `ctx.tool.hook("execute.after")`) — exists only from
> **0.2.0**, which is **not on npm**; the V2 hook names apply from **0.3.0**.
> Install from a clone.

### Installing from a local clone

Point the plugin at the clone's directory, not at a file. `index.js` at the
repository root re-exports the built `dist/` entry, and `dist/` is committed, so
no build step is needed as long as you have not edited `src/`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    { "package": "/absolute/path/to/opencode-ascii", "options": { "stripNonLatin": true } }
  ]
}
```

V2 requires a directory for a local plugin, so the V1 form — an absolute path to
`dist/index.js` — is rejected and the entry is skipped. If you do edit `src/`,
rebuild before restarting OpenCode — the directory entry serves `dist/`, and
OpenCode will not rebuild it for you:

```sh
npm run build
```

## Configuration

Seven of the nine substitution categories are **on by default**: `punctuation`,
`symbols`, `frames`, `shapes`, `arrows`, `technical` and `latinExtensions`.
`math` and `emojis` are **off by default** - they are the two largest tables and
their glyphs are rarely prose - and can be switched on per option.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-ascii",
      "options": {
        "punctuation": true,
        "frames": true,
        "shapes": true,
        "arrows": true,
        "math": true,
        "emojis": false
      }
    }
  ]
}
```

| Option        | Type    | Default | Description                                  |
|---------------|---------|---------|----------------------------------------------|
| `punctuation` | boolean | `true`  | Em/en dashes, ellipsis, curly/smart quotes (258 entries) |
| `symbols`     | boolean | `true`  | Currency, Letterlike, control pictures, OCR and enclosed-alphanumeric symbols (325 entries, translate-or-delete) |
| `frames`      | boolean | `true`  | Box-drawing frames `┌─┐` → `+-+`, `─` → `-` |
| `shapes`      | boolean | `true`  | Geometric shapes `●` → `*`, `■` → `#`      |
| `arrows`      | boolean | `true`  | `→` → `>`, `←` → `<`, `⇄` → `=`, etc.       |
| `math`        | boolean | `false` | `≠` → `=`, `≤` → `<=`, `×` → `*`, etc.   |
| `emojis`      | boolean | `false` | Emoji and symbols → ASCII (`✓` → `v`, `☐` → `#`; 1213 entries) |
| `technical`   | boolean | `true`  | Miscellaneous Technical symbols such as the command and option keys (238 entries) |
| `latinExtensions` | boolean | `true` | Latin-1 symbols, Phonetic Extensions, Latin Extended Additional/C/D/E/F/G, ligatures, Halfwidth/Fullwidth Forms (1157 entries) |
| `stripNonLatin` | boolean | `false` | Strip non-Latin-script characters from AI text (model-visible transcript) and tool results (never written back to files) |

**Defaults and the strip.** With the defaults, a `math` or `emojis` character
has no table row and its block is outside the keep-set, so `stripNonLatin`
**deletes** it rather than mapping it: U+2248 (almost equal to) and U+2713
(check mark) disappear by default and become `~` and `v` only once `math` or
`emojis` is switched on. The same pair with both categories on is mapped, and
the character survives as ASCII.

The default compiles in about 0.2 ms instead of 1.4 ms, but it is not faster to
run: a sparser substitution class is more expensive per character to scan, and
measured on prose the default comes out about 24 % slower per request, not
faster. The reason for the default is table size and opt-in, not speed - if you
want the fastest path and the extra mappings, switch both categories on.

### stripNonLatin

`stripNonLatin` is **opt-in** and applies to **AI text (the transcript sent to
the model) and tool results**. It is never applied to `write` or `edit` tool input, and
`patch`'s input is not rewritten at all (its result content is still rewritten
by `execute.after`, like every tool result).

Within an AI text part or a tool result it runs as a second pass, *after* the
substitutions above:

```
substitute (punctuation/frames/shapes/arrows/math/emojis/latinExtensions)  ->  strip what R1 does not keep
```

**That order is load-bearing.** The strip **only ever deletes** — it never
rewrites a character into another one. Turning `—` into `-` or `✓` into `v` is
the sole job of the seven tables, which run first. So in the real pipeline a mapped
em dash is already `-` and a mapped emoji is already ASCII when the strip sees
the text, and nothing the tables produce can be caught by it. Only what
substitution did not recognise reaches the strip, and there it is passed through
raw (kept block) or deleted.

#### What it keeps (rule R1)

The strip is a **block map**, not a script query. Script queries were the
original bug: `\p{Script=Common}` covers CJK punctuation and every
pictographic emoji, and `\p{Script=Latin}` covers fullwidth letters, so a
script filter leaked exactly the characters this feature exists to remove.

**R1 - three outcomes, and only three:**

| Codepoint sits in | Has a table row | No table row |
|-------------------|-----------------|--------------|
| a block of `punctuation` or `latinExtensions` | mapped to ASCII by the table | **passed through raw** |
| a block of `symbols`, `frames`, `shapes`, `arrows`, `math`, `emojis` or `technical` | mapped to ASCII by the table | **deleted** |
| no declared block | - | **deleted** |

Categories are **whole Unicode blocks, one category per block** - never a
sub-range, so the keep-set is unambiguous. The keep-set is the blocks of
`punctuation` and `latinExtensions`, plus the Latin base range U+0000-U+036F
(Latin-1 Supplement belongs to `latinExtensions` but sits inside that base
range either way, so the keep-set is unchanged):

| Kept range | Blocks |
|------------|--------|
| U+0000-U+036F | C0 Controls, Basic Latin, Latin-1 Supplement, Latin Extended-A/B, IPA Extensions, Spacing Modifier Letters, Combining Diacritical Marks |
| U+1D00-U+1EFF | Phonetic Extensions + Supplement, Combining Diacritical Marks Supplement, Latin Extended Additional |
| U+2000-U+209F | General Punctuation, Superscripts and Subscripts |
| U+2C60-U+2C7F | Latin Extended-C |
| U+2E00-U+2E7F | Supplemental Punctuation |
| U+A720-U+A7FF | Latin Extended-D |
| U+AB30-U+AB6F | Latin Extended-E |
| U+FB00-U+FB4F | Alphabetic Presentation Forms |
| U+FE10-U+FE1F | Vertical Forms |
| U+FE50-U+FE6F | Small Form Variants |
| U+FF00-U+FFEF | Halfwidth and Fullwidth Forms |
| U+10780-U+107BF | Latin Extended-F |
| U+1DF00-U+1DFFF | Latin Extended-G |

**Everything else is delete-unless-mapped.** The blocks of `frames`
(Box Drawing), `shapes` (Block Elements, Geometric Shapes, Geometric Shapes
Extended, Symbols for Legacy Computing), `arrows` (Arrows, Supplemental
Arrows-A/B/C, Miscellaneous Symbols and Arrows), `math` (Mathematical
Operators, Number Forms, Mathematical Alphanumeric Symbols, Supplemental
Mathematical Operators, Miscellaneous Mathematical Symbols-A/B, Counting Rod
Numerals, Rumi, Aegean Numbers, Mayan, Kaktovik, Coptic Epact, Common Indic,
Arabic Mathematical Alphabetic Symbols, Indic Siyaq, Ottoman Siyaq), `symbols`
(Currency Symbols, Letterlike Symbols, Control Pictures, Optical Character
Recognition, Enclosed Alphanumerics), `emojis`
(Miscellaneous Symbols, Miscellaneous Symbols and Pictographs, Transport and
Map Symbols, Dingbats, Emoticons, Mahjong, Domino, Playing Cards, Enclosed
Alphanumeric/Ideographic Supplement, Ornamental Dingbats, Alchemical Symbols,
Supplemental Symbols and Pictographs, Chess Symbols, Symbols and Pictographs
Extended-A) and `technical` (Miscellaneous Technical) are **not kept**. A
codepoint there is mapped when a row exists (U+25CF becomes `*`, U+2192
becomes `>`) and deleted when none does (U+2B50, U+1F7E1, U+2705 are
deleted; with `emojis: false` every raw emoji is removed).

Ownership is exclusive, assigned to the category holding most of a block's
rows, and a block's rows live in that category's table, so the pinned counts
also pin ownership: **Letterlike Symbols is `symbols`**, **Miscellaneous
Technical is `technical`**, **Dingbats is `emojis`**, **Geometric Shapes is
`shapes`**, **Miscellaneous Symbols and Arrows is `arrows`**, **Latin-1
Supplement is `latinExtensions`**. `symbols` was carved out of `punctuation`
and `technical` out of `emojis`; both are translate-or-delete, even though their
parents are keep families.

Consequences worth stating plainly:

- **The block boundaries are kept whole, C0 and C1 controls included.** U+0085
  NEL is inside U+0000-U+036F and survives the strip: this is not terminal
  hardening.
- **A codepoint in a kept block with no row is passed through raw, never
  deleted.** That covers General Punctuation's unmapped remainder - ZWSP,
  ZWNJ, ZWJ, the word joiner, the invisible operators and the bidi isolates - so
  a zero-width joiner survives even between two deleted neighbours.
- **A kept block covered only in part keeps its uncovered codepoints.**
  Combining Diacritical Marks Supplement has 64 codepoints but 35 rows: it is
  a `latinExtensions` block, so its 29 unmapped codepoints pass through raw.
  In a non-kept block the same gap is deleted.
- **Halfwidth and Fullwidth Forms U+FF00-U+FFEF is kept whole**, halfwidth kana
  U+FF61-U+FF9F included: `U+FF61` maps to `.`, not deleted. There is no
  sub-block split anywhere in the model.

#### What it removes

- **Every other script** - Greek, Cyrillic, Arabic, Hebrew, CJK, kana, Hangul,
  Thai, Devanagari, ... all of it outside the declared blocks.
- **Unmapped codepoints in `symbols`, `frames`, `shapes`, `arrows`, `math`,
  `emojis` and `technical` blocks** - see the rule table above. The tables cover
  5181 characters across those seven categories; everything there without a row
  is deleted.
- **CJK punctuation** (U+3000-U+303F, U+30FB) and undeclared blocks such as
  U+FE00-U+FE0F (variation selectors): outside the keep-set, so deleted.
- **The variation selectors** U+FE00-U+FE0F and the emoji format characters
  outside the declared blocks. An emoji sequence therefore loses its selector,
  and because a joiner inside General Punctuation is kept (see the rule table),
  a deleted sequence can leave a bare zero-width joiner behind instead of
  nothing.

#### What it never touches

Files. File content legitimately contains non-Latin text — translated
documentation, string tables, i18n fixtures — and deleting those characters
would be silent, irreversible data loss. A `write` or `edit` payload carrying
Japanese, Russian, or Arabic text is passed through untouched, even with
`stripNonLatin: true`; only the substitutions above are applied to it. Same for
`patch`, whose diff must match the target file byte for byte.

This holds across both file hooks: `execute.before` never substitutes past
`input.content` / `input.newString`, and `execute.after` only touches the result
body, which cannot modify a file payload on disk (though it does rewrite the
model-visible `read` result).

## Substitution reference

6596 entries across sixty-four Unicode blocks in nine categories, every value the AnyAscii 0.3.3 replacement verbatim except targets longer than 4 characters and the `:shortcode:` labels, which are dropped wholesale, and U+2661 (white heart suit), which this fork maps to `<3` so a heart does not become the letter `H`. Each category can be disabled independently; see [Configuration](#configuration). The tables below are exhaustive - every row is a substitution the plugin applies. For provenance and the exclusion rules, see [Table sourcing (AnyAscii)](#table-sourcing-anyascii).

### Punctuation (258)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2014  | — | `-` |
| U+2013  | – | `-` |
| U+2026  | … | `...` |
| U+201C  | “ | '"' |
| U+201D  | ” | '"' |
| U+2018  | ‘ | "'" |
| U+2019  | ’ | "'" |
| U+00AB  | « | `<<` |
| U+00BB  | » | `>>` |
| U+2022  | • | `*` |

### Symbols (325)

Currency, Letterlike, control-picture, OCR and enclosed-alphanumeric symbols,
carved out of `punctuation`. Like `frames`, `shapes`, `arrows`, `math`, `emojis`
and `technical`, `symbols` is **translate-or-delete**: a mapped symbol survives
as ASCII, an unmapped one is deleted by the strip. These glyphs are not Latin
prose, so U+20BC MANAT SIGN (no row) is removed rather than passed through.

| Block | Range | Rows |
|-------|-------|------|
| Currency Symbols | U+20A0-U+20CF | 32 |
| Letterlike Symbols | U+2100-U+214F | 80 |
| Control Pictures | U+2400-U+243F | 42 |
| Optical Character Recognition | U+2440-U+245F | 11 |
| Enclosed Alphanumerics | U+2460-U+24FF | 160 |

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+20AC  | EUR | `EUR` |
| U+2139  | i | `i` |
| U+2122  | TM | `TM` |
| U+2400  | NUL | `NUL` |
| U+2460  | 1 | `1` |


### Frames (128)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2500  | ─ | `-` |
| U+2502  | │ | `|` |
| U+250C  | ┌ | `+` |
| U+2518  | ┘ | `+` |
| U+251C  | ├ | `+` |
| U+253C  | ┼ | `+` |
| U+2501  | ━ | `-` |
| U+2503  | ┃ | `|` |
| U+2550  | ═ | `-` |
| U+2551  | ║ | `|` |

### Shapes (459)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+25CF  | ● | `*` |
| U+25CB  | ○ | `*` |
| U+25A0  | ■ | `#` |
| U+25A1  | □ | `#` |
| U+25C6  | ◆ | `*` |
| U+25C7  | ◇ | `*` |
| U+25E2  | ◢ | `/` |
| U+25E3  | ◣ | `\` |

### Arrows (642)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2192  | → | `>` |
| U+2190  | ← | `<` |
| U+2191  | ↑ | `^` |
| U+2193  | ↓ | `v` |
| U+21D2  | ⇒ | `>` |
| U+21D0  | ⇐ | `<` |
| U+21D4  | ⇔ | `-` |
| U+21C4  | ⇄ | `=` |

### Math operators (2176)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2260  | ≠ | `=` |
| U+2264  | ≤ | `<=` |
| U+2265  | ≥ | `>=` |
| U+00D7  | × | `*` |
| U+00F7  | ÷ | `/` |
| U+00B1  | ± | `+-` |
| U+2212  | − | `-` |
| U+221E  | ∞ | `inf` |
| U+2248  | ≈ | `~` |
| U+221A  | √ | `sqrt` |

### Emojis (1213)

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2713  | ✓ | `v` |
| U+2139  | ℹ | `i` |
| U+2605  | ★ | `*` |
| U+2606  | ☆ | `*` |
| U+2610  | ☐ | `#` |
| U+2612  | ☒ | `x` |
| U+2318  | ⌘ | `#` |

and many more! Any symbol or emoji whose only AnyAscii value was a
Discord-style `:shortcode:` label (`🚀`, `🔥`, `✅`, `👍`, …) is **not** in the
tables at all — see [Table sourcing (AnyAscii)](#table-sourcing-anyascii).

See [`src/substitutions.ts`](src/substitutions.ts) for the full list.

### Technical (238)

Miscellaneous Technical, carved out of `emojis`. It inherits the emoji
behaviour: translate-or-delete, so a codepoint here without a row is deleted
by the strip.

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+2325  | * | `*` |
| U+2326  | > | `>` |
| U+2327  | x | `x` |
| U+2318  | # | `#` |
| U+23CE  | < | `<` |


### latinExtensions (1157)

Latin blocks *above* the first kept range (U+0000-U+036F), so the letters here
are outside the strip's Latin keep-set. Each one is transliterated to ASCII
instead of silently surviving as a non-ASCII glyph:

| Block | Range | Rows |
|-------|-------|------|
| Latin-1 Supplement (symbol rows) | U+00A0-U+00FF | 10 |
| Phonetic Extensions | U+1D00-U+1D7F | 128 |
| Phonetic Extensions Supplement | U+1D80-U+1DBF | 64 |
| Combining Diacritical Marks Supplement | U+1DC0-U+1DFF | 35 |
| Latin Extended Additional | U+1E00-U+1EFF | 256 |
| Latin Extended-C | U+2C60-U+2C7F | 32 |
| Latin Extended-D | U+A720-U+A7FF | 199 |
| Latin Extended-E | U+AB30-U+AB6F | 60 |
| Latin Extended-F | U+10780-U+107BF | 57 |
| Latin Extended-G | U+1DF00-U+1DFFF | 37 |

| Unicode | Character | ASCII |
|---------|-----------|-------|
| U+1E00  | A | `A` |
| U+1EC1  | e | `e` |
| U+1D00  | a | `a` |
| U+2C60  | L | `L` |
| U+1DF00 | fng | `fng` |
| U+FF01  | ! | `!` |
| U+FF61  | . | `.` |
| U+FB03  | ffi | `ffi` |

This is also what makes the Vietnamese folding work in practice: `Việt`
becomes `Viet`. Every block in this category is kept by the strip, so a
codepoint without a row is passed through raw rather than deleted.
Halfwidth and Fullwidth Forms is taken **whole**, halfwidth kana
U+FF61-U+FF9F included: `U+FF61` maps to `.` rather than being removed.
### Table sourcing (AnyAscii)

[AnyAscii](https://github.com/anyascii/anyascii) tag **0.3.3** is the source of
**every substitution value** in the seven tables above - WHOLESALE, not a curated
subset. All 6596 entries are the AnyAscii 0.3.3 replacement verbatim, across the
64 blocks, after every Discord-style `:shortcode:` target and
every target longer than 4 characters was dropped, except one local override:
U+2661 maps to `<3` instead of AnyAscii's `H`. Reproduce with
`python3 scripts/vendor-anyascii.py` (or verify with `--check`); the vendored
reference is `vendor/anyascii/table-0.3.3-subset.tsv`, one AnyAscii row per
mapped codepoint, and `--check` recoups every table value against it. After a
re-vendor, re-apply the U+2661 override in the tables, the subset TSV, and
`scripts/vendor-anyascii.py` if the pin covers that row.

> **Re-vendoring note.** The subset is *not* a straight slice of upstream: it is
> upstream filtered through the exclusion rules in
> `scripts/vendor-anyascii.py` (Latin letters, out-of-scope blocks, empty
> replacements, `:shortcode:` labels, targets longer than 4 characters). To bump
> the AnyAscii tag, regenerate the full table, re-filter it with those rules and
> re-pin `PINNED_SHA256`, `PINNED_COUNTS` and `FULL_TABLE_SHA256/ROWS`; do not
> copy the raw mapped rows.

Examples of the values this brings in: a check mark is `v`, a black square is
`#`, a bullet is `*`, `≠` is `=`, `←` is `<`, `€` is `EUR`, and
`ᵀ0` is `A`.

#### What is never imported

- **Latin letters inside the keep-set.** U+00A0-U+036F is kept by the strip, so
  `é` `ł` `ø` `ß` `ɓ` `ʃ` stay in the pipeline intact.
  AnyAscii transliterates them (`é` > `e`, `ɓ` > `b`), which would corrupt the
  very text the keep-set preserves, so those entries are excluded - the whole
  run, from Latin-1 through the IPA Extensions and Spacing Modifier Letters.
  The only entries in the tables from that run are ten Latin-1 symbols
  (NBSP, `¡` `«` `¬` `±` `·` `»` `¿` `×` `÷`),
  never letters. Latin letters *above* the run are imported: that is exactly
  the `latinExtensions` category.
- **Blocks outside the 64 declared ones.** Every script block (Greek, Cyrillic,
  Arabic, Hebrew, CJK, kana, Hangul, Thai, Devanagari, ...) stays unrepresented
  - no sixty-fifth block is opened, so a script entry is refused as
  out-of-scope. AnyAscii's transliteration, its core business, is deliberately
  ignored for those.
- **Empty AnyAscii replacements.** Where AnyAscii maps to `""` (ZWSP, emoji
  modifiers and friends) no row exists; inside a kept block the character is
  passed through raw, in an emoji block it is deleted.
- **Discord-style `:shortcode:` labels.** AnyAscii maps many symbols and emoji
  to `:rocket:`, `:thumbsup:`, `:black_large_square:`; those targets are dropped
  wholesale, so the characters are unmapped. The generator rejects any target
  matching `^:[a-z0-9_]+:$`.
- **Targets longer than 4 characters (rule R2).** A replacement such as
  `Mercury`, `Neptune`, `Uranus` or the hexagram labels is dropped from both the
  table and the vendored subset, because a short ASCII target is the whole point
  of the plugin. 26 rows went this way: U+263F, U+2641, U+2643-U+2647, U+268A-U+268F,
  U+26E2 and U+2BC9, U+2BD3-U+2BD6, U+2BE0, U+2BE1, U+2BE3-U+2BE7. Their
  codepoints follow R1 instead: raw inside a kept block, deleted otherwise - the
  U+2Bxx arrow rows sit in `arrows` and the U+26xx rows in `emojis`, so both are
  deleted.

#### The assumed conventions

The values are upstream, but the placement is this plugin's choice, documented
rather than silent:

- **Dropping `:shortcode:` labels and over-long targets.** Instead of passing
  Discord/Slack shortcodes or `Mercury`-style names through as ASCII, every
  `:label:` target and every target longer than 4 characters is refused (same
  rules as above).
- **Category placement follows a block map.** Each category owns whole blocks:
  `punctuation` = General Punctuation, Superscripts and Subscripts,
  Supplemental Punctuation, Vertical Forms, Small Form Variants (5 blocks); `symbols` = Currency Symbols, Letterlike Symbols, Control
  Pictures, Optical Character Recognition, Enclosed Alphanumerics (5 blocks);
  `frames` = Box Drawing; `shapes` = Block Elements, Geometric Shapes,
  Geometric Shapes Extended, Symbols for Legacy Computing; `arrows` = Arrows,
  Supplemental Arrows-A/B/C, Miscellaneous Symbols and Arrows; `math` =
  Mathematical Operators, Number Forms, Mathematical Alphanumeric Symbols,
  Supplemental Mathematical Operators, Miscellaneous Mathematical Symbols-A/B,
  Counting Rod Numerals, Rumi Numeral Symbols, Aegean Numbers, Mayan Numerals,
  Kaktovik Numerals, Coptic Epact Numbers, Common Indic Number Forms, Arabic
  Mathematical Alphabetic Symbols, Indic Siyaq Numbers, Ottoman Siyaq Numbers
  (16 blocks); `emojis` = Miscellaneous Symbols, Miscellaneous Symbols and
  Pictographs, Transport and Map Symbols, Dingbats, Emoticons, Mahjong Tiles,
  Domino Tiles, Playing Cards, Enclosed Alphanumeric Supplement, Enclosed
  Ideographic Supplement, Ornamental Dingbats, Alchemical Symbols, Supplemental
  Symbols and Pictographs, Chess Symbols, Symbols and Pictographs Extended-A
  (15 blocks); `technical` = Miscellaneous Technical; `latinExtensions` =
  Latin-1 Supplement, the nine Latin blocks above U+036F, Alphabetic Presentation
  Forms and Halfwidth and Fullwidth Forms (12 blocks). That is 64 blocks, one owner each. No block
  belongs to two categories: it goes to the category holding most of its rows,
  so Letterlike Symbols is `symbols` and Miscellaneous Technical is
  `technical`.
- **`frames` and `shapes` are a split**, not a source: Box Drawing and
  Geometric Shapes got their own flags (both default `true`) so ASCII-art frames
  and geometric marks can be kept or dropped independently. The block set is 64
  blocks, 62 of them with rows.

Realistic consequence, stated plainly: the appearance-based symbols still
collapse to their ASCII approximation (`√` becomes `sqrt`, `≠` becomes
`=`, `●` becomes `*`), and every emoji whose only upstream
value was a label is absent from the tables entirely, so the strip deletes it.
That is the trade of sourcing wholesale instead of curating glyph by glyph.

Pinned input is `vendor/anyascii/table-0.3.3-subset.tsv` - the 6596 mapped rows
of the AnyAscii tag 0.3.3 table that survive R1/R2/R3 (full table: 123799 rows,
SHA-256 63d405125a149ed646b6f932be96414e2db4b9ff5c3cb1fac49f6386a6fb1fa9, not
checked in; identity pinned in `scripts/vendor-anyascii.py`; subset SHA-256
aedf38c852e188dc17ee59d1b45126698b43459f6fda72f8285729f027a5ac6e). The subset
file is SHA-256 verified on every run. The generator fails on any drift: subset
hash change, a target that no longer matches the subset, a spelling that decodes
elsewhere, a non-ASCII target, a target longer than 4 characters, a duplicate
key, a scope violation (<2 entries per block, unknown block, 64-block drift), a
Latin letter, a `:shortcode:` label, or any subset row left uncurated
(completeness).

Licence: AnyAscii is **ISC** (Hunter WB) — see `LICENSE.anyascii`. The plugin
itself stays **MIT** (see `LICENSE`).

### Open blocks only

The tables are filled block by block, never opened for a new one: a block is
only ever represented with two or more entries, or not at all. WHOLESALE
saturates the 64 declared blocks without opening a sixty-fifth. Emoticons
and Symbols and Pictographs Extended-A are declared but hold no row, because
every upstream target there is a `:shortcode:` label; their codepoints are
deleted by the strip (they are `emojis` blocks, not kept).

What is absent is absent because it is *excluded* (see
[What is never imported](#what-is-never-imported)), not overlooked. There is no
hand-picked "ambiguous, so refused" list: the appearance-based symbols map to
their AnyAscii forms wherever the target fits in 4 characters.

See [`src/substitutions.ts`](src/substitutions.ts) for the authoritative list.

## How it works

The plugin registers six V2 hooks during `setup(ctx)`:

1. **`ctx.session.hook("context")`** — runs immediately before each agent-loop
   model request. The plugin rewrites the `text` parts of `assistant` messages
   in `event.messages`, applying substitutions and, if enabled, the opt-in
   `stripNonLatin` pass. User and tool messages, `event.system`, and reasoning
   parts (`type: "reasoning"`) are left alone. Compaction content parts
   (`type: "compaction"`) that carry a string summary are rewritten in any role.

   The same callback is registered for the **`compaction`**, **`generate`** and
   **`title`** request kinds as well. On OpenCode 2.0.30 these are separate
   hooks, and a transform meant to cover every request must register for each
   one. That means the `compaction` request's input transcript is rewritten, so
   the summary is generated from ASCII text (the replayed fallback summary
   itself arrives as a user text message and is left raw). The `title`
   registration is **inert**:
   `SessionTitle.generate` builds a single `user` message — wrapped as
   `"Original request: … Recent conversation: User: … Assistant: …"` when the
   session has a custom title, the raw user text otherwise — which never
   matches the assistant-text filter. All four kinds carry `event.messages`;
   the filter simply has nothing to match in the title prompt.

   Rewriting compaction summaries is a **deliberate risk**: a provider may
   treat the summary `text` as an opaque checkpoint and expect it back
   byte-identical. V1 never touched compaction parts. The host offers no
   separate model-visible field for the summary, so the alternative is to leave
   it raw; this plugin chooses to rewrite it.

2. **`ctx.tool.hook("execute.before")`** — fired before any tool executes. The
   plugin rewrites:
   - `event.input.content` for the `write` tool
   - `event.input.newString` for the `edit` tool (never `oldString` — it must match existing file content exactly)

   This hook applies substitutions only, never `stripNonLatin`. See [`stripNonLatin`](#stripnonlatin).

3. **`ctx.tool.hook("execute.after")`** — fired after a tool completes, with
   `event.result`. The plugin rewrites `result.content` (an array of content
   parts; a bare string is also tolerated defensively) through the same
   `substitute` → optional `stripNonLatin` pipeline used for AI text.
   `result.output` is never touched — it is the tool's declared structured
   value (V1's display body was `output.output`, which maps to `result.content`
   in V2). Failed calls (`status: "error"`) and `metadata` are left alone.

### AI text in V2

V1's `experimental.text.complete` rewrote each assistant text part after
streaming and before it was stored. **V2 has no equivalent hook** — the
migration guide lists no direct replacement and says to re-evaluate plugins that
used it. The narrowest V2 surface that carries assistant text is the `context`
hook's outgoing transcript, so that is where the text pass now runs. The same
callback is registered for the `compaction`, `generate` and `title` request
kinds, because each is a separate request and "a hook that should apply to every
request must register for each kind". All four exist on OpenCode 2.0.30. What
the rewrite actually reaches is narrower than the registration:

- assistant **`text` parts** and provider **`compaction` content parts**
  (`type: "compaction"`) in the outgoing transcript are rewritten, so what the
  model receives on later turns from those fields is substituted, and stripped
  further when `stripNonLatin` is on. The fallback `<conversation-checkpoint>`
  summary replays as a user text message and is left raw;
- **titles are left raw.** The `title` request is a single `user` message, built
  from the user's own language; rewriting it would neither match the
  assistant-text filter nor be desirable;
- **reasoning parts are left raw.** `type: "reasoning"` text is replayed to the
  model, but rewriting provider reasoning text is unsafe, so it passes through
  verbatim;
- the text already persisted and rendered for the turn that produced it is **not**
  rewritten, and it is not rewritten for display later either;
- the rewrite happens on a copy assembled for the request, so it is not
  destructive: the stored message keeps its original characters.

This is a deliberate, documented behaviour change from 0.2.0. It is also why the
plugin cannot claim to fix unicode already sitting in a session: the host offers
no post-stream, pre-persistence text hook, and no message-edit API.

### ctx.tool.hook("execute.after"): tool results

`shell`, `read`, `grep`, `glob`, `list`, `webfetch` and MCP tools surface
whatever they found, verbatim. None of that is rewritten by the `context` hook,
so without this hook a `cat` of a file containing CJK, or a `ls` of a Japanese
directory name, reached the model raw. This hook is the interception point the
host offers for tool results.

One consequence worth knowing: because `read` results are rewritten to ASCII
while `edit`'s `oldString` must match the existing file byte for byte, a model
that builds `oldString` from a rewritten `read` result can fail to match a file
containing unicode. This matches V1 behaviour.

`stripNonLatin` applies here, and unlike the `before` hook it applies to
**every** tool — the hook only reads `event.result` and never touches
`event.input`, so a file payload cannot be reached; there is nothing to protect.

Three consequences, stated plainly:

- **It is not display-only.** A tool result is stored in the transcript and
  replayed to the model on later turns. After stripping, the model sees
  `see file foo` where the tool actually returned `foo のドキュメント`. That is
  the intended trade — the option is opt-in — but `stripNonLatin` is genuinely
  lossy for any turn that continues past a tool call. Nothing is destroyed on
  disk: file payloads are still never stripped.
- **`result.output` is never mutated.** V2 tools return structured results:
  `read`, for example, puts the file in `output` as `{ type: "file", content:
  "…" }` and also exposes `content` as text parts. The plugin rewrites the
  `content` parts only — never a field inside a structured `output` payload.
  One nuance to know: when a tool returns no `content`, the host serializes its
  output into a text `content` part before this hook runs, and the plugin
  rewrites that serialization — so the model-visible form can change (and, for
  JSON-valued tools, can lose JSON validity), while `result.output` itself
  stays untouched. The plugin never recurses into a structured payload to
  guess which field is display text.
- **`metadata` is left alone.** It is structured data the TUI consumes (diff
  metadata, truncation flags, paths). Rewriting it risks the renderer for no
  display gain.

### Known limitation: no display rewriting

The `context` hook runs per model request, so the TUI renders the assistant's
tokens exactly as the provider produced them, with their original typography.
Only the copy sent to the model is substituted. There is no per-chunk or
display-time hook in the V2 host to do better, and the TUI plugin slots expose
no message-rendering boundary. Tool results do not have this problem: the
`execute.after` rewrite happens before the result is stored or rendered.

### patch is not rewritten

The V2 tool is named `patch` (V1 called it `apply_patch`). Its input is **not**
handled: the `input.patchText` payload is passed through verbatim (the patch
tool's result content is still rewritten by `execute.after`, like every tool
result).

A unified diff is machine-parsed, not prose. Its `-` removal lines and its
context lines must match the target file **byte for byte**, otherwise the patch
is rejected. Substituting inside `patchText` rewrites those lines, so any file
that legitimately contains a typographic character breaks the patch. With
default options and this file on disk:

```
function greet() {
  console.log("hello — world");
}
```

a patch whose removal line is `-  console.log("hello — world");` came out of
the plugin as `-  console.log("hello - world");`, which no longer matches the
file, and the `+` line was mangled the same way. The patch failed to apply.

This is a bug fix: the plugin previously rewrote `patchText`. If you need
typographic characters converted inside a patch, put the already-ASCII text in
the patch yourself — `write` and `edit` remain fully substituted, and neither
involves matching a removal line against existing bytes.

Substitution uses a single compiled regex built from all active mappings, so there is no O(n) string-replace loop per character.

## License

MIT (see `LICENSE`). The substitution tables are sourced from AnyAscii tag
0.3.3, which is ISC — see `LICENSE.anyascii` and
[Table sourcing (AnyAscii)](#table-sourcing-anyascii).
