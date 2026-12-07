import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../viewer/pgn-viewer.js", import.meta.url), "utf8");
const chessSource = await readFile(new URL("../viewer/chess-0.10.3.min.js", import.meta.url), "utf8");
const linkSource = await readFile(new URL("../viewer/position-link.js", import.meta.url), "utf8");
const analysisSource = await readFile(new URL("../viewer/pgn-analysis.js", import.meta.url), "utf8");

function viewer(pgn = '[Event "Test"]\n\n1. e4 { Uitleg bij e4. } e5 (1... c5 2. Nf3) 2. Nf3 *') {
  class Element {
    constructor() {
      this.dataset = {};
      this.children = [];
      this.handlers = new Map();
      this.value = "";
      this.classList = { add() {}, toggle() {} };
    }
    set innerHTML(value) { this.children = []; }
    append(...children) { this.children.push(...children); }
    appendChild(child) { this.children.push(child); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(name, value) { this[name] = value; }
    querySelector() { return null; }
    closest() { return null; }
    addEventListener(type, handler) { this.handlers.set(type, handler); }
    emit(type, event) { return this.handlers.get(type)?.({ preventDefault() {}, ...event }); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 800 }; }
    setPointerCapture() {}
    releasePointerCapture() {}
  }
  const selectors = [
    "#pgn-file", "[data-pgn-board]", "[data-pgn-title]", "[data-pgn-progress]",
    "[data-pgn-comment]", "[data-pgn-branches]", "[data-pgn-game-control]",
    "[data-pgn-game]", "[data-pgn-move-list]", "[data-pgn-status]",
    "[data-pgn-orientation]", "[data-pgn-reset]", "[data-position-folder]",
    "[data-position-question]", "[data-save-position]", "[data-copy-position]",
    "[data-open-position-source]", "[data-pgn-share]", "[data-position-status]",
    "[data-position-copy-text]",
    "[data-pgn-comment-editor]", "[data-pgn-comment-action]", "[data-pgn-comment-edit]",
    "[data-save-comment]", "[data-pgn-comment-status]",
    "[data-analysis-open]", "[data-analysis-empty]", "[data-analysis-file]",
    "[data-analysis-pgn]", "[data-analysis-title]", "[data-analysis-start-status]",
    "[data-analysis-save]", "[data-analysis-notes]", "[data-analysis-folder]",
    "[data-analysis-send]", "[data-analysis-save-status]",
  ];
  const nodes = new Map(selectors.map(selector => [selector, new Element()]));
  nodes.get("[data-pgn-orientation]").value = "auto";
  nodes.get("[data-position-folder]").value = "00-Inbox/Vragen";
  nodes.get("[data-analysis-folder]").value = "00-Inbox/Partijen";
  const events = [];
  let engineFen;
  let uuid = 0;
  const document = {
    querySelector: selector => nodes.get(selector) || null,
    querySelectorAll: () => [],
    createElement: () => new Element(),
    createDocumentFragment: () => new Element(),
    addEventListener() {},
    dispatchEvent(event) { events.push(event); return true; },
  };
  const context = vm.createContext({
    document, URL, URLSearchParams, CustomEvent, HTMLElement: Element,
    location: { href: "https://example.test/index.html" },
    createPgnAnalysis: () => fen => { engineFen = fen; },
    localStorage: { getItem() { return null; } },
    crypto: { randomUUID: () => `test-${++uuid}` },
  });
  context.window = context;
  vm.runInContext(chessSource, context);
  vm.runInContext(linkSource, context);
  vm.runInContext(analysisSource, context);
  assert.ok(source.includes("\n  main();"));
  vm.runInContext(source.replace("\n  main();", `
    window.testApi = {
      get state() { return state; }, bindControls, playBoardMove, goToMove,
      chooseContinuation, setActiveGame, questionText, currentPosition, tryLoadFromQuery
    };`), context);
  context.testApi.bindControls();
  context.PgnViewer.open(pgn, "Testbestand", { source: "onedrive", path: "Test/02-repertoire.pgn" });
  const api = context.testApi;
  const board = nodes.get("[data-pgn-board]");
  function pointer(type, square) {
    let file = square.charCodeAt(0) - 97;
    let rank = 8 - Number(square[1]);
    if (api.state.orientation === "black") { file = 7 - file; rank = 7 - rank; }
    board.emit(type, { pointerId: 1, clientX: file * 100 + 50, clientY: rank * 100 + 50 });
  }
  return {
    api, nodes, context, events,
    engineFen: () => engineFen,
    drag(from, to) { pointer("pointerdown", from); pointer("pointermove", to); pointer("pointerup", to); },
    tap(from, to) {
      pointer("pointerdown", from); pointer("pointerup", from);
      pointer("pointerdown", to); pointer("pointerup", to);
    },
  };
}

