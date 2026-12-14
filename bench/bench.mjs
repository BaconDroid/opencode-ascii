import { performance } from "node:perf_hooks";
import { createRewriter } from "../dist/index.js";

const SIZE = 100 * 1024;
const WARMUP = 8;
const RUNS = 6;

const pad = (text, size) => text.repeat(Math.ceil(size / text.length)).slice(0, size);

const CORPORA = [
  [
    "pure ASCII",
    pad("const total = items.reduce((a, b) => a + b, 0); // plain ASCII\n", SIZE),
  ],
  [
    "French prose",
    pad(
      "Le café était fermé, alors nous avons marché jusqu'à la place où l'élève " +
        "répétait sa leçon à voix basse ; déjà, la nuit tombait sur les toits.\n",
      SIZE,
    ),
  ],
  [
    "symbols",
    pad(
      "Status \u2014 50%\n- \u2713okok\n- \u4e16\u754c \u2192 \u2190 \u2260 \u221e \u2588\u2592\u2593 \u250c\u2500\u2510\n",
      SIZE,
    ),
  ],
];

const CONFIGS = [
  ["default", {}],
  ["math+emojis", { math: true, emojis: true }],
];

function compileMs(options) {
  for (let i = 0; i < WARMUP; i++) createRewriter(options);
  let best = Infinity;
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    createRewriter(options);
    const elapsed = performance.now() - start;
    if (elapsed < best) best = elapsed;
  }
  return best;
}

function rewriteMs(rewriter, text) {
  for (let i = 0; i < WARMUP; i++) rewriter.rewrite(text);
  let best = Infinity;
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now();
    rewriter.rewrite(text);
    const elapsed = performance.now() - start;
    if (elapsed < best) best = elapsed;
  }
  return best;
}

const rewriters = CONFIGS.map(([, options]) => createRewriter(options));
for (const rewriter of rewriters) {
  for (const [, text] of CORPORA) rewriteMs(rewriter, text);
}
for (const [, options] of CONFIGS) compileMs(options);

const results = CONFIGS.map(([name], index) => ({
  name,
  compile: compileMs(CONFIGS[index][1]),
  times: CORPORA.map(([, text]) => rewriteMs(rewriters[index], text)),
}));

const header = ["config", "compile ms", ...CORPORA.map(([name]) => `${name} ms/100KB`)];
const rows = results.map((r) => [r.name, r.compile.toFixed(2), ...r.times.map((t) => t.toFixed(3))]);
const widths = header.map((cell, i) => Math.max(cell.length, ...rows.map((row) => row[i].length)) + 2);

const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join("");
console.log(`min of ${RUNS} runs after ${WARMUP} warmup iterations per (config, corpus)`);
console.log(line(header));
for (const row of rows) console.log(line(row));
