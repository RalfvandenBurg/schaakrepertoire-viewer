import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../viewer/mobile-view.js", import.meta.url), "utf8");

test("terug en vooruit wisselen tussen documenten en de bestandslijst", () => {
  const document = new EventTarget();
  const window = new EventTarget();
  const node = (dataset = {}) => Object.assign(new EventTarget(), {
    dataset,
    setAttribute() {},
    focus() {},
  });
  const browse = node();
  const view = node();
  view.hidden = true;
  const markdown = node({ documentPane: "markdown" });
  const pgn = node({ documentPane: "pgn" });
  const switcher = node();
  const browseButton = node({ mobileView: "browse" });
  const viewButton = node({ mobileView: "view" });
  view.querySelectorAll = () => [markdown, pgn];
  switcher.querySelectorAll = () => [browseButton, viewButton];
  document.querySelector = selector => ({
    "[data-mobile-view-switch]": switcher,
    "[data-browse-pane]": browse,
    "[data-view-pane]": view,
  })[selector];
  Object.assign(window, { scrollY: 0, scrollTo() {} });
  const entries = [null];
  let index = 0;
  const history = {
    get state() { return entries[index]; },
    replaceState(state) { entries[index] = state; },
    pushState(state) { entries.splice(++index, Infinity, state); },
  };
  function traverse(direction) {
    index = Math.min(Math.max(0, index + direction), entries.length - 1);
    window.dispatchEvent(Object.assign(new Event("popstate"), { state: history.state }));
  }
  vm.runInNewContext(source, { document, window, history });
  let currentDocument;
  function open(type, name) {
    currentDocument = name;
    document.dispatchEvent(new CustomEvent("viewer:show-document", {
      detail: { type, restore() { currentDocument = name; } },
      cancelable: true,
    }));
  }
  open("pgn", "Eerste partij");
  open("markdown", "Hoofdstuktekst");
  open("pgn", "Tweede partij");
  browseButton.dispatchEvent(new Event("click"));
  assert.equal(browse.hidden, false);

  traverse(-1);
  assert.equal(pgn.hidden, false);
  assert.equal(currentDocument, "Tweede partij");
  traverse(-1);
  assert.equal(markdown.hidden, false);
  assert.equal(currentDocument, "Hoofdstuktekst");
  traverse(-1);
  assert.equal(currentDocument, "Eerste partij");
  traverse(-1);
  assert.equal(view.hidden, true);

  traverse(1);
  traverse(1);
  assert.equal(markdown.hidden, false);
  assert.equal(currentDocument, "Hoofdstuktekst");
});
