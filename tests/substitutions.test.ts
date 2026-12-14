import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PUNCTUATION,
  SYMBOLS,
  FRAMES,
  SHAPES,
  ARROWS,
  MATH,
  EMOJIS,
  TECHNICAL,
  LATIN_EXTENSIONS,
  CATEGORY_BLOCKS,
  KEEP_RANGES,
  buildSubstitutions,
  buildRegex,
  applySubstitutions,
  stripNonLatinChars,
} from "../src/substitutions";

const here = dirname(fileURLToPath(import.meta.url));
const ALL = [...PUNCTUATION, ...SYMBOLS, ...FRAMES, ...SHAPES, ...ARROWS, ...MATH, ...EMOJIS, ...TECHNICAL, ...LATIN_EXTENSIONS];
const CATEGORIES = {
  punctuation: PUNCTUATION,
  symbols: SYMBOLS,
  frames: FRAMES,
  shapes: SHAPES,
  arrows: ARROWS,
  math: MATH,
  emojis: EMOJIS,
  technical: TECHNICAL,
  latinExtensions: LATIN_EXTENSIONS,
};

// ---------------------------------------------------------------------------
// Table integrity
// ---------------------------------------------------------------------------

describe("substitution tables", () => {
  it("are non-empty [string, string] pairs keyed by one codepoint", () => {
    for (const [from, to] of ALL) {
      expect(typeof from).toBe("string");
      expect(typeof to).toBe("string");
      expect([...from]).toHaveLength(1);
    }
  });

  it("encode supplementary-plane keys as valid surrogate pairs", () => {
    for (const [from] of ALL) {
      const cp = from.codePointAt(0)!;
      if (cp > 0xffff) expect(String.fromCodePoint(cp)).toBe(from);
    }
  });

  it("carry no duplicate key", () => {
    const seen = new Set<number>();
    const dup = new Set<number>();
    for (const [from] of ALL) {
      const cp = from.codePointAt(0)!;
      if (seen.has(cp)) dup.add(cp);
      seen.add(cp);
    }
    expect([...dup]).toEqual([]);
    expect(seen.size).toBe(ALL.length);
  });

  it("target pure ASCII and never a :shortcode: label", () => {
    for (const [from, to] of ALL) {
      expect(/^[\x20-\x7E\n]*$/.test(to), `${from} -> ${JSON.stringify(to)}`).toBe(true);
      expect(/^:[a-z0-9_]+:$/.test(to), `shortcode ${to}`).toBe(false);
    }
  });

  it("never carries a target longer than 4 characters", () => {
    for (const [from, to] of ALL) {
      expect(to.length, `${from} -> ${JSON.stringify(to)}`).toBeLessThanOrEqual(4);
    }
  });

  it("match the vendored AnyAscii subset row for row", () => {
    const raw = readFileSync(join(here, "..", "vendor", "anyascii", "table-0.3.3-subset.tsv"), "utf-8");
    const rows = new Map<string, string>();
    for (const line of raw.split("\n")) {
      if (!line) continue;
      const tab = line.indexOf("\t");
      rows.set(line.slice(0, tab), tab === -1 ? "" : line.slice(tab + 1));
    }
    expect(rows.size).toBe(ALL.length);
    for (const [from, to] of ALL) expect(rows.get(from), JSON.stringify(from)).toBe(to);
  });
});

// ---------------------------------------------------------------------------
// buildSubstitutions
// ---------------------------------------------------------------------------

