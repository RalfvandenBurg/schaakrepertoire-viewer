import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { relativeDocument } from "../viewer/repertoire-zip.mjs";

const source = await readFile(new URL("../viewer/pgn-viewer.js", import.meta.url), "utf8");
const renderSource = source.slice(source.indexOf("  function renderComment("), source.indexOf("  function openChapter("));
function render(comment, fromRepertoire = false) {
  const context = {
    state: { chapterTargets: new Map([["10.24", {}]]) },
    getChapterTextUrl: () => "hoofdstuktekst.html",
    getChapterTextFragment: () => "",
    document: { createElement: () => ({ dataset: {}, setAttribute(name, value) { this[name] = value; } }) },
  };
  vm.createContext(context);
  vm.runInContext(renderSource, context);
  const container = {
    dataset: { archiveZip: String(fromRepertoire) },
    children: [],
    replaceChildren() { this.children = []; },
    append(value) { this.children.push(value); },
    appendChild(value) { this.children.push(value); },
  };
  context.renderComment(container, { comment });
  return container.children;
}

test("PGN-commentaar toont relatieve hoofdstuk- en notitielinks met hun leesbare titel", () => {
  const result = render("Begin [Hoofdstuk](01-Flick-Knife/02-repertoire.pgn) en [Notities](../01-notities.md). ");
  const links = result.filter(value => typeof value === "object");
  assert.equal(links.length, 2);
  assert.equal(links[0].textContent, "Hoofdstuk");
  assert.equal(links[0].href, "01-Flick-Knife/02-repertoire.pgn");
  assert.equal(links[0].dataset.documentLink, "true");
  assert.equal(links[1].href, "../01-notities.md");
  assert.equal(result.filter(value => typeof value === "string").join(""), "Begin  en . ");
});

test("bestaande hoofdstuknummers en hoofdstuktekstlinks blijven werken", () => {
  const links = render("Zie 10.24 en 03-hoofdstuk-10-vertaald.md; 99.99 is niet geladen.")
    .filter(value => typeof value === "object");
  assert.equal(links.length, 2);
  assert.equal(links[0].dataset.chapterLink, "10.24");
  assert.equal(links[1].href, "hoofdstuktekst.html");
});

test("een hoofdstuktekstlink behoudt zijn relatieve pad in een geïmporteerd repertoire", () => {
  const [link] = render("Zie ../Hollands/03-hoofdstuk-11-vertaald.md", true)
    .filter(value => typeof value === "object");
  assert.equal(link.href, "../Hollands/03-hoofdstuk-11-vertaald.md");
  assert.equal(link.dataset.documentLink, "true");
  assert.equal(link.target, undefined);
});

test("ZIP-links blijven binnen de geïmporteerde map en openen geen externe protocollen", () => {
  const active = "Zwart/d4/Benoni/02-repertoire.pgn";
  assert.equal(relativeDocument(active, "01-Flick-Knife/02-repertoire.pgn"), "Zwart/d4/Benoni/01-Flick-Knife/02-repertoire.pgn");
  for (const href of ["https://example.invalid/a.pgn", "javascript:a.pgn", "/a.pgn", "//example.invalid/a.pgn"]) {
    assert.equal(relativeDocument(active, href), null);
    assert.equal(render(`[link](${href})`).filter(value => typeof value === "object").length, 0);
  }
  assert.throws(() => relativeDocument(active, "../../../../outside.pgn"));
  assert.throws(() => relativeDocument(active, "bad%2fpath.pgn"));
});