test("slepen volgt PGN-zetten, commentaar, engine en de actuele stellingslink", () => {
  const v = viewer();
  const root = v.api.state.games[0].root;
  const e4 = root.children[0];
  v.drag("e2", "e4");
  assert.equal(v.api.state.index, 1);
  assert.equal(v.api.state.history[1], e4);
  assert.deepEqual(v.nodes.get("[data-pgn-comment]").children, ["Uitleg bij e4."]);
  assert.equal(root.children.length, 1);
  assert.equal(v.engineFen(), e4.fen);
  assert.equal(v.nodes.get("[data-pgn-progress]").textContent, "1 / 3");
  v.drag("e7", "e5");
  v.drag("g1", "f3");
  assert.equal(v.api.state.index, 3);
  const position = v.context.RepertoirePosition.parse(v.api.state.viewEntry.url);
  assert.equal(position.moves.join(" "), "e4 e5 Nf3");
  assert.ok(v.api.questionText("Waarom?").includes(v.api.state.analysisChess.fen()));
});

test("een bestaande zijvariant wordt gevolgd en behoudt haar vervolgzetten", () => {
  const v = viewer();
  v.drag("e2", "e4");
  v.drag("c7", "c5");
  assert.equal(v.api.state.history[2].san, "c5");
  assert.equal(v.api.state.history[3].san, "Nf3");
  assert.equal(v.api.state.history[1].children.length, 2);
  v.api.goToMove(1);
  v.drag("e7", "e5");
  assert.equal(v.api.state.history[2].san, "e5");
});

test("afwijkingen blijven als eigen variant bestaan bij teruggaan en wisselen van partij", () => {
  const v = viewer('[Event "Eerste"]\n\n1. e4 e5 *\n\n[Event "Tweede"]\n\n1. c4 *');
  const mainline = v.api.state.history[1];
  v.drag("d2", "d4");
  v.drag("d7", "d5");
  assert.equal(v.api.state.index, 2);
  assert.equal(v.api.currentPosition().moves.join(" "), "d4 d5");
  assert.match(v.api.questionText("Controleer mijn variant"), /Variant — 1\.d4 1\.\.\.d5/);
  const ownLine = v.api.state.history.slice();
  assert.ok(ownLine[1].isAnalysis);
  v.api.goToMove(0);
  const choices = v.nodes.get("[data-pgn-branches]").children[1].children;
  assert.equal(choices[1].textContent, "1.d4 · Eigen variant");
  v.api.chooseContinuation(0);
  assert.equal(v.api.state.history[1], mainline);
  v.api.goToMove(0);
  v.drag("d2", "d4");
  assert.equal(v.api.state.history[1], ownLine[1]);
  assert.equal(v.api.state.history[2], ownLine[2]);
  assert.equal(ownLine[0].children.length, 2);
  v.api.setActiveGame(1);
  v.api.setActiveGame(0);
  v.api.chooseContinuation(1);
  v.api.goToMove(2);
  assert.equal(v.api.state.analysisChess.fen(), ownLine[2].fen);
});