describe("buildSubstitutions", () => {
  const SAMPLE: Array<[keyof typeof CATEGORIES, string]> = [
    ["punctuation", "—"],
    ["symbols", "\u20AC"],
    ["frames", "┌"],
    ["shapes", "●"],
    ["arrows", "→"],
    ["math", "≠"],
    ["emojis", "✓"],
    ["technical", "\u2318"],
    ["latinExtensions", "\u1EC1"],
  ];

  it("enables seven categories by default and leaves math and emojis off", () => {
    const keys = new Set(buildSubstitutions({}).map(([k]) => k));
    for (const [cat, ch] of SAMPLE) {
      const on = cat !== "math" && cat !== "emojis";
      expect(keys.has(ch), cat).toBe(on);
    }
  });

  it("enables all nine categories when asked", () => {
    const keys = new Set(buildSubstitutions({ math: true, emojis: true }).map(([k]) => k));
    for (const [, ch] of SAMPLE) expect(keys.has(ch), ch).toBe(true);
  });

  it("drops exactly the disabled category once every category is on", () => {
    const ALL_ON = Object.fromEntries(SAMPLE.map(([cat]) => [cat, true]));
    for (const [cat, ch] of SAMPLE) {
      const keys = new Set(buildSubstitutions({ ...ALL_ON, [cat]: false }).map(([k]) => k));
      expect(keys.has(ch), cat).toBe(false);
      for (const [other, otherCh] of SAMPLE) {
        if (other !== cat) expect(keys.has(otherCh), `${cat} killed ${other}`).toBe(true);
      }
    }
    const off = Object.fromEntries(SAMPLE.map(([cat]) => [cat, false]));
    expect(buildSubstitutions(off).length).toBe(0);
  });

  it("omits the math and emojis tables from the default row set", () => {
    expect(buildSubstitutions().length).toBe(ALL.length - MATH.length - EMOJIS.length);
  });
});

// ---------------------------------------------------------------------------
// buildRegex / applySubstitutions
// ---------------------------------------------------------------------------

describe("buildRegex / applySubstitutions", () => {
  it("compiles one global character class that matches every key and nothing else", () => {
    const subs = buildSubstitutions({});
    const regex = buildRegex(subs);
    expect(regex.flags).toContain("g");
    // A single class (not an alternation) is the performance contract.
    expect(regex.source.startsWith("[")).toBe(true);
    for (const [from] of subs) expect(`a${from}b`.match(regex), JSON.stringify(from)).not.toBeNull();
    for (const ch of ["A", "\u00e9", "\u03bb", "\u4e16", "\u{1F9E0}", "\u0000"]) expect(ch.match(regex), ch).toBeNull();
  });

  it("replaces every match in one pass, leaving the rest byte-identical", () => {
    const subs = buildSubstitutions({ math: true, emojis: true });
    const map = new Map(subs);
    const regex = buildRegex(subs);
    const run = (text: string) => {
      regex.lastIndex = 0;
      return applySubstitutions(text, regex, map);
    };
    expect(run("dash — arrow → check ✓ 世界")).toBe("dash - arrow > check v 世界");
    expect(run("no unicode here")).toBe("no unicode here");
    expect(run("")).toBe("");
    // Repeated calls must reset the stateful /g lastIndex.
    expect(run("a — b")).toBe("a - b");
    expect(run("a — b")).toBe("a - b");
  });
});

// ---------------------------------------------------------------------------
// stripNonLatinChars (R1: the block-derived keep-set)
// ---------------------------------------------------------------------------

