import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../viewer/pgn-engine.js", import.meta.url), "utf8");
const chess = await readFile(new URL("../viewer/chess-0.10.3.min.js", import.meta.url), "utf8");
const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

async function engine(fen = start) {
  const element = () => ({
    hidden: false, open: false, children: [], handlers: {},
    get textContent() { return this._text || this.children.map(child => typeof child === "string" ? child : child.textContent).join(""); },
    set textContent(value) { this._text = value; this.children = []; },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
    remove() {}, setAttribute(name, value) { this[name] = value; },
    addEventListener(type, handler) { this.handlers[type] = handler; },
  });
  const nodes = new Map(["score", "toggle", "variants", "lines", "status"].map(name => [name, element()]));
  const pane = element();
  nodes.get("variants").hidden = true;
  nodes.get("score").closest = () => pane;
  const commands = [];
  const played = [];
  const worker = { postMessage: command => commands.push(command), terminate() {} };
  const timers = new Map();
  let nextTimer = 0;
  const document = {
    hidden: false,
    currentScript: { src: "https://example.test/viewer/pgn-engine.js" },
    createElement: element,
    head: { append(script) { script.onload(); } },
    addEventListener() {},
    querySelector(selector) {
      if (selector === "[data-view-pane]") return pane;
      const key = selector.match(/engine-(score|toggle|variants|lines|status)/)?.[1];
      return nodes.get(key);
    },
  };
  const context = vm.createContext({
    URL, Intl, document, Worker: function () {}, WebAssembly: {},
    MutationObserver: class { observe() {} },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    createStockfish19Worker: () => worker,
    PgnViewer: { playEngineLine: (...args) => played.push(args) },
  });
  context.window = context;
  vm.runInContext(chess, context);
  vm.runInContext(source, context);
  const setPosition = context.createPgnAnalysis();
  setPosition(fen);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  const line = data => worker.onmessage({ data });
  const search = () => {
    for (const [id, timer] of [...timers]) {
      if (timer.delay === 120) { timers.delete(id); timer.callback(); }
    }
  };
  line("uciok");
  line("readyok");
  search();
  return { nodes, commands, line, search, setPosition, played };
}

test("openklappen toont drie legale enginevarianten in SAN met afzonderlijke scores", async () => {
  const e = await engine();
  assert.ok(e.commands.includes("setoption name MultiPV value 1"));
  e.nodes.get("score").handlers.click();
  assert.equal(e.nodes.get("score")["aria-expanded"], "true");
  assert.equal(e.nodes.get("variants").hidden, false);
  assert.equal(e.commands.at(-1), "stop");
  e.line("bestmove e2e4");
  e.search();
  assert.ok(e.commands.includes("setoption name MultiPV value 3"));
  e.line("info depth 12 multipv 1 score cp 35 pv e2e4 e7e5 g1f3");
  e.line("info depth 11 multipv 2 score cp 25 pv d2d4 d7d5 c2c4");
  e.line("info depth 11 multipv 3 score cp 20 pv c2c4 e7e5");
  const lines = e.nodes.get("lines").children;
  assert.equal(lines.length, 3);
  assert.equal(lines[0].children[2].textContent, "1.e4 e5 2.Nf3");
  assert.equal(lines[1].children[1].textContent, "Diepte 11");
  assert.equal(e.nodes.get("score").textContent, "+0,35");
  assert.equal(lines[2].children[0].textContent, "+0,20");
  assert.equal(e.nodes.get("status").hidden, true);
  const moveButtons = lines[0].children[2].children.filter(child => typeof child === "object");
  assert.equal(moveButtons.length, 3);
  assert.equal(moveButtons[2].textContent, "2.Nf3");
  moveButtons[2].handlers.click();
  assert.equal(e.played[0][0], start);
  assert.equal(e.played[0][1].join(" "), "e2e4 e7e5 g1f3");
  assert.equal(e.played[0][2], 3);
  e.nodes.get("score").handlers.click();
  assert.equal(e.nodes.get("score")["aria-expanded"], "false");
  e.line("bestmove e2e4");
  e.search();
  assert.equal(e.commands.filter(command => command.startsWith("setoption")).at(-1), "setoption name MultiPV value 1");
});

test("een nieuwe stelling wist oude varianten en negeert late resultaten van de vorige zoekopdracht", async () => {
  const e = await engine();
  e.line("info depth 10 score cp 40 pv e2e4 e7e5");
  e.setPosition("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
  assert.equal(e.nodes.get("lines").children.length, 0);
  e.line("info depth 11 score cp 55 pv d2d4 d7d5");
  assert.equal(e.nodes.get("lines").children.length, 0);
  e.line("bestmove e2e4");
  e.search();
  e.line("info depth 12 score cp -32 pv e7e5 g1f3");
  assert.equal(e.nodes.get("score").textContent, "+0,32");
  assert.equal(e.nodes.get("lines").children[0].children[2].textContent, "1...e5 2.Nf3");
  e.nodes.get("toggle").handlers.click();
  assert.equal(e.nodes.get("lines").children.length, 0);
  assert.match(e.nodes.get("status").textContent, /Engine uit/);
});

test("matstellingen tonen geen misleidende variant en promoties worden legaal vertaald", async () => {
  const mate = await engine("7k/6Q1/6K1/8/8/8/8/8 b - - 0 42");
  assert.equal(mate.nodes.get("score").textContent, "Mat");
  assert.equal(mate.nodes.get("lines").children.length, 0);
  assert.match(mate.nodes.get("status").textContent, /geen vervolgzetten/);
  const e = await engine("7k/P7/8/8/8/8/8/7K w - - 0 42");
  e.line("info depth 10 score mate 8 pv a7a8q h8g7");
  assert.equal(e.nodes.get("score").textContent, "+M8");
  assert.equal(e.nodes.get("lines").children[0].children[2].textContent, "42.a8=Q+ Kg7");
});
