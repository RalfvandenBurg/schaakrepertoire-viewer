import test from "node:test";
import assert from "node:assert/strict";
import "../viewer/position-link.js";

const { parse, url, question, findGame } = globalThis.RepertoirePosition;
const page = "https://example.test/schaakrepertoire-viewer/index.html?v=build#oude-link";
const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const position = {
  source: "zip", path: "Zwart/Engels & Réti/01-gambiet.pgn", game: 2,
  title: "01. Aangenomen gambiet", start, moves: ["c4", "e5", "Nc3"], orientation: "black",
};

test("een stellingslink bewaart het bestand, de partij, de variant en de bordoriëntatie", () => {
  const link = url(page, position);
  assert.equal(new URL(link).pathname, "/schaakrepertoire-viewer/index.html");
  assert.equal(new URL(link).hash, "");
  assert.deepEqual(parse(link), position);
  assert.equal(parse(link.replace("Zwart%2FEngels+%26+R%C3%A9ti", "..")), null);
});

test("de oorspronkelijke variant is terug te vinden als de partij verplaatst is", () => {
  const node = (san, ...children) => ({ san, children });
  const root = { fen: start, children: [node("c4", node("c5"), node("e5", node("Nc3")))] };
  const games = [{ title: "Andere partij", root }, { title: position.title, root }];
  const match = findGame(games, position);
  assert.equal(match.index, 1);
  assert.deepEqual(match.line.map(move => move.san), [undefined, "c4", "e5", "Nc3"]);
  assert.equal(findGame(games, { ...position, moves: ["c4", "e6"] }), null);
});

test("de gekopieerde vraag bevat zelfstandig herkenbare informatie over de stelling", () => {
  const fen = "rnbqkbnr/pppp1ppp/8/4p3/2P5/2N5/PP1PPPPP/R1BQKBNR b KQkq - 1 2";
  const text = question(position, ["1.c4", "1...e5", "2.Nc3"], fen, url(page, position));
  assert.match(text, /Zwart\/Engels & Réti\/01-gambiet\.pgn/);
  assert.match(text, /01\. Aangenomen gambiet/);
  assert.match(text, /1\.c4 1\.\.\.e5 2\.Nc3/);
  assert.ok(text.includes(fen));
  assert.ok(text.includes(url(page, position)));
  assert.match(text, /Mijn vraag\s*$/);
  assert.match(question(position, ["2.Nc3"], fen, url(page, position), "Waarom hier Pc3?"), /Mijn vraag\nWaarom hier Pc3\?\n$/);
});