describe("stripNonLatinChars", () => {
  const NON_KEPT = ["symbols", "frames", "shapes", "arrows", "math", "emojis", "technical"] as const;
  const keptAt = (cp: number) => KEEP_RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);

  function stripAt(cp: number): string {
    return stripNonLatinChars(`a${String.fromCodePoint(cp)}b`);
  }

  function every(lo: number, hi: number): number[] {
    const cps: number[] = [];
    for (let cp = lo; cp <= hi; cp++) cps.push(cp);
    return cps;
  }

  function check(cps: readonly number[]): string[] {
    return cps
      .filter((cp) => stripAt(cp) !== (keptAt(cp) ? `a${String.fromCodePoint(cp)}b` : "ab"))
      .map((cp) => `U+${cp.toString(16).toUpperCase()}`);
  }

  it("keeps U+0000-U+036F whole, C0 and C1 controls included", () => {
    expect(check(every(0x0000, 0x036f))).toEqual([]);
    // U+0085 NEL: inside the Latin base range, kept by design.
    expect(stripAt(0x0085)).toBe("a\u0085b");
  });

  it("keeps every codepoint of the keep-set blocks, row or no row", () => {
    for (const [lo, hi] of KEEP_RANGES) expect(check(every(lo, hi)), `U+${lo.toString(16)}`).toEqual([]);
    expect(stripAt(0x200b)).toBe("a\u200bb"); // General Punctuation, no row
    expect(stripAt(0x200d)).toBe("a\u200db"); // zero width joiner, kept raw
    expect(stripAt(0x0308)).toBe("a\u0308b"); // combining diaeresis, Latin base
    expect(stripAt(0x009e)).toBe("a\u009eb"); // C1 control, Latin base
  });

  it("deletes unmapped codepoints in frames, shapes, arrows, math and emojis blocks", () => {
    for (const cat of NON_KEPT) {
      for (const [lo, hi, name] of CATEGORY_BLOCKS[cat]) {
        const samples = [lo, lo + 1, Math.floor((lo + hi) / 2), hi - 1, hi];
        expect(check(samples), `${name} U+${lo.toString(16)}`).toEqual([]);
      }
    }
    expect(stripAt(0x25cf)).toBe("ab"); // Geometric Shapes, has a row
    expect(stripAt(0x2b50)).toBe("ab"); // Misc Symbols and Arrows, :shortcode: only
    expect(stripAt(0x2194)).toBe("ab"); // Arrows, :shortcode: only
    expect(stripAt(0x1f7e1)).toBe("ab"); // Geometric Shapes Extended, no row
    expect(stripAt(0x1d400)).toBe("ab"); // Mathematical Alphanumeric Symbols, has a row
  });

  it("keeps the whole Halfwidth and Fullwidth Forms block, kana included", () => {
    expect(check(every(0xff00, 0xffef))).toEqual([]);
    expect(stripAt(0xff01)).toBe("a\uFF01b");
    expect(stripAt(0xff61)).toBe("a\uFF61b"); // halfwidth ideographic full stop
    expect(stripAt(0xffee)).toBe("a\uFFEEb");
  });

  it("deletes every codepoint outside the kept ranges across the BMP structure", () => {
    expect(check(every(0x0000, 0x2cff))).toEqual([]);
  });

  it("deletes sampled codepoints in every remaining gap", () => {
    const samples: number[] = [];
    const push = (lo: number, hi: number) => {
      if (lo > hi) return;
      samples.push(lo, lo + 1, Math.floor((lo + hi) / 2), hi - 1, hi);
    };
    let next = 0;
    for (const [lo, hi] of KEEP_RANGES) {
      push(next, lo - 1);
      next = hi + 1;
    }
    push(next, 0x10ffff);
    expect(check(samples)).toEqual([]);
    expect(stripAt(0x4e2d)).toBe("ab"); // CJK ideograph
    expect(stripAt(0x043e)).toBe("ab"); // Cyrillic
    expect(stripAt(0x10ffff)).toBe("ab"); // outside every declared block
  });

  it("is idempotent, only deletes, and is a no-op on ASCII and kept blocks", () => {
    expect(stripNonLatinChars("")).toBe("");
    expect(stripNonLatinChars("const x = 1; // fine")).toBe("const x = 1; // fine");
    expect(stripNonLatinChars("a\u2014b=c>d\u{1F680}ef<<g>>hi\u{1F9E0}j")).toBe("a\u2014b=c>def<<g>>hij");
    const once = stripNonLatinChars("a\u2260 \u{1F680}b\u4e16\u754c");
    expect(stripNonLatinChars(once)).toBe(once);

    const input = "a-b=c>d\u{1F680}ef<<g>>hi\u{1F9E0}j\u4e16";
    const out = stripNonLatinChars(input);
    let i = 0;
    for (const ch of out) {
      const at = input.indexOf(ch, i);
      expect(at, JSON.stringify(ch)).toBeGreaterThanOrEqual(0);
      i = at + 1;
    }
  });
});

// ---------------------------------------------------------------------------
// Category blocks and pinned counts
// ---------------------------------------------------------------------------

const KEEP_EXPECTED: Array<[number, number]> = [
  [0x0000, 0x036f],
  [0x1d00, 0x1eff],
  [0x2000, 0x209f],
  [0x2c60, 0x2c7f],
  [0x2e00, 0x2e7f],
  [0xa720, 0xa7ff],
  [0xab30, 0xab6f],
  [0xfb00, 0xfb4f],
  [0xfe10, 0xfe1f],
  [0xfe50, 0xfe6f],
  [0xff00, 0xffef],
  [0x10780, 0x107bf],
  [0x1df00, 0x1dfff],
];

