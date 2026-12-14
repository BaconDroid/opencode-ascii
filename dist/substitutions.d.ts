/**
 * Unicode → ASCII mappings by category, each entry `[unicode, ascii]`.
 *
 * Values are the AnyAscii 0.3.3 replacement verbatim (ISC, see
 * LICENSE.anyascii): 6596 entries over 64 whole blocks in nine categories, none
 * of them longer than 4 characters. Not imported: Latin letters inside the strip
 * keep-set (U+00A0-U+036F), codepoints outside every declared block (scripts
 * included), empty replacements, Discord-style `:shortcode:` labels and
 * over-long targets. See the README section "Table sourcing (AnyAscii)" and
 * scripts/vendor-anyascii.py, which regenerates the tables.
 */
export declare const PUNCTUATION: Array<[string, string]>;
export declare const SYMBOLS: Array<[string, string]>;
export declare const FRAMES: Array<[string, string]>;
export declare const SHAPES: Array<[string, string]>;
export declare const ARROWS: Array<[string, string]>;
export declare const MATH: Array<[string, string]>;
export declare const EMOJIS: Array<[string, string]>;
export declare const TECHNICAL: Array<[string, string]>;
export declare const LATIN_EXTENSIONS: Array<[string, string]>;
export type SubstitutionConfig = {
    [category in SubstitutionCategory]?: boolean;
} & {
    stripNonLatin?: boolean;
};
/**
 * Build a combined substitution map from enabled categories.
 */
export declare function buildSubstitutions(config?: SubstitutionConfig): Array<[string, string]>;
/**
 * Compile every active key into one global character class of coalesced ranges.
 * A class compiles to a V8 range table; an alternation of thousands of entries
 * drops V8 to the interpreter (`npm run bench` measures both shapes). Ranges
 * may cover unmapped codepoints, which
 * `applySubstitutions` passes through unchanged. An empty set yields `[]`,
 * which never matches.
 */
export declare function buildRegex(substitutions: Array<[string, string]>): RegExp;
/**
 * Apply substitutions to a string using a pre-built map and regex.
 */
export declare function applySubstitutions(text: string, regex: RegExp, map: Map<string, string>): string;
export type SubstitutionCategory = "punctuation" | "symbols" | "frames" | "shapes" | "arrows" | "math" | "emojis" | "technical" | "latinExtensions";
export type UnicodeBlock = readonly [number, number, string];
export declare const CATEGORY_BLOCKS: Record<SubstitutionCategory, ReadonlyArray<UnicodeBlock>>;
type Bounds = readonly [number, number];
export declare const KEEP_RANGES: Bounds[];
/**
 * Remove every character outside the keep-set: the 13 merged ranges of
 * `KEEP_RANGES` (punctuation + latinExtensions + the Latin base U+0000-U+036F).
 * A codepoint inside those ranges survives even without a table row; anything
 * outside is deleted. This function only deletes, it never folds - Halfwidth and
 * Fullwidth Forms U+FF00-U+FFEF is a latinExtensions block, so it is kept and
 * mapped by the table, not folded here. Applied after substitutions, so curated
 * characters are already ASCII.
 */
export declare function stripNonLatinChars(text: string): string;
export {};
