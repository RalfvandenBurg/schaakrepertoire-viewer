(function () {
  const PIECES = {
    p: ["pawn", "black"],
    r: ["rook", "black"],
    n: ["knight", "black"],
    b: ["bishop", "black"],
    q: ["queen", "black"],
    k: ["king", "black"],
    P: ["pawn", "white"],
    R: ["rook", "white"],
    N: ["knight", "white"],
    B: ["bishop", "white"],
    Q: ["queen", "white"],
    K: ["king", "white"]
  };

  const updateEnginePosition = window.createPgnAnalysis();
  const positionLink = window.RepertoirePosition;
  const positionSources = {};
  const positionRestores = new WeakMap();
  const inboxFolderKey = "repertoire.onedrive.questionFolder";
  let savingQuestion = false;
  let savingComment = false;
  let savingAnalysis = false;

  let state = {
    orientation: "white",
    sourceOrientation: "white",
    pgnText: "",
    games: [],
    chapterTargets: new Map(),
    chapterMarkdown: "",
    gameIndex: 0,
    history: [],
    index: 0,
    title: "Geen partij geladen",
    analysisChess: null,
    selectedSquare: null,
    legalMoves: [],
    lastMove: null,
    drag: null
  };

  function splitPgnText(pgnText) {
    const normalized = String(pgnText || "").replace(/\r\n/g, "\n").trim();

    if (!normalized) {
      return [];
    }

    const chunks = normalized.split(/(?=^\[Event\s+"[^"]*"\]\s*$)/gm).filter(Boolean);

    if (!chunks.length) {
      return [normalized];
    }

    return chunks.map(function (chunk) {
      return chunk.trim();
    }).filter(Boolean);
  }

  function decodeBase64Unicode(value) {
    const binary = window.atob(value);
    const bytes = Uint8Array.from(binary, function (char) {
      return char.charCodeAt(0);
    });

    return new TextDecoder().decode(bytes);
  }

  function extractHeaders(pgnText) {
    const headers = {};
    const regex = /^\[([^\s]+)\s+"(.*)"\]\s*$/gm;
    let match = regex.exec(pgnText);

    while (match) {
      headers[match[1]] = match[2];
      match = regex.exec(pgnText);
    }

    return headers;
  }

  function extractMovetext(pgnText) {
    return String(pgnText || "")
      .replace(/^\[[^\n]*\]\s*$/gm, "")
      .trim();
  }

  function cleanComment(text) {
    return text
      .replace(/\[%[^\]]*\]/g, "")
      .split(/\r?\n\s*\r?\n/)
      .map(function (paragraph) { return paragraph.replace(/\s+/g, " ").trim(); })
      .filter(Boolean)
      .join("\n\n");
  }

  function buildMoveTree(movetext, startFen) {
    const replay = new window.Chess();

    if (startFen && !replay.load(startFen)) {
      return null;
    }

    const root = { fen: replay.fen(), label: "Startstelling", comment: "", children: [], parent: null, errors: [] };
    const variations = [];
    let current = root;
    let pendingComment = "";
    let pendingChapters = [];
    let pendingRawComments = [];
    let skip = false;
    const tokens = movetext.match(/\{[^}]*\}|;[^\r\n]*|^%[^\r\n]*|[()]|\$\d+|[^\s{}();$]+/gm) || [];

    for (const token of tokens) {
      if (token === "(") {
        variations.push({ current, pendingComment, pendingChapters, pendingRawComments, skip });
        if (!skip && current.parent) {
          current = current.parent;
          replay.load(current.fen);
        }
        pendingComment = "";
        pendingChapters = [];
        pendingRawComments = [];
        continue;
      }

      if (token === ")") {
        const previous = variations.pop();
        if (previous) {
          ({ current, pendingComment, pendingChapters, pendingRawComments, skip } = previous);
          replay.load(current.fen);
        } else root.errors.push(")");
        continue;
      }

      if (skip || token.startsWith("%")) {
        continue;
      }
      if (token.startsWith("$")) {
        (current.nags ||= []).push(Number(token.slice(1)));
        continue;
      }

      if (token.startsWith("{") || token.startsWith(";")) {
        const chapters = Array.from(token.matchAll(/\[%chapter\s+(\d+\.\d+)\]/g), function (match) {
          return match[1];
        });
        const raw = token.startsWith("{") ? token.slice(1, -1) : token.slice(1);
        const text = cleanComment(raw);
        const variation = variations[variations.length - 1];
        if (variation && current === variation.current.parent) {
          pendingComment = [pendingComment, text].filter(Boolean).join("\n\n");
          pendingChapters.push(...chapters);
          pendingRawComments.push(raw);
        } else {
          (current.rawComments ||= []).push(raw);
          current.comment = [current.comment, text].filter(Boolean).join("\n\n");
          if (chapters.length) {
            current.chapters = (current.chapters || []).concat(chapters);
          }
        }
        continue;
      }

      const san = token.replace(/^\d+\.+/, "").replace(/^\.{1,3}$/, "");
      if (!san || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(san)) {
        continue;
      }

      const moveNumber = current.fen.split(" ")[5];
      const move = replay.move(san, { sloppy: true });
      if (!move) {
        root.errors.push(san);
        skip = true;
        continue;
      }

      const node = {
        fen: replay.fen(),
        san: move.san,
        move,
        label: `${moveNumber}${move.color === "w" ? "." : "..."}${move.san}`,
        comment: pendingComment,
        rawComments: pendingRawComments,
        children: [],
        parent: current
      };
      if (pendingChapters.length) {
        node.chapters = pendingChapters;
      }
      current.children.push(node);
      current = node;
      pendingComment = "";
      pendingChapters = [];
      pendingRawComments = [];
    }

    if (variations.length) root.errors.push("(");
    return root;
  }

  function extendLine(prefix, next) {
    const line = prefix.slice();
    while (next) {
      line.push(next);
      next = next.children[0];
    }
    return line;
  }

  function goToMove(index) {
    state.index = Math.min(Math.max(0, index), Math.max(0, state.history.length - 1));
    ensureAnalysisState();
    renderState();
    updatePositionUrl();
  }

  function chooseContinuation(choice) {
    const current = state.history[state.index];
    const next = current?.children[choice];
    if (!next) {
      return;
    }

    if (state.history[state.index + 1] !== next) {
      state.history = extendLine(state.history.slice(0, state.index + 1), next);
    }
    goToMove(state.index + 1);
  }

  function playBoardMove(input) {
    const current = state.history[state.index];
    if (!current || !state.analysisChess) return false;

    const move = state.analysisChess.move(input);
    if (!move) return false;

    let choice = current.children.findIndex(node =>
      node.move.from === move.from && node.move.to === move.to &&
      node.move.promotion === move.promotion);
    if (choice < 0) {
      const moveNumber = current.fen.split(" ")[5];
      choice = current.children.length;
      current.children.push({
        fen: state.analysisChess.fen(),
        san: move.san,
        move,
        label: `${moveNumber}${move.color === "w" ? "." : "..."}${move.san}`,
        comment: "",
        children: [],
        parent: current,
        isAnalysis: true
      });
    }

    chooseContinuation(choice);
    return true;
  }

  function playEngineLine(startFen, moves, ply) {
    if (!state.analysisChess || state.analysisChess.fen() !== startFen ||
        !Array.isArray(moves) || !Number.isInteger(ply) || ply < 1 || ply > moves.length) return false;
    const replay = new window.Chess();
    if (!replay.load(startFen)) return false;
    const validated = [];
    for (const uci of moves) {
      if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return false;
      const move = replay.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (!move) return false;
      validated.push({ move, fen: replay.fen() });
    }
    const prefix = state.history.slice(0, state.index + 1);
    const line = [];
    let current = prefix.at(-1);
    for (const { move, fen } of validated) {
      let next = current.children.find(node => node.move.from === move.from &&
        node.move.to === move.to && node.move.promotion === move.promotion);
      if (!next) {
        next = {
          fen, move, san: move.san,
          label: `${current.fen.split(" ")[5]}${move.color === "w" ? "." : "..."}${move.san}`,
          comment: "", children: [], parent: current, isAnalysis: true
        };
        current.children.push(next);
      }
      line.push(next);
      current = next;
    }
    state.history = extendLine(prefix.concat(line.slice(0, -1)), line.at(-1));
    goToMove(prefix.length - 1 + ply);
    return true;
  }

  function squareToCoords(square, orientation) {
    const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const fileIndex = files.indexOf(square[0]);
    const rankIndex = 8 - Number(square[1]);

    return {
      file: orientation === "black" ? 7 - fileIndex : fileIndex,
      rank: orientation === "black" ? 7 - rankIndex : rankIndex
    };
  }

  function indicesToSquare(fileIndex, rankIndex, orientation) {
    const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const boardFile = orientation === "black" ? 7 - fileIndex : fileIndex;
    const boardRank = orientation === "black" ? 7 - rankIndex : rankIndex;

    return `${files[boardFile]}${8 - boardRank}`;
  }

  function createOverlaySquare(className, squareName, orientation) {
    const coords = squareToCoords(squareName, orientation);
    const square = document.createElement("square");

    square.className = className;
    square.style.transform = `translate(${coords.file * 100}%, ${coords.rank * 100}%)`;
    return square;
  }

  function createPieceElement(pieceData, transformValue, extraClassName) {
    const piece = document.createElement("piece");

    piece.className = `${pieceData[0]} ${pieceData[1]}${extraClassName ? ` ${extraClassName}` : ""}`;
    piece.style.transform = transformValue;
    return piece;
  }

  function createDraggingPiece(boardElement) {
    if (!state.drag) {
      return null;
    }

    const boardRect = boardElement.getBoundingClientRect();
    const squareSize = boardRect.width / 8;
    const offsetX = state.drag.clientX - boardRect.left - squareSize / 2;
    const offsetY = state.drag.clientY - boardRect.top - squareSize / 2;

    return createPieceElement(state.drag.pieceData, `translate(${offsetX}px, ${offsetY}px)`, "dragging");
  }

  function getSquareFromPointer(boardElement, clientX, clientY) {
    const boardRect = boardElement.getBoundingClientRect();

    if (!boardRect.width || !boardRect.height) {
      return null;
    }

    const x = Math.min(Math.max(clientX - boardRect.left, 0), boardRect.width - 1);
    const y = Math.min(Math.max(clientY - boardRect.top, 0), boardRect.height - 1);
    const fileIndex = Math.floor((x / boardRect.width) * 8);
    const rankIndex = Math.floor((y / boardRect.height) * 8);

    return indicesToSquare(fileIndex, rankIndex, state.orientation);
  }

  function ensureAnalysisState() {
    const current = state.history[state.index];

    if (!current) {
      state.analysisChess = null;
      return null;
    }

    const chess = new window.Chess();

    if (!chess.load(current.fen)) {
      state.analysisChess = null;
      return null;
    }

    state.analysisChess = chess;
    state.selectedSquare = null;
    state.legalMoves = [];
    state.lastMove = current.move || null;
    state.drag = null;
    return chess;
  }

  function updateBoardStatus() {
    const status = document.querySelector("[data-pgn-board-status]");
    const chess = state.analysisChess;
    const turn = chess.turn() === "w" ? "Wit" : "Zwart";
    const current = state.history[state.index];
    const move = state.lastMove === current?.move ? current.label : state.lastMove?.san;
    let position = `${turn} aan zet.`;

    if (chess.in_checkmate()) position = `${turn} staat mat.`;
    else if (chess.in_draw()) position = "Remisestelling.";
    else if (chess.in_check()) position = `${turn} staat schaak.`;

    status.textContent = move ? `${move}. ${position}` : position;
  }

  function renderFenBoard(boardElement, fen, orientation) {
    const placement = fen.split(" ")[0];
    const rows = placement.split("/");
    const files = orientation === "black" ? ["h", "g", "f", "e", "d", "c", "b", "a"] : ["a", "b", "c", "d", "e", "f", "g", "h"];
    const boardLayer = boardElement.querySelector("cg-board");
    const ranks = boardElement.querySelector("coords.ranks");
    const fileCoords = boardElement.querySelector("coords.files");

    if (!boardLayer) {
      return;
    }

    boardLayer.innerHTML = "";
    boardElement.classList.toggle("orientation-white", orientation === "white");
    boardElement.classList.toggle("orientation-black", orientation === "black");
  boardElement.classList.add("board-interactive");

    if (ranks) {
      ranks.innerHTML = "";
      const rankValues = orientation === "black" ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];

      for (const rank of rankValues) {
        const coord = document.createElement("coord");
        coord.textContent = String(rank);
        ranks.appendChild(coord);
      }
    }

    if (fileCoords) {
      fileCoords.innerHTML = "";
      files.forEach(function (file) {
        const coord = document.createElement("coord");
        coord.textContent = file;
        fileCoords.appendChild(coord);
      });
    }

    if (state.lastMove) {
      boardLayer.appendChild(createOverlaySquare("last-move last-move-from", state.lastMove.from, orientation));
      boardLayer.appendChild(createOverlaySquare("last-move last-move-to", state.lastMove.to, orientation));
    }

    if (state.selectedSquare) {
      boardLayer.appendChild(createOverlaySquare("selected", state.selectedSquare, orientation));
    }

    state.legalMoves.forEach(function (move) {
      const className = move.captured ? "move-dest oc" : "move-dest";
      boardLayer.appendChild(createOverlaySquare(className, move.to, orientation));
    });

    if (state.analysisChess && state.analysisChess.in_check()) {
      const checkColor = state.analysisChess.turn();
      let kingSquare = null;

      for (const squareName of state.analysisChess.SQUARES) {
        const piece = state.analysisChess.get(squareName);

        if (piece && piece.type === "k" && piece.color === checkColor) {
          kingSquare = squareName;
          break;
        }
      }

      if (kingSquare) {
        boardLayer.appendChild(createOverlaySquare("check", kingSquare, orientation));
      }
    }

    rows.forEach(function (row, rowIndex) {
      let fileIndex = 0;

      row.split("").forEach(function (char) {
        if (/\d/.test(char)) {
          fileIndex += Number(char);
          return;
        }

        const pieceData = PIECES[char];
        const squareName = `${["a", "b", "c", "d", "e", "f", "g", "h"][fileIndex]}${8 - rowIndex}`;

        if (!pieceData) {
          fileIndex += 1;
          return;
        }

        if (state.drag && state.drag.from === squareName) {
          fileIndex += 1;
          return;
        }

        const renderFileIndex = orientation === "black" ? 7 - fileIndex : fileIndex;
        const renderRowIndex = orientation === "black" ? 7 - rowIndex : rowIndex;

        const piece = createPieceElement(pieceData, `translate(${renderFileIndex * 100}%, ${renderRowIndex * 100}%)`);
        boardLayer.appendChild(piece);
        fileIndex += 1;
      });
    });

    const draggingPiece = createDraggingPiece(boardElement);

    if (draggingPiece) {
      boardLayer.appendChild(draggingPiece);
    }

    updateBoardStatus();
  }

  function parsePgn(pgnText) {
    const headers = extractHeaders(pgnText);
    const root = buildMoveTree(extractMovetext(pgnText), headers.FEN || headers.Fen);
    if (!root || (!root.children.length && !headers.FEN && !headers.Fen)) {
      return null;
    }

    return {
      headers,
      root,
      title: headers.AnalysisTitle || (headers.Event && headers.Event !== "?" ? headers.Event : "") ||
        [headers.White, headers.Black].filter(Boolean).join(" - ") || "PGN-partij"
    };
  }

  function updateMoveList() {
    const container = document.querySelector("[data-pgn-move-list]");

    if (!container) {
      return;
    }

    container.innerHTML = "";

    if (state.history.length <= 1) {
      return;
    }

    const fragment = document.createDocumentFragment();

    for (let moveIndex = 1; moveIndex < state.history.length; moveIndex += 1) {
      const move = state.history[moveIndex];
      const button = document.createElement("button");

      button.type = "button";
      button.className = "pgn-move-button";
      button.dataset.moveIndex = String(moveIndex);
      button.textContent = move.label;

      if (move.comment) {
        button.classList.add("has-comment");
      }

      if (move.children.length > 1) {
        button.classList.add("has-branches");
        button.title = "Meerdere vervolgzetten";
      }

      if (moveIndex === state.index) {
        button.setAttribute("aria-current", "step");
        button.classList.add("is-active");
      }

      fragment.appendChild(button);
    }

    container.appendChild(fragment);
  }

  function setActiveGame(gameIndex, line) {
    const selectedGame = state.games[gameIndex];

    if (!selectedGame) {
      state.history = [];
      state.index = 0;
      state.title = "Geen partij geladen";
      state.gameIndex = 0;
      ensureAnalysisState();
      renderState();
      return;
    }

    state.gameIndex = gameIndex;
    state.pgnText = selectedGame.pgnText;
    state.history = line
      ? extendLine(line.slice(0, -1), line.at(-1))
      : extendLine([], selectedGame.root);
    state.title = selectedGame.title;
    goToMove(line ? line.length - 1 : 0);
  }

  function updateGameSelector() {
    const gameControl = document.querySelector("[data-pgn-game-control]");
    const gameSelect = document.querySelector("[data-pgn-game]");

    if (!gameControl || !gameSelect) {
      return;
    }

    gameSelect.innerHTML = "";

    if (state.games.length <= 1) {
      gameControl.hidden = true;
      return;
    }

    state.games.forEach(function (game, index) {
      const option = document.createElement("option");

      option.value = String(index);
      option.textContent = game.title;

      if (index === state.gameIndex) {
        option.selected = true;
      }

      gameSelect.appendChild(option);
    });

    gameControl.hidden = false;
  }

  function renderBranchControls() {
    const control = document.querySelector("[data-pgn-branches]");
    if (!control) {
      return;
    }

    const current = state.history[state.index];
    const choices = current?.children || [];
    control.hidden = choices.length < 2;
    control.replaceChildren();

    if (choices.length > 1) {
      const label = document.createElement("p");
      label.textContent = "Kies een vervolgzet";
      const buttons = document.createElement("div");
      buttons.className = "pgn-variation-choices";

      choices.forEach(function (entry, index) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "pgn-variation-button";
        button.dataset.branchChoice = String(index);
        button.textContent = entry.isAnalysis ? `${entry.label} · Eigen variant`
          : index === 0 ? `${entry.label} · Hoofdlijn` : entry.label;
        if (entry === state.history[state.index + 1]) {
          button.classList.add("is-selected");
        }
        buttons.appendChild(button);
      });

      control.append(label, buttons);
    }

    const lastFork = state.history.slice(0, state.index).findLastIndex(function (entry) {
      return entry.children.length > 1;
    });
    const mainLineFork = state.history.findIndex(function (entry, index) {
      const next = state.history[index + 1];
      return next && next !== entry.children[0];
    });

    for (const [action, disabled] of [
      ["fork", lastFork < 0],
      ["mainline", mainLineFork < 0],
      ["start", state.index === 0],
      ["prev", state.index === 0],
      ["next", state.index >= state.history.length - 1],
      ["end", state.index >= state.history.length - 1]
    ]) {
      const button = document.querySelector(`[data-nav="${action}"]`);
      if (button) {
        button.disabled = disabled;
        if (action === "fork") button.dataset.forkIndex = String(lastFork);
        if (action === "mainline") button.dataset.forkIndex = String(mainLineFork);
      }
    }
  }

  function indexChapters(games) {
    const targets = new Map();

    function remember(chapter, node, gameIndex) {
      if (!targets.has(chapter)) {
        targets.set(chapter, { node, gameIndex });
      }
    }

    games.forEach(function (game, gameIndex) {
      const chapter = game.headers.Event?.match(/^(\d+\.\d+)(?![\d.])/);
      if (chapter) {
        remember(chapter[1], game.root, gameIndex);
      }
    });

    games.forEach(function (game, gameIndex) {
      const remaining = [game.root];
      while (remaining.length) {
        const node = remaining.pop();
        for (const chapter of node.chapters || []) {
          remember(chapter, node, gameIndex);
        }
        remaining.push(...node.children);
      }
    });

    return targets;
  }

  function getChapterTextFragment(node, documentNumber) {
    const game = state.games[state.gameIndex];
    let chapter;
    for (let position = node; position && !chapter; position = position.parent) {
      chapter = position.chapters?.find(section => section.startsWith(`${documentNumber}.`));
    }
    const gameChapter = game?.headers.Event?.match(/^(\d+\.\d+)(?![\d.])/)?.[1];
    chapter ||= gameChapter?.startsWith(`${documentNumber}.`) ? gameChapter : null;
    return chapter ? `#hoofdstuk-${chapter}` : "";
  }

  function getChapterTextUrl(node, documentNumber) {
    const url = new URL("./index.html", window.location.href);
    const documentId = `hoofdstuk-${documentNumber}`;
    url.searchParams.set("document", documentId);
    if (state.chapterMarkdown && (state.chapterDocument || "hoofdstuk-10") === documentId) {
      url.searchParams.set("markdown", state.chapterMarkdown);
    }
    url.hash = getChapterTextFragment(node, documentNumber);
    return url.href;
  }

  function renderComment(container, node) {
    const comment = node?.comment || "";
    const fromRepertoire = container.dataset.oneDrive === "true" || container.dataset.archiveZip === "true";
    container.replaceChildren();
    container.hidden = !comment;
    let offset = 0;
    const references = /\[(?<label>[^\]\r\n]+)\]\((?<path>(?![a-z][a-z0-9+.-]*:|\/)[^)\r\n]+?\.(?:pgn|md|markdown)(?:#[^)\r\n]*)?)\)|(?:\.\.\/(?:Benoni|Hollands)\/)?03-hoofdstuk-(?<document>10|11)-vertaald\.md\b|(?<chapter>(?<![\p{L}\d.])\d+\.\d+(?![\p{L}\d]|\.\d))/giu;
    for (const match of comment.matchAll(references)) {
      const chapter = match.groups.chapter;
      if (chapter && !state.chapterTargets.has(chapter)) {
        continue;
      }

      container.append(comment.slice(offset, match.index));
      const link = document.createElement("a");
      link.textContent = match.groups.label || match[0];
      if (match.groups.path || (fromRepertoire && match.groups.document)) {
        const href = match.groups.path || match[0] + getChapterTextFragment(node, match.groups.document);
        link.setAttribute("href", href);
        link.dataset.documentLink = "true";
        link.title = "Open " + link.textContent;
      } else if (chapter) {
        link.href = `#hoofdstuk-${chapter}`;
        link.dataset.chapterLink = chapter;
        link.title = `Naar hoofdstuk ${chapter}`;
      } else {
        link.href = getChapterTextUrl(node, match.groups.document);
        link.target = "_blank";
        link.rel = "noopener";
        link.title = "Open de Nederlandse hoofdstuktekst";
      }
      container.appendChild(link);
      offset = match.index + match[0].length;
    }
    container.append(comment.slice(offset));
  }

  function openChapter(chapter) {
    const target = state.chapterTargets.get(chapter);
    if (!target) {
      return;
    }

    const prefix = [];
    for (let node = target.node.parent; node; node = node.parent) {
      prefix.push(node);
    }

    state.gameIndex = target.gameIndex;
    state.title = state.games[target.gameIndex].title;
    state.history = extendLine(prefix.reverse(), target.node);
    goToMove(prefix.length);
    updateGameSelector();
  }

  function renderState() {
    const board = document.querySelector("[data-pgn-board]");
    const title = document.querySelector("[data-pgn-title]");
    const progress = document.querySelector("[data-pgn-progress]");
    const commentBox = document.querySelector("[data-pgn-comment]");

    if (board && state.analysisChess) {
      renderFenBoard(board, state.analysisChess.fen(), state.orientation);
    }

    if (title) {
      title.textContent = state.title;
    }

    if (progress) {
      progress.textContent = `${state.index} / ${Math.max(state.history.length - 1, 0)}`;
    }

    if (commentBox) {
      renderComment(commentBox, state.history[state.index]);
    }

    updateEnginePosition(state.analysisChess?.fen() ?? null);
    renderBranchControls();
    updateMoveList();
  }

  function currentPosition() {
    const game = state.games[state.gameIndex];
    return {
      source: state.preview?.source ?? state.positionSource,
      path: state.preview?.path ?? state.positionPath,
      game: state.preview?.game ?? state.gameIndex,
      title: game.title,
      start: game.root.fen,
      moves: state.history.slice(1, state.index + 1).map(node => node.san),
      orientation: state.orientation,
    };
  }

  function activeDraft() {
    const position = currentPosition();
    const key = JSON.stringify([position.game, position.moves]);
    if (!state.questionDrafts.has(key)) state.questionDrafts.set(key, { text: "" });
    return state.questionDrafts.get(key);
  }

  function draftSaved(draft, folder) {
    return draft.attempt?.savedPath && draft.attempt.folder === folder &&
      draft.attempt.question === draft.text.trim();
  }

  function updateSaveButton() {
    const folder = document.querySelector("[data-position-folder]").value.trim();
    const draft = activeDraft();
    document.querySelector("[data-save-position]").disabled = savingQuestion ||
      !draft.text.trim() || !folder || Boolean(draftSaved(draft, folder));
  }

  function activeCommentDraft() {
    const draft = activeDraft();
    if (!draft.commentEdit) {
      const original = state.history[state.index].comment || "";
      draft.commentEdit = { original, text: original };
    }
    return draft.commentEdit;
  }

  function commentSaved(draft, folder) {
    return draft.attempt?.savedPath && draft.attempt.folder === folder &&
      draft.attempt.comment === draft.text.trim();
  }

  function updateCommentSaveButton() {
    const folder = document.querySelector("[data-position-folder]").value.trim();
    const draft = activeCommentDraft();
    document.querySelector("[data-save-comment]").disabled = savingComment || !folder ||
      !draft.text.trim() || draft.text.trim() === draft.original.trim() || Boolean(commentSaved(draft, folder));
  }

  function updateCommentControls() {
    document.querySelector("[data-pgn-comment-editor]").hidden = !state.viewEntry;
    const draft = activeCommentDraft();
    document.querySelector("[data-pgn-comment-action]").textContent =
      draft.original.trim() ? "Commentaar bijwerken" : "Commentaar toevoegen";
    document.querySelector("[data-pgn-comment-edit]").value = draft.text;
    const folder = document.querySelector("[data-position-folder]").value.trim();
    document.querySelector("[data-pgn-comment-status]").textContent = commentSaved(draft, folder)
      ? "Verzonden naar " + draft.attempt.savedPath + ". Wordt later in de PGN verwerkt." : "";
    updateCommentSaveButton();
  }

  async function savePositionComment() {
    const folder = document.querySelector("[data-position-folder]").value.trim();
    const status = document.querySelector("[data-pgn-comment-status]");
    const draft = activeCommentDraft();
    const comment = draft.text.trim();
    if (savingComment || !folder || !comment || comment === draft.original.trim() || commentSaved(draft, folder)) return;

    if (draft.attempt?.folder !== folder || draft.attempt.comment !== comment) {
      const supersedes = draft.attempt?.savedPath || draft.attempt?.supersedes;
      const action = draft.original.trim() ? "Commentaar bijwerken" : "Commentaar toevoegen";
      const position = questionText("").split("\n\nMijn vraag\n")[0];
      const text = "# Repertoirecommentaar\n\n" + position + "\n\nActie — " + action +
        (supersedes ? "\nVervangt inboxverzoek — " + supersedes : "") +
        "\n\n## Bestaand commentaar\n\n" + (draft.original || "(geen)") +
        "\n\n## Nieuw commentaar\n\n" + comment +
        "\n\nVerwerk alleen het commentaar bij deze stelling; behoud bestaande zetten, zijvarianten en hoofdstuklinks.\n";
      draft.attempt = { folder, comment, supersedes, name: "Commentaar-" + crypto.randomUUID() + ".md", text };
    }
    const attempt = draft.attempt;
    const stillCurrent = () => draft === activeCommentDraft() && draft.text.trim() === comment &&
      document.querySelector("[data-position-folder]").value.trim() === folder;
    try {
      savingComment = true;
      updateCommentSaveButton();
      status.textContent = "Versturen naar inbox…";
      const save = window.PgnViewer.saveQuestionToOneDrive;
      if (!save) throw new Error("OneDrive is nog niet beschikbaar.");
      attempt.savedPath = await save(folder, attempt.name, attempt.text);
      if (stillCurrent()) status.textContent = "Verzonden naar " + attempt.savedPath + ". Wordt later in de PGN verwerkt.";
    } catch (error) {
      if (stillCurrent()) status.textContent = error.message || "De commentaarwijziging kon niet worden verstuurd.";
    } finally {
      savingComment = false;
      updateCommentSaveButton();
    }
  }

  function updateShareControls() {
    document.querySelector("[data-pgn-share]").hidden = !state.viewEntry;
    document.querySelector("[data-open-position-source]").hidden = !state.preview || state.preview.source === "local";
    const folder = document.querySelector("[data-position-folder]").value.trim();
    const draft = activeDraft();
    document.querySelector("[data-position-question]").value = draft.text;
    document.querySelector("[data-position-status]").textContent =
      draftSaved(draft, folder) ? "Opgeslagen in " + draft.attempt.savedPath : "";
    document.querySelector("[data-position-copy-text]").hidden = true;
    updateSaveButton();
    updateCommentControls();
    updateAnalysisControls();
  }

  function analysisText() {
    return window.PgnAnalysis.serialize(state.games, {
      notes: state.newAnalysis.notes,
      commentAt(game, moves) {
        return state.questionDrafts.get(JSON.stringify([game, moves]))?.commentEdit?.text;
      }
    });
  }

  function updateAnalysisControls() {
    document.querySelector("[data-analysis-save]").hidden = !state.newAnalysis;
    if (!state.newAnalysis) return;
    document.querySelector("[data-analysis-notes]").value = state.newAnalysis.notes;
    const draft = state.newAnalysis;
    const folder = document.querySelector("[data-analysis-folder]").value.trim();
    const saved = draft.attempt?.savedPath && draft.attempt.folder === folder && draft.attempt.text === analysisText();
    document.querySelector("[data-analysis-send]").disabled = savingAnalysis || !folder || Boolean(saved);
    document.querySelector("[data-analysis-save-status]").textContent = saved ? "Verzonden naar " + draft.attempt.savedPath : "";
  }

  function startNewAnalysis(empty = false) {
    const status = document.querySelector("[data-analysis-start-status]");
    const title = document.querySelector("[data-analysis-title]").value.trim();
    const input = document.querySelector("[data-analysis-pgn]").value.trim();
    const parsed = empty ? parsePgn('[Event "Nieuwe partijanalyse"]\n[SetUp "1"]\n[FEN "' + new window.Chess().fen() + '"]\n\n*') : null;
    const games = empty ? [parsed] : splitPgnText(input).map(parsePgn);
    if (!games.length || games.some(game => !game || game.root.errors.length)) {
      status.textContent = "Voer een geldige PGN in, of kies Begin met leeg bord. Controleer ook de zetten in de zijvarianten.";
      return;
    }
    if (title && games.length === 1) {
      games[0].title = title;
      games[0].headers.AnalysisTitle = title;
      if (empty) games[0].headers.Event = title;
    }
    status.textContent = "";
    openGames(games, "Nieuwe partijanalyse. Speel zetten en voeg desgewenst varianten en commentaar toe.", {
      source: "local", newAnalysis: { notes: "" }
    });
  }

  async function saveNewAnalysis() {
    if (!state.newAnalysis || savingAnalysis) return;
    const draft = state.newAnalysis;
    const folder = document.querySelector("[data-analysis-folder]").value.trim();
    if (!folder) return;
    const text = analysisText();
    if (draft.attempt?.folder !== folder || draft.attempt.text !== text) {
      draft.attempt = { folder, text, name: "Analyse-" + crypto.randomUUID() + ".pgn" };
    }
    const attempt = draft.attempt;
    if (attempt.savedPath) return;
    const status = document.querySelector("[data-analysis-save-status]");
    const stillCurrent = () => state.newAnalysis === draft && analysisText() === text &&
      document.querySelector("[data-analysis-folder]").value.trim() === folder;
    try {
      savingAnalysis = true;
      updateAnalysisControls();
      status.textContent = "Versturen naar inbox…";
      const save = window.PgnViewer.saveQuestionToOneDrive;
      if (!save) throw new Error("OneDrive is nog niet beschikbaar.");
      attempt.savedPath = await save(folder, attempt.name, text);
      if (stillCurrent()) status.textContent = "Verzonden naar " + attempt.savedPath;
    } catch (error) {
      if (stillCurrent()) status.textContent = error.message || "De partijanalyse kon niet worden verstuurd.";
    } finally {
      savingAnalysis = false;
      const currentStatus = status.textContent;
      const unchanged = stillCurrent();
      updateAnalysisControls();
      if (unchanged) status.textContent = currentStatus;
    }
  }

  function updatePositionUrl() {
    if (!state.viewEntry) return;
    const url = positionLink.url(window.location.href, currentPosition());
    if (url === state.viewEntry.url) return;
    state.viewEntry.url = url;
    updateShareControls();
    document.dispatchEvent(new CustomEvent("viewer:update-url", { detail: state.viewEntry }));
  }

  function questionText(text) {
    const labels = state.history.slice(1, state.index + 1).map(node => node.label);
    return positionLink.question(currentPosition(), labels, state.history[state.index].fen, state.viewEntry.url, text);
  }

  async function copyPosition() {
    const entry = state.viewEntry;
    const positionUrl = entry.url;
    const question = activeDraft().text.trim();
    const text = questionText(question);
    const status = document.querySelector("[data-position-status]");
    try {
      await navigator.clipboard.writeText(text);
      if (state.viewEntry === entry && entry.url === positionUrl) {
        status.textContent = question ? "Vraag gekopieerd." : "Gekopieerd. Plak de tekst en voeg je vraag toe.";
      }
    } catch {
      if (state.viewEntry !== entry || entry.url !== positionUrl) return;
      const field = document.querySelector("[data-position-copy-text]");
      field.value = text;
      field.hidden = false;
      field.focus();
      field.select();
      status.textContent = "Kopieer de geselecteerde tekst.";
    }
  }

  async function savePositionQuestion() {
    const folder = document.querySelector("[data-position-folder]").value.trim();
    const status = document.querySelector("[data-position-status]");
    const draft = activeDraft();
    const question = draft.text.trim();
    if (savingQuestion || !question || !folder || draftSaved(draft, folder)) return;

    const text = "# Repertoirevraag\n\n" + questionText(question);
    if (draft.attempt?.folder !== folder || draft.attempt.question !== question) {
      draft.attempt = { folder, question, name: "Vraag-" + crypto.randomUUID() + ".md", text };
    }
    const attempt = draft.attempt;
    const stillCurrent = () => draft === activeDraft() && draft.text.trim() === question &&
      document.querySelector("[data-position-folder]").value.trim() === folder;
    try {
      savingQuestion = true;
      updateSaveButton();
      status.textContent = "Opslaan in OneDrive…";
      const save = window.PgnViewer.saveQuestionToOneDrive;
      if (!save) throw new Error("OneDrive is nog niet beschikbaar.");
      attempt.savedPath = await save(folder, attempt.name, attempt.text);
      if (stillCurrent()) status.textContent = "Opgeslagen in " + attempt.savedPath;
    } catch (error) {
      if (stillCurrent()) status.textContent = error.message || "De vraag kon niet worden opgeslagen.";
    } finally {
      savingQuestion = false;
      updateSaveButton();
    }
  }

  async function openPositionSource(button = null) {
    const position = currentPosition();
    const entry = state.viewEntry;
    const positionUrl = entry.url;
    const replaceCurrent = Boolean(state.preview);
    const status = document.querySelector("[data-position-status]");
    const stillCurrent = () => state.viewEntry === entry && entry.url === positionUrl &&
      (!button || !button.closest("[hidden]"));
    if (button) button.disabled = true;
    status.textContent = "Originele partij openen…";
    try {
      const readSource = positionSources[position.source];
      if (!readSource) throw new Error("De repertoirebron is nog niet beschikbaar.");
      const text = await readSource(position.path);
      if (stillCurrent()) {
        loadPgnText(text, `Geopend uit repertoire: ${position.path}`, {
          source: position.source, path: position.path, orientation: position.orientation, position,
          questionDraft: activeDraft(),
          replaceCurrent,
        });
        return true;
      }
    } catch (error) {
      if (stillCurrent()) status.textContent = error.message || "De originele partij kon niet worden geopend.";
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  function restorePositionSource(source) {
    const entry = state.viewEntry;
    if (!entry || state.preview?.source !== source || !positionSources[source]) {
      return Promise.resolve(false);
    }
    if (positionRestores.has(entry)) return positionRestores.get(entry);
    const request = openPositionSource();
    positionRestores.set(entry, request);
    request.finally(() => positionRestores.delete(entry));
    return request;
  }

  function loadPgnText(pgnText, sourceLabel, options = {}) {
    const parsedGames = splitPgnText(pgnText).map(function (chunk) {
      const parsed = parsePgn(chunk);

      if (!parsed) {
        return null;
      }

      return {
        pgnText: chunk,
        root: parsed.root,
        title: parsed.title,
        headers: parsed.headers
      };
    }).filter(Boolean);
    const match = options.position && positionLink.findGame(parsedGames, options.position);
    if (options.position && !match) {
      throw new Error("Deze variant is niet teruggevonden in het huidige PGN-bestand.");
    }
    const status = document.querySelector("[data-pgn-status]");

    if (!parsedGames.length) {
      if (status) {
        status.textContent = "PGN kon niet worden ingelezen.";
        status.closest("details")?.setAttribute("open", "");
      }
      return document.dispatchEvent(new CustomEvent("viewer:show-document", { detail: "pgn", cancelable: true }));
    }

    const label = parsedGames.length > 1
      ? `${sourceLabel} ${parsedGames.length} partijen gevonden.`
      : sourceLabel;
    return openGames(parsedGames, label, { ...options, match });
  }

  function openGames(games, label, { orientation = null, source = "local", path = "", match, preview, questionDraft, newAnalysis = null, replaceCurrent = false } = {}) {
    const status = document.querySelector("[data-pgn-status]");
    const commentBox = document.querySelector("[data-pgn-comment]");
    function setDocumentSource() {
      if (!commentBox) return;
      commentBox.dataset.oneDrive = String(source === "onedrive");
      commentBox.dataset.archiveZip = String(source === "zip");
      commentBox.dataset.documentPath = path;
    }
    setDocumentSource();
    state = { ...state, viewEntry: null, preview, newAnalysis, positionSource: source, positionPath: path, questionDrafts: new Map() };
    state.sourceOrientation = orientation === "black" ? "black" : "white";
    const control = document.querySelector("[data-pgn-orientation]");
    if (orientation) control.value = "auto";
    state.orientationMode = control.value;
    state.orientation = control.value === "auto" ? state.sourceOrientation : control.value;
    state.games = games;
    state.chapterTargets = indexChapters(games);
    setActiveGame(match?.index ?? 0, match?.line);
    updateGameSelector();

    if (status) status.textContent = label;
    const documentState = state;
    state.viewEntry = {
      type: "pgn",
      url: positionLink.url(window.location.href, currentPosition()),
      replace: Boolean(preview || replaceCurrent),
      restore() {
        state = documentState;
        setDocumentSource();
        control.value = state.orientationMode;
        if (status) status.textContent = label;
        renderState();
        updateGameSelector();
        updateShareControls();
      },
    };
    if (questionDraft) Object.assign(activeDraft(), questionDraft);
    updateShareControls();
    return document.dispatchEvent(new CustomEvent("viewer:show-document", {
      detail: state.viewEntry,
      cancelable: true,
    }));
  }

  async function tryLoadFromQuery() {
    const position = positionLink.parse(window.location.href);
    if (position) {
      const root = buildMoveTree(position.moves.join(" "), position.start);
      const games = root ? [{ root, title: position.title, headers: {} }] : [];
      const match = positionLink.findGame(games, position);
      if (match) {
        openGames(games, "Stelling geopend via een gedeelde link.", { match, preview: position, orientation: position.orientation });
        void restorePositionSource(position.source);
        return true;
      }
    }

    const params = new URLSearchParams(window.location.search);
    const pgnParam = params.get("pgn");
    state.chapterMarkdown = params.get("markdown") || "";
    state.chapterDocument = params.get("document") || "";
    const sourceParam = params.get("source");
    const orientationParam = params.get("orientation");
    const orientation = ["black", "white"].includes(orientationParam)
      ? orientationParam
      : repertoireOrientationFromPath(sourceParam ? new URL(sourceParam, window.location.href).pathname : "");
    const status = document.querySelector("[data-pgn-status]");

    if (pgnParam) {
      loadPgnText(decodeBase64Unicode(pgnParam), "PGN geladen uit viewer-link.", { orientation });
      return true;
    }

    if (sourceParam && window.location.protocol !== "file:") {
      const response = await fetch(sourceParam);

      if (response.ok) {
        loadPgnText(await response.text(), `PGN geladen uit: ${sourceParam}`, { orientation });
        return true;
      }
    }

    if (sourceParam && status) {
      status.textContent = `Automatisch laden van lokaal PGN werkt hier niet. Kies het bestand handmatig, of gebruik dit pad: ${sourceParam}`;
    }

    return false;
  }

  function bindControls() {
    document.querySelector("[data-analysis-open]").addEventListener("click", () => startNewAnalysis());
    document.querySelector("[data-analysis-empty]").addEventListener("click", () => startNewAnalysis(true));
    document.querySelector("[data-analysis-file]").addEventListener("change", async event => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        document.querySelector("[data-analysis-pgn]").value = await file.text();
        document.querySelector("[data-analysis-start-status]").textContent = "PGN geladen. Kies Open partij.";
      } catch {
        document.querySelector("[data-analysis-start-status]").textContent = "Het bestand kon niet worden gelezen.";
      }
    });
    document.querySelector("[data-analysis-send]").addEventListener("click", saveNewAnalysis);
    document.querySelector("[data-analysis-notes]").addEventListener("input", event => {
      if (!state.newAnalysis) return;
      state.newAnalysis.notes = event.target.value;
      updateAnalysisControls();
    });
    document.querySelector("[data-analysis-folder]").addEventListener("input", updateAnalysisControls);
    const picker = document.querySelector("#pgn-file");
    const gameSelect = document.querySelector("[data-pgn-game]");
    const orientation = document.querySelector("[data-pgn-orientation]");
    const moveList = document.querySelector("[data-pgn-move-list]");
    const board = document.querySelector("[data-pgn-board]");
    const resetButton = document.querySelector("[data-pgn-reset]");
    const branches = document.querySelector("[data-pgn-branches]");
    const folder = document.querySelector("[data-position-folder]");
    try {
      folder.value = localStorage.getItem(inboxFolderKey) || folder.value;
    } catch {}
    folder.addEventListener("change", () => {
      try { localStorage.setItem(inboxFolderKey, folder.value.trim()); } catch {}
    });
    folder.addEventListener("input", updateShareControls);
    document.querySelector("[data-pgn-comment-edit]").addEventListener("input", event => {
      activeCommentDraft().text = event.target.value;
      document.querySelector("[data-pgn-comment-status]").textContent = "";
      updateCommentSaveButton();
      updateAnalysisControls();
    });
    document.querySelector("[data-save-comment]").addEventListener("click", savePositionComment);
    document.querySelector("[data-position-question]").addEventListener("input", event => {
      activeDraft().text = event.target.value;
      document.querySelector("[data-position-status]").textContent = "";
      updateSaveButton();
    });
    document.querySelector("[data-save-position]").addEventListener("click", savePositionQuestion);
    document.querySelector("[data-copy-position]").addEventListener("click", copyPosition);
    const openSource = document.querySelector("[data-open-position-source]");
    openSource.addEventListener("click", () => openPositionSource(openSource));

    if (picker) {
      picker.addEventListener("change", async function () {
        const files = Array.from(picker.files || []);
        if (!files.length) {
          return;
        }

        try {
          const contents = await Promise.all(files.map(function (file) { return file.text(); }));
          loadPgnText(contents.join("\n\n"), `PGN geladen uit: ${files.map(function (file) { return file.name; }).join(", ")}.`, {
            path: files.length === 1 ? files[0].name : "",
          });
        } catch {
          document.querySelector("[data-pgn-status]").textContent = "Het PGN-bestand kon niet worden geopend.";
        }
      });
    }

    const commentBox = document.querySelector("[data-pgn-comment]");
    if (commentBox) {
      commentBox.addEventListener("click", function (event) {
        const link = event.target.closest("[data-chapter-link]");
        if (link) {
          event.preventDefault();
          openChapter(link.dataset.chapterLink);
        } else if (event.target.closest("[data-document-link]")) {
          event.preventDefault();
          document.querySelector("[data-pgn-status]").textContent = "Open deze PGN via OneDrive of de repertoire-ZIP om hoofdstuklinks te gebruiken.";
        }
      });
    }

    if (orientation) {
      orientation.addEventListener("change", function () {
        state.orientationMode = orientation.value;
        state.orientation = orientation.value === "auto" ? state.sourceOrientation : orientation.value;
        renderState();
        updatePositionUrl();
      });
    }

    if (gameSelect) {
      gameSelect.addEventListener("change", function () {
        const nextIndex = Number(gameSelect.value);

        if (!Number.isInteger(nextIndex)) {
          return;
        }

        setActiveGame(nextIndex);
        updateGameSelector();
      });
    }

    document.querySelectorAll("[data-nav]").forEach(function (button) {
      button.addEventListener("click", function () {
        const action = button.dataset.nav;
        if (action === "mainline") {
          state.history = extendLine([], state.history[0]);
        }

        const positions = {
          start: 0,
          prev: state.index - 1,
          next: state.index + 1,
          end: state.history.length - 1,
          fork: Number(button.dataset.forkIndex),
          mainline: Number(button.dataset.forkIndex)
        };
        goToMove(positions[action]);
      });
    });

    if (moveList) {
      moveList.addEventListener("click", function (event) {
        const target = event.target;

        if (!(target instanceof HTMLElement) || !target.dataset.moveIndex) {
          return;
        }

        goToMove(Number(target.dataset.moveIndex));
      });
    }

    if (resetButton) {
      resetButton.addEventListener("click", function () {
        goToMove(state.index);
      });
    }

    if (branches) {
      branches.addEventListener("click", function (event) {
        const button = event.target.closest("[data-branch-choice]");
        if (button) {
          chooseContinuation(Number(button.dataset.branchChoice));
        }
      });
    }

    document.addEventListener("keydown", function (event) {
      if (board?.closest("[hidden]") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          event.target.closest("input, select, textarea, [contenteditable]")) {
        return;
      }

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        goToMove(state.index + (event.key === "ArrowLeft" ? -1 : 1));
      }
    });

    if (board) {
      board.addEventListener("pointerdown", function (event) {
        if (!state.analysisChess) {
          return;
        }

        const squareName = getSquareFromPointer(board, event.clientX, event.clientY);

        if (!squareName) {
          return;
        }

        if (state.selectedSquare && state.legalMoves.some(move => move.to === squareName)) {
          const from = state.selectedSquare;
          event.preventDefault();
          playBoardMove({ from, to: squareName, promotion: "q" });
          return;
        }

        const piece = state.analysisChess.get(squareName);

        if (piece && piece.color === state.analysisChess.turn()) {
          state.selectedSquare = squareName;
          state.legalMoves = state.analysisChess.moves({ square: squareName, verbose: true });
          state.drag = {
            pointerId: event.pointerId,
            from: squareName,
            pieceData: PIECES[piece.color === "w" ? piece.type.toUpperCase() : piece.type],
            clientX: event.clientX,
            clientY: event.clientY
          };
          board.setPointerCapture(event.pointerId);
          event.preventDefault();
          renderState();
          return;
        }

        state.selectedSquare = null;
        state.legalMoves = [];
        renderState();
      });

      board.addEventListener("pointermove", function (event) {
        if (!state.analysisChess || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        state.drag.clientX = event.clientX;
        state.drag.clientY = event.clientY;
        renderState();
      });

      board.addEventListener("pointerup", function (event) {
        if (!state.analysisChess || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        const squareName = getSquareFromPointer(board, event.clientX, event.clientY);
        const selectedMove = squareName ? state.legalMoves.find(function (move) {
          return move.to === squareName;
        }) : null;
        const piece = squareName ? state.analysisChess.get(squareName) : null;

        if (selectedMove) {
          const played = playBoardMove({
            from: state.selectedSquare,
            to: squareName,
            promotion: "q"
          });

          if (played) {
            board.releasePointerCapture(event.pointerId);
            return;
          }

          state.selectedSquare = null;
          state.legalMoves = [];
        } else if (piece && piece.color === state.analysisChess.turn()) {
          state.selectedSquare = squareName;
          state.legalMoves = state.analysisChess.moves({ square: squareName, verbose: true });
        } else {
          state.selectedSquare = null;
          state.legalMoves = [];
        }

        state.drag = null;
        board.releasePointerCapture(event.pointerId);
        renderState();
      });

      board.addEventListener("pointercancel", function (event) {
        if (!state.analysisChess || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        state.drag = null;
        renderState();
      });
    }
  }

  async function main() {
    bindControls();
    renderState();
    await tryLoadFromQuery();
  }

  window.PgnViewer = { open: loadPgnText, positionSources, playEngineLine, restorePositionSource };
  main();
})();