describe("category blocks", () => {
  it("declares whole blocks with exactly one category each", () => {
    expect(Object.keys(CATEGORY_BLOCKS)).toEqual([
      "punctuation", "symbols", "frames", "shapes", "arrows", "math", "emojis", "technical",
      "latinExtensions",
    ]);
    expect(CATEGORY_BLOCKS.punctuation).toHaveLength(5);
    expect(CATEGORY_BLOCKS.symbols).toHaveLength(5);
    expect(CATEGORY_BLOCKS.frames).toHaveLength(1);
    expect(CATEGORY_BLOCKS.shapes).toHaveLength(4);
    expect(CATEGORY_BLOCKS.arrows).toHaveLength(5);
    expect(CATEGORY_BLOCKS.math).toHaveLength(16);
    expect(CATEGORY_BLOCKS.emojis).toHaveLength(15);
    expect(CATEGORY_BLOCKS.technical).toHaveLength(1);
    expect(CATEGORY_BLOCKS.latinExtensions).toHaveLength(12);
    const names = Object.values(CATEGORY_BLOCKS).flatMap((blocks) => blocks.map(([, , name]) => name));
    expect(names).toHaveLength(64);
    expect(new Set(names).size).toBe(names.length);
  });

  it("derives KEEP_RANGES from punctuation + latinExtensions + the Latin base", () => {
    expect(KEEP_RANGES).toEqual(KEEP_EXPECTED);
  });

  it("keeps every row in the table of its block's owner", () => {
    const owner = (cp: number) =>
      Object.entries(CATEGORY_BLOCKS).find(([, blocks]) =>
        blocks.some(([lo, hi]) => cp >= lo && cp <= hi),
      )?.[0];
    for (const [cat, rows] of Object.entries(CATEGORIES)) {
      for (const [from] of rows) {
        expect(owner(from.codePointAt(0)!), `${from} in ${cat}`).toBe(cat);
      }
    }
  });

  it("places every table key inside a declared block", () => {
    const declared = (cp: number) =>
      Object.values(CATEGORY_BLOCKS).some((blocks) => blocks.some(([lo, hi]) => cp >= lo && cp <= hi));
    const outside = ALL.map(([from]) => from.codePointAt(0)!).filter((cp) => !declared(cp));
    expect(outside).toEqual([]);
  });

  it("fills every declared block, apart from the two documented empty ones", () => {
    const perBlock = new Map<string, number>();
    for (const [from] of ALL) {
      const cp = from.codePointAt(0)!;
      for (const blocks of Object.values(CATEGORY_BLOCKS)) {
        for (const [lo, hi, name] of blocks) {
          if (cp >= lo && cp <= hi) perBlock.set(name, (perBlock.get(name) ?? 0) + 1);
        }
      }
    }
    const empty = ["Emoticons", "Symbols and Pictographs Extended-A"];
    const unfilled = Object.values(CATEGORY_BLOCKS)
      .flatMap((blocks) => blocks.map(([, , name]) => name))
      .filter((name) => !perBlock.has(name) && !empty.includes(name));
    expect(unfilled).toEqual([]);
    const thin = [...perBlock].filter(([, n]) => n < 2).map(([name]) => name);
    expect(thin).toEqual([]);
  });

  it("covers the pinned tables and per-category counts", () => {
    expect(ALL.length).toBe(6596);
    expect(PUNCTUATION.length).toBe(258);
    expect(SYMBOLS.length).toBe(325);
    expect(FRAMES.length).toBe(128);
    expect(SHAPES.length).toBe(459);
    expect(ARROWS.length).toBe(642);
    expect(MATH.length).toBe(2176);
    expect(EMOJIS.length).toBe(1213);
    expect(TECHNICAL.length).toBe(238);
    expect(LATIN_EXTENSIONS.length).toBe(1157);
  });
});

// ---------------------------------------------------------------------------
// Full pipeline: substitute first, then strip
// ---------------------------------------------------------------------------