test("tikken werkt met zwart onder en een variant kan weer eigen zijvarianten krijgen", () => {
  const v = viewer();
  v.api.state.orientation = "black";
  v.tap("e2", "e4");
  v.tap("e7", "e5");
  v.tap("b1", "c3");
  assert.equal(v.api.state.index, 3);
  assert.equal(v.api.state.history[3].san, "Nc3");
  v.tap("g8", "f6");
  v.api.goToMove(3);
  v.tap("b8", "c6");
  assert.equal(v.api.state.history[3].children.length, 2);
  assert.equal(v.api.state.history[4].san, "Nc6");
});

test("illegale zetten veranderen de boom niet; promoties worden als verschillende zetten bewaard", () => {
  const v = viewer('[Event "Promotie"]\n[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/7K w - - 0 42"]\n\n42. a8=N *');
  const root = v.api.state.history[0];
  assert.equal(v.api.playBoardMove({ from: "a7", to: "a5" }), false);
  assert.equal(v.api.state.index, 0);
  assert.equal(root.children.length, 1);
  v.drag("a7", "a8");
  assert.equal(root.children.length, 2);
  assert.equal(v.api.state.history[1].san, "a8=Q+");
  assert.equal(v.api.state.history[1].label, "42.a8=Q+");
  v.api.goToMove(0);
  assert.equal(v.api.playBoardMove({ from: "a7", to: "a8", promotion: "n" }), true);
  assert.equal(v.api.state.history[1], root.children[0]);
  assert.equal(root.children.length, 2);
});

