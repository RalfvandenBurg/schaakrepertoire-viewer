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
  const homeUrl = "https://example.test/index.html";
  Object.assign(window, { location: { href: homeUrl }, scrollY: 0, scrollTo() {} });
  const entries = [{ state: null, url: homeUrl }];
  let index = 0;
  const history = {
    get state() { return entries[index].state; },
    replaceState(state, title, url = window.location.href) {
      entries[index] = { state, url };
      window.location.href = url;
    },
    pushState(state, title, url) {
      entries.splice(++index, Infinity, { state, url });
      window.location.href = url;
    },
  };
  function traverse(direction) {
    index = Math.min(Math.max(0, index + direction), entries.length - 1);
    window.location.href = entries[index].url;
    window.dispatchEvent(Object.assign(new Event("popstate"), { state: history.state }));
  }
  vm.runInNewContext(source, { document, window, history, URL });
  let currentDocument;
  function open(type, name) {
    currentDocument = name;
    const detail = { type, restore() { currentDocument = name; } };
    if (type === "pgn") detail.url = homeUrl + "?zet=1";
    document.dispatchEvent(new CustomEvent("viewer:show-document", {
      detail,
      cancelable: true,
    }));
    return detail;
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

  const party = open("pgn", "Derde partij");
  browseButton.dispatchEvent(new Event("click"));
  viewButton.dispatchEvent(new Event("click"));
  party.url = homeUrl + "?zet=2";
  document.dispatchEvent(new CustomEvent("viewer:update-url", { detail: party }));
  assert.equal(window.location.href, party.url);
  traverse(-1);
  assert.equal(window.location.href, homeUrl);
  traverse(-1);
  assert.equal(window.location.href, party.url);
});