describe("pipeline", () => {
  function run(text: string, config = {}): string {
    const subs = buildSubstitutions(config);
    const map = new Map(subs);
    const regex = buildRegex(subs);
    regex.lastIndex = 0;
    return stripNonLatinChars(applySubstitutions(text, regex, map));
  }

  it("produces pure ASCII for a mixed torture string", () => {
    const out = run("Status \u2014 50%\n- \u2713okok\n- \u4e16\u754c \u26a0 <<done>> \u2713 \u2260 1", { math: true, emojis: true });
    expect(out).toBe("Status - 50%\n- vokok\n-   <<done>> v = 1");
    expect(/^[\x20-\x7E\n]*$/.test(out)).toBe(true);
  });

  it("keeps ASCII art and accented Latin, precomposed or decomposed", () => {
    expect(run("\u250C\u2500\u2500\u2500\u2500\u2510 +----+ passed")).toBe("+----+ +----+ passed");
    expect(run("\u25CF\u25CB\u25A0\u25A1 * on * off")).toBe("**## * on * off");
    expect(run("Caf\u00e9 d\u00e9j\u00e0 vu \u2014 na\u00efve 42")).toBe("Caf\u00e9 d\u00e9j\u00e0 vu - na\u00efve 42");
    expect(run("cafe\u0301")).toBe("cafe\u0301");
    expect(run("caf\u00e9")).toBe("caf\u00e9");
    expect(run("\u0141\u00f3d\u017A \u2014 \u0101 \u0153")).toBe("\u0141\u00f3d\u017A - \u0101 \u0153");
  });

  it("maps a Latin-1 symbol through latinExtensions even with punctuation off", () => {
    expect(run("\u00d7")).toBe("*"); // multiplication sign, default flags
    expect(run("\u00d7", { punctuation: false, latinExtensions: true })).toBe("*");
    // With latinExtensions off, U+00D7 is unmapped but still inside the Latin
    // base range, so it passes through raw rather than being deleted.
    expect(run("\u00d7", { punctuation: false, latinExtensions: false })).toBe("\u00d7");
  });

  it("folds the Latin blocks outside the first range and leaves the kept ones alone", () => {
    // U+1EC1 (Latin Extended Additional) is inside KEEP and has a row, so
    // `latinExtensions` transliterates it instead of passing it through.
    expect(run("v\u1EC1")).toBe("ve");
    expect(run("ti\u1EBFng Vi\u1EC7t")).toBe("tieng Viet");
    // U+0253 (IPA Extensions) is in KEEP and has no row: raw pass-through.
    expect(run("a\u0253b")).toBe("a\u0253b");
    expect(run("a\u0253b", { latinExtensions: false })).toBe("a\u0253b");
    // With the category off, U+1EC1 is kept raw rather than deleted.
    expect(run("v\u1EC1", { latinExtensions: false })).toBe("v\u1EC1");
  });

  it("maps one row per category", () => {
    const all = { math: true, emojis: true };
    expect(run("a\u2014b")).toBe("a-b"); // punctuation
    expect(run("a\u250cb \u2500")).toBe("a+b -"); // frames
    expect(run("a\u2588b")).toBe("a#b"); // shapes, Block Elements
    expect(run("a\u2900b")).toBe("a>b"); // arrows, Supplemental Arrows-B
    expect(run("a\u{1D400}b", all)).toBe("aAb"); // math, Math Alphanumeric Symbols
    expect(run("a\u2155b", all)).toBe("a1/5b"); // math, Number Forms
    expect(run("a\u2713b", all)).toBe("avb"); // emojis
    expect(run("a\u1EC1b")).toBe("aeb"); // latinExtensions
  });

  it("deletes row-less and over-long emoji with the category switched on", () => {
    // With emojis on, the absence of a row is what decides: these targets are
    // all :shortcode: labels or longer than the 4-char cap, so the strip deletes
    // them even though the table is active.
    const on = { emojis: true };
    expect(run("\u{1F680}\u{1F525}\u2705\u{1F600}", on)).toBe("");
    expect(run("\u263f", on)).toBe(""); // Mercury, dropped by the 4-char cap
    expect(run("\u2705\uFE0F", on)).toBe(""); // Dingbats :shortcode: + selector
    // U+2BC9 lost `Neptune` to the cap too; its block is arrows, not kept.
    expect(run("\u2bc9")).toBe("");
    // A row that does exist maps and therefore survives as ASCII.
    expect(run("check \u2713", on)).toBe("check v");
  });

  it("keeps a keep-family codepoint raw when its category is off", () => {
    // U+2014 sits in a punctuation block, so with punctuation off it is
    // unmapped but still inside KEEP: it survives raw.
    expect(run("a\u2014b", { punctuation: false })).toBe("a\u2014b");
    // Box Drawing is not a keep block; with frames off U+2500 is unmapped and
    // the strip deletes it.
    expect(run("a\u2500b", { frames: false })).toBe("ab");
    expect(stripNonLatinChars("a\u2500b")).toBe("ab");
  });

  it("isolates each category flag", () => {
    const OFF = {
      punctuation: false, symbols: false, frames: false, shapes: false, arrows: false, math: false, emojis: false,
      technical: false, latinExtensions: false,
    };
    // All off: substitution is inert, and every codepoint here sits in a
    // non-kept block, so the strip deletes all three.
    expect(run("a\u250cb \u25cf f \u2713", OFF)).toBe("ab  f ");
    expect(run("a\u250cb", { ...OFF, frames: true })).toBe("a+b");
    expect(run("a\u25cfb", { ...OFF, shapes: true })).toBe("a*b");
    expect(run("a\u2014b", { ...OFF, punctuation: true })).toBe("a-b");
    expect(run("a\u4e2db", OFF)).toBe("ab");
    expect(run("a\u2713b", { ...OFF, emojis: true })).toBe("avb");
  });

  it("translates mapped symbols and deletes the unmapped ones", () => {
    expect(run("\u2139")).toBe("i"); // Letterlike Symbols
    expect(run("\u2460")).toBe("1"); // Enclosed Alphanumerics
    expect(run("\u20AC")).toBe("EUR"); // Currency Symbols
    expect(run("\u2400")).toBe("NUL"); // Control Pictures
    expect(run("\u2440")).toBe("<"); // Optical Character Recognition
    expect(run("\u2318")).toBe("#"); // Miscellaneous Technical
    expect(run("\u{1EE00}", { math: true })).toBe("a"); // Arabic Mathematical Alphabetic Symbols
    expect(run("\u{1EC71}", { math: true })).toBe("1"); // Indic Siyaq Numbers
    expect(run("\u{1ED01}", { math: true })).toBe("1"); // Ottoman Siyaq Numbers
    // symbols is translate-or-delete, like technical: unmapped is stripped.
    expect(run("\u20BC")).toBe(""); // U+20BC MANAT SIGN has no row
    expect(run("\u2139", { symbols: false })).toBe("");
    expect(run("\u2318", { technical: false })).toBe("");
  });

  it("deletes an unmapped symbol while mapped symbols survive as ASCII", () => {
    // symbols is translate-or-delete: no row means stripped.
    expect(run("\u20BC")).toBe(""); // MANAT SIGN
    for (const cp of [0x20c1, 0x20c2, 0x20c3, 0x20c4]) {
      expect(run(String.fromCodePoint(cp))).toBe("");
    }
    expect(run("\u20AC")).toBe("EUR");
    expect(run("\u2139")).toBe("i");
    expect(run("\u2460")).toBe("1");
  });

  it("keeps and maps the whole Halfwidth block while deleting other arrow glyphs", () => {
    expect(run("\uFF01")).toBe("!");
    expect(run("\uFF61")).toBe("."); // halfwidth kana maps too, whole block is kept
    expect(run("\uFFE5")).toBe("Y");
    expect(run("\u{1F7E1}")).toBe(""); // Geometric Shapes Extended, no row
    expect(run("\u2B50")).toBe(""); // Misc Symbols and Arrows, :shortcode: only
    expect(run("\u2194")).toBe(""); // Arrows, :shortcode: only
    expect(run("\u0308")).toBe("\u0308"); // combining diaeresis, kept
  });

  it("maps \u21B5 to <, so no table entry changes line structure", () => {
    const out = run("first\u21B5second");
    expect(out).toBe("first<second");
    expect(out.indexOf("\n")).toBe(-1);
  });
});