test("nieuw commentaar gaat met stelling en volledige eigen variant naar de inbox", async () => {
  const v = viewer();
  const calls = [];
  v.context.PgnViewer.saveQuestionToOneDrive = async (...args) => {
    calls.push(args); return args[0] + "/" + args[1];
  };
  v.drag("d2", "d4");
  assert.equal(v.nodes.get("[data-pgn-comment-action]").textContent, "Commentaar toevoegen");
  assert.equal(v.nodes.get("[data-save-comment]").disabled, true);
  const field = v.nodes.get("[data-pgn-comment-edit]");
  field.emit("input", { target: { value: "Mijn plan is e4 voorbereiden.\nTweede alinea." } });
  await v.nodes.get("[data-save-comment]").emit("click");
  assert.equal(calls.length, 1);
  const [folder, name, text] = calls[0];
  assert.equal(folder, "00-Inbox/Vragen");
  assert.match(name, /^Commentaar-.*\.md$/);
  assert.match(text, /Variant — 1\.d4/);
  assert.ok(text.includes(v.api.state.analysisChess.fen()));
  assert.match(text, /## Bestaand commentaar\n\n\(geen\)/);
  assert.match(text, /## Nieuw commentaar\n\nMijn plan is e4 voorbereiden\.\nTweede alinea\./);
  assert.equal(v.nodes.get("[data-save-comment]").disabled, true);
  assert.equal(v.api.state.history[1].comment, "");
  await v.nodes.get("[data-save-comment]").emit("click");
  assert.equal(calls.length, 1);
});

test("bestaand commentaar wordt vooringevuld; concepten en verzendstatus blijven per stelling behouden", async () => {
  const v = viewer();
  const calls = [];
  v.context.PgnViewer.saveQuestionToOneDrive = async (...args) => {
    calls.push(args); return args[0] + "/" + args[1];
  };
  v.drag("e2", "e4");
  const field = v.nodes.get("[data-pgn-comment-edit]");
  const save = v.nodes.get("[data-save-comment]");
  assert.equal(v.nodes.get("[data-pgn-comment-action]").textContent, "Commentaar bijwerken");
  assert.equal(field.value, "Uitleg bij e4.");
  assert.equal(save.disabled, true);
  field.emit("input", { target: { value: "Aangepaste uitleg." } });
  v.api.goToMove(0);
  assert.equal(field.value, "");
  v.api.goToMove(1);
  assert.equal(field.value, "Aangepaste uitleg.");
  await save.emit("click");
  assert.match(calls[0][2], /Actie — Commentaar bijwerken/);
  assert.match(calls[0][2], /## Bestaand commentaar\n\nUitleg bij e4\./);
  assert.match(calls[0][2], /## Nieuw commentaar\n\nAangepaste uitleg\./);
  assert.equal(v.api.state.history[1].comment, "Uitleg bij e4.");
  v.api.goToMove(0);
  v.api.goToMove(1);
  assert.match(v.nodes.get("[data-pgn-comment-status]").textContent, /Verzonden naar/);
  field.emit("input", { target: { value: "Nog betere uitleg." } });
  await save.emit("click");
  assert.notEqual(calls[0][1], calls[1][1]);
  assert.ok(calls[1][2].includes("Vervangt inboxverzoek — " + calls[0][0] + "/" + calls[0][1]));
});

test("een mislukte verzending kan zonder duplicaat worden herhaald en overschrijft een andere stelling niet", async () => {
  const v = viewer();
  const calls = [];
  const field = v.nodes.get("[data-pgn-comment-edit]");
  const save = v.nodes.get("[data-save-comment]");
  field.emit("input", { target: { value: "Uitleg bij de start." } });
  v.context.PgnViewer.saveQuestionToOneDrive = async (...args) => {
    calls.push(args); throw new Error("Verbinding verbroken");
  };
  await save.emit("click");
  assert.match(v.nodes.get("[data-pgn-comment-status]").textContent, /Verbinding verbroken/);
  assert.equal(save.disabled, false);
  let complete;
  v.context.PgnViewer.saveQuestionToOneDrive = (...args) => {
    calls.push(args); return new Promise(resolve => { complete = resolve; });
  };
  const pending = save.emit("click");
  v.api.goToMove(1);
  complete("00-Inbox/Vragen/" + calls[1][1]);
  await pending;
  assert.equal(calls[0][1], calls[1][1]);
  assert.equal(calls[0][2], calls[1][2]);
  assert.equal(field.value, "Uitleg bij e4.");
  assert.equal(v.nodes.get("[data-pgn-comment-status]").textContent, "");
  v.api.goToMove(0);
  assert.match(v.nodes.get("[data-pgn-comment-status]").textContent, /Verzonden naar/);
});

test("een lege partijanalyse bewaart alle eigen vertakkingen en commentaren in één inbox-PGN", async () => {
  const v = viewer();
  v.nodes.get("[data-analysis-title]").value = "Mijn nieuwe partij";
  v.nodes.get("[data-analysis-empty]").emit("click");
  assert.equal(v.api.state.title, "Mijn nieuwe partij");
  assert.equal(v.api.state.history.length, 1);
  assert.equal(v.nodes.get("[data-analysis-save]").hidden, false);
  v.drag("e2", "e4");
  v.drag("e7", "e5");
  v.api.goToMove(1);
  v.drag("c7", "c5");
  v.nodes.get("[data-pgn-comment-edit]").emit("input", { target: { value: "Mijn opmerking bij het Siciliaans." } });
  v.nodes.get("[data-analysis-notes]").emit("input", { target: { value: "Waar kan ik mijn ontwikkeling verbeteren?" } });
  const calls = [];
  v.context.PgnViewer.saveQuestionToOneDrive = async (...args) => { calls.push(args); return args[0] + "/" + args[1]; };
  await v.nodes.get("[data-analysis-send]").emit("click");
  assert.equal(calls.length, 1);
  const [folder, name, pgn] = calls[0];
  assert.equal(folder, "00-Inbox/Partijen");
  assert.match(name, /^Analyse-.*\.pgn$/);
  assert.match(pgn, /\[Event "Mijn nieuwe partij"\]/);
  assert.match(pgn, /Analyseverzoek: Waar kan ik mijn ontwikkeling verbeteren\?/);
  assert.match(pgn, /1\.e4 1\.\.\.e5 \( 1\.\.\.c5 \{ Mijn opmerking bij het Siciliaans\. \} \)/);
  assert.match(pgn, /\[AnalysisRequest "Partijanalyse gevraagd"\]/);
  assert.equal(v.nodes.get("[data-analysis-send]").disabled, true);
  await v.nodes.get("[data-analysis-send]").emit("click");
  assert.equal(calls.length, 1);
  v.drag("g1", "f3");
  assert.equal(v.nodes.get("[data-analysis-send]").disabled, false);
});

test("PGN plakken behoudt headers, broncommentaar, NAGs en geneste varianten", async () => {
  const v = viewer();
  const input = '[Event "Bestaande partij"]\n[White "Speler"]\n[Result "1-0"]\n\n{ [%chapter 1.1] Bron } 1. d4 $1 { [%eval 0.3] Centrum. } d5 (1... Nf6 2. c4 (2. Nf3)) 2. c4 1-0';
  v.nodes.get("[data-analysis-pgn]").value = input;
  v.nodes.get("[data-analysis-open]").emit("click");
  assert.equal(v.api.state.title, "Bestaande partij");
  let saved;
  v.context.PgnViewer.saveQuestionToOneDrive = async (folder, name, text) => { saved = text; return folder + "/" + name; };
  await v.nodes.get("[data-analysis-send]").emit("click");
  assert.match(saved, /\[White "Speler"\]/);
  assert.match(saved, /\[Result "1-0"\]/);
  assert.match(saved, /\[%chapter 1\.1\]/);
  assert.match(saved, /1\.d4 \$1 \{\s*\[%eval 0\.3\] Centrum\./);
  assert.match(saved, /\( 1\.\.\.Nf6 2\.c4 \( 2\.Nf3 \) \)/);
  assert.match(saved, /1-0\s*$/);
  assert.equal(v.api.state.games[0].root.errors.length, 0);
});

test("nieuwe partijanalyse weigert illegale zetten in een zijvariant en kan een PGN-bestand inlezen", async () => {
  const v = viewer();
  v.nodes.get("[data-analysis-pgn]").value = '[Event "Fout"]\n\n1. e4 (1. e5) e5 *';
  v.nodes.get("[data-analysis-open]").emit("click");
  assert.equal(v.api.state.newAnalysis, null);
  assert.match(v.nodes.get("[data-analysis-start-status]").textContent, /geldige PGN/);
  await v.nodes.get("[data-analysis-file]").emit("change", { target: { files: [{ text: async () => '[Event "Bestand"]\n\n1. c4 *' }] } });
  v.nodes.get("[data-analysis-open]").emit("click");
  assert.equal(v.api.state.title, "Bestand");
  assert.equal(v.api.state.history[1].san, "c4");
});

test("analyse-opslag kan na een fout worden herhaald en houdt een nieuw geopende analyse bruikbaar", async () => {
  const v = viewer();
  const calls = [];
  const start = () => v.nodes.get("[data-analysis-empty]").emit("click");
  const send = () => v.nodes.get("[data-analysis-send]").emit("click");
  start();
  v.context.PgnViewer.saveQuestionToOneDrive = async (...args) => { calls.push(args); throw new Error("Geen verbinding"); };
  await send();
  assert.match(v.nodes.get("[data-analysis-save-status]").textContent, /Geen verbinding/);
  assert.equal(v.nodes.get("[data-analysis-send]").disabled, false);
  let complete;
  v.context.PgnViewer.saveQuestionToOneDrive = (...args) => { calls.push(args); return new Promise(resolve => { complete = resolve; }); };
  const pending = send();
  assert.equal(calls[0][1], calls[1][1]);
  start();
  assert.equal(v.nodes.get("[data-analysis-send]").disabled, true);
  complete("00-Inbox/Partijen/" + calls[1][1]);
  await pending;
  assert.equal(v.nodes.get("[data-analysis-send]").disabled, false);
  assert.equal(v.nodes.get("[data-analysis-save-status]").textContent, "");
});

test("een enginezet volgt de gekozen variant tot die zet en bewaart de overige vervolgzetten", () => {
  const v = viewer();
  const root = v.api.state.history[0];
  const e4 = root.children[0];
  const c5 = e4.children[1];
  const pv = ["e2e4", "c7c5", "g1f3", "b8c6"];
  assert.equal(v.context.PgnViewer.playEngineLine(root.fen, pv, 2), true);
  assert.equal(v.api.state.index, 2);
  assert.equal(v.api.state.history[1], e4);
  assert.equal(v.api.state.history[2], c5);
  assert.equal(v.api.state.history[4].san, "Nc6");
  assert.equal(e4.children[0].san, "e5");
  assert.equal(e4.children.length, 2);
  assert.equal(v.api.currentPosition().moves.join(" "), "e4 c5");
  v.api.goToMove(0);
  assert.equal(v.context.PgnViewer.playEngineLine(root.fen, pv, 3), true);
  assert.equal(v.api.state.index, 3);
  assert.equal(e4.children.length, 2);
});

test("oude of illegale engineregels veranderen de stelling en varianten niet", () => {
  const v = viewer();
  const root = v.api.state.history[0];
  assert.equal(v.context.PgnViewer.playEngineLine(root.fen, ["d2d4", "e7e5", "g1g5"], 1), false);
  assert.equal(root.children.length, 1);
  assert.equal(v.api.state.index, 0);
  v.drag("e2", "e4");
  assert.equal(v.context.PgnViewer.playEngineLine(root.fen, ["d2d4"], 1), false);
  assert.equal(v.api.state.index, 1);
  assert.equal(v.context.PgnViewer.playEngineLine(v.api.state.analysisChess.fen(), ["e7e5"], 0), false);
});

test("een aangeklikte enginevariant bewaart onderpromoties en gaat mee in een nieuwe partijanalyse", async () => {
  const v = viewer();
  v.nodes.get("[data-analysis-pgn]").value = '[Event "Promotie"]\n[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/7K w - - 0 42"]\n\n42. a8=Q+ *';
  v.nodes.get("[data-analysis-open]").emit("click");
  const fen = v.api.state.analysisChess.fen();
  assert.equal(v.context.PgnViewer.playEngineLine(fen, ["a7a8n", "h8g7"], 1), true);
  assert.equal(v.api.state.history[1].san, "a8=N");
  assert.equal(v.api.state.history[2].san, "Kg7");
  let exported;
  v.context.PgnViewer.saveQuestionToOneDrive = async (folder, name, text) => { exported = text; return folder + "/" + name; };
  await v.nodes.get("[data-analysis-send]").emit("click");
  assert.match(exported, /42\.a8=Q\+ \( 42\.a8=N 42\.\.\.Kg7 \)/);
});

const bookPgn = '[Event "Boektest"]\n[Source "Marin, hoofdstuk 12"]\n\n1. e4 { Zie [Boekhoofdstuk](01-notities.md). Uitleg bij deze zet. } e5 (1... c5 2. Nf3) *';

async function positionPreview() {
  const v = viewer(bookPgn);
  v.drag("e2", "e4");
  const position = { ...v.api.currentPosition(), orientation: "black" };
  v.context.location.href = v.context.RepertoirePosition.url(v.context.location.href, position);
  await v.api.tryLoadFromQuery();
  assert.ok(v.api.state.preview);
  assert.equal(v.api.state.history[1].comment, "");
  return v;
}

test("herladen herstelt boekverwijzing, tekst en zijvarianten zodra OneDrive beschikbaar is", async () => {
  const v = await positionPreview();
  let calls = 0;
  v.context.PgnViewer.positionSources.onedrive = async path => {
    calls++;
    assert.equal(path, "Test/02-repertoire.pgn");
    return bookPgn;
  };
  assert.equal(await v.context.PgnViewer.restorePositionSource("onedrive"), true);
  assert.equal(calls, 1);
  assert.equal(v.api.state.preview, undefined);
  assert.equal(v.api.state.index, 1);
  assert.equal(v.api.state.orientation, "black");
  assert.equal(v.api.state.games[0].headers.Source, "Marin, hoofdstuk 12");
  assert.equal(v.api.state.history[1].children.length, 2);
  const content = v.nodes.get("[data-pgn-comment]").children;
  assert.ok(content.some(child => child.textContent === "Boekhoofdstuk" && child.href === "01-notities.md"));
  assert.match(content.filter(child => typeof child === "string").join(""), /Uitleg bij deze zet/);
  assert.equal(v.nodes.get("[data-pgn-comment]").dataset.documentPath, "Test/02-repertoire.pgn");
  assert.equal(v.api.state.viewEntry.replace, true);
  assert.equal(await v.context.PgnViewer.restorePositionSource("onedrive"), false);
  assert.equal(calls, 1);
});

test("een al beschikbare bron wordt automatisch hersteld en gelijktijdige verzoeken worden gebundeld", async () => {
  const v = await positionPreview();
  let complete, calls = 0;
  v.context.PgnViewer.positionSources.onedrive = () => {
    calls++;
    return new Promise(resolve => { complete = resolve; });
  };
  await v.api.tryLoadFromQuery();
  const first = v.context.PgnViewer.restorePositionSource("onedrive");
  const second = v.context.PgnViewer.restorePositionSource("onedrive");
  assert.equal(first, second);
  assert.equal(calls, 1);
  complete(bookPgn);
  assert.equal(await first, true);
  assert.match(v.api.state.history[1].comment, /Boekhoofdstuk/);
});

test("een onbereikbare bron laat de stelling bruikbaar en kan later opnieuw worden opgehaald", async () => {
  const v = await positionPreview();
  const fen = v.api.state.analysisChess.fen();
  v.context.PgnViewer.positionSources.onedrive = async () => { throw new Error("Meld je aan bij OneDrive."); };
  assert.equal(await v.context.PgnViewer.restorePositionSource("zip"), false);
  assert.equal(await v.context.PgnViewer.restorePositionSource("onedrive"), false);
  assert.ok(v.api.state.preview);
  assert.equal(v.api.state.analysisChess.fen(), fen);
  assert.match(v.nodes.get("[data-position-status]").textContent, /Meld je aan/);
  v.context.PgnViewer.positionSources.onedrive = async () => bookPgn;
  assert.equal(await v.context.PgnViewer.restorePositionSource("onedrive"), true);
  assert.equal(v.api.state.analysisChess.fen(), fen);
});

test("een vertraagde bronrespons overschrijft geen inmiddels geopende andere partij", async () => {
  const v = await positionPreview();
  let complete;
  v.context.PgnViewer.positionSources.onedrive = () => new Promise(resolve => { complete = resolve; });
  const pending = v.context.PgnViewer.restorePositionSource("onedrive");
  v.context.PgnViewer.open('[Event "Andere partij"]\n\n1. d4 *', "Ander bestand");
  complete(bookPgn);
  assert.equal(await pending, false);
  assert.equal(v.api.state.title, "Andere partij");
  assert.equal(v.api.state.history[1].san, "d4");
});

test("een gewijzigde bron zonder de gedeelde variant vervangt de geopende stelling niet", async () => {
  const v = await positionPreview();
  const fen = v.api.state.analysisChess.fen();
  v.context.PgnViewer.positionSources.onedrive = async () => '[Event "Boektest"]\n\n1. d4 *';
  assert.equal(await v.context.PgnViewer.restorePositionSource("onedrive"), false);
  assert.ok(v.api.state.preview);
  assert.equal(v.api.state.analysisChess.fen(), fen);
  assert.match(v.nodes.get("[data-position-status]").textContent, /niet teruggevonden/);
});
