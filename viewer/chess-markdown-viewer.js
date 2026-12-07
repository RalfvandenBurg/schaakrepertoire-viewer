(function () {
  const FEN_BLOCK = /<pre><code class="language-fen">([\s\S]*?)<\/code><\/pre>/g;
  const PGN_BLOCK = /<pre><code class="language-pgn">([\s\S]*?)<\/code><\/pre>/g;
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
  let boardOrientation = "auto";
  let markdownBasePath = "";
  const boardStates = new WeakMap();

  function loadPgn(chess, pgn) {
    if (typeof chess.loadPgn === "function") {
      return chess.loadPgn(pgn);
    }

    if (typeof chess.load_pgn === "function") {
      return chess.load_pgn(pgn);
    }

    return false;
  }

  function normalizeMoveSequence(text) {
    return text
      .replace(/\r?\n/g, " ")
      .replace(/\{[^}]*\}/g, " ")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\$\d+/g, " ")
      .replace(/(\d+)\.(\.\.)?/g, "$1. ")
      .replace(/(\d+)\.\.\./g, "$1... ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function playMoveSequence(chess, sequence) {
    const normalized = normalizeMoveSequence(sequence);
    const tokens = normalized.split(" ");

    for (const token of tokens) {
      if (!token) {
        continue;
      }

      if (/^\d+\.$/.test(token) || /^\d+\.\.\.$/.test(token)) {
        continue;
      }

      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
        continue;
      }

      const move = chess.move(token, { sloppy: true });

      if (!move) {
        return false;
      }
    }

    return true;
  }

  function decodeHtml(text) {
    return text
      .replaceAll("&amp;", "&")
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&quot;", '"')
      .replaceAll("&#39;", "'");
  }

  function escapeAttribute(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll('"', "&quot;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  }

  function getBoardOrientation() {
    return boardOrientation;
  }

  function updateBoardOrientation(value) {
    if (value === "black" || value === "white" || value === "auto") {
      boardOrientation = value;
      return;
    }

    boardOrientation = "auto";
  }

  function normalizeOrientationValue(value) {
    if (!value) {
      return null;
    }

    const normalized = String(value).trim().toLowerCase();

    if (["black", "zwart", "black-bottom", "zwart-onder"].includes(normalized)) {
      return "black";
    }

    if (["white", "wit", "white-bottom", "wit-onder"].includes(normalized)) {
      return "white";
    }

    return null;
  }

  function extractMarkdownSettings(markdown) {
    const frontmatterMatch = markdown.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    const commentMatch = markdown.match(/<!--\s*(?:boardOrientation|bordorientatie|bordori[ëe]ntatie)\s*:\s*([^>]+?)\s*-->/i);
    let content = markdown;
    let orientation = null;
    let basePath = null;

    if (frontmatterMatch) {
      const frontmatter = frontmatterMatch[1];

      content = markdown.slice(frontmatterMatch[0].length);

      frontmatter.split(/\r?\n/).forEach(function (line) {
        const match = line.match(/^\s*(boardOrientation|bordorientatie|bordori[ëe]ntatie|basePath|basispad)\s*:\s*(.+?)\s*$/i);

        if (!match) {
          return;
        }

        if (/^(basePath|basispad)$/i.test(match[1])) {
          basePath = match[2];
          return;
        }

        if (!orientation) {
          orientation = normalizeOrientationValue(match[2]);
        }
      });
    }

    if (!orientation && commentMatch) {
      orientation = normalizeOrientationValue(commentMatch[1]);
      content = content.replace(commentMatch[0], "").trimStart();
    }

    return {
      content,
      orientation,
      basePath
    };
  }

  function decodeBase64Unicode(value) {
    const binary = window.atob(value);
    const bytes = Uint8Array.from(binary, function (char) {
      return char.charCodeAt(0);
    });

    return new TextDecoder().decode(bytes);
  }

  function encodeBase64Unicode(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = "";

    bytes.forEach(function (byte) {
      binary += String.fromCharCode(byte);
    });

    return window.btoa(binary);
  }

  function normalizeBasePath(value) {
    if (!value) {
      return "";
    }

    return String(value).replace(/\\/g, "/").trim();
  }

  function resolvePgnHref(href) {
    if (!href) {
      return null;
    }

    if (/^(https?:|file:)/i.test(href)) {
      return href;
    }

    const base = normalizeBasePath(markdownBasePath);

    if (!base) {
      return null;
    }

    if (/^[a-zA-Z]:\//.test(base)) {
      const normalizedHref = href.replace(/^\.\//, "");
      const combined = `${base.replace(/\/$/, "")}/${normalizedHref}`.replace(/\/\.\//g, "/");
      return `file:///${combined}`;
    }

    try {
      return new URL(href, base).toString();
    } catch (error) {
      return null;
    }
  }

  function getPgnViewerUrl() {
    const configuredPath = document.body.dataset.pgnViewer || "./pgn-viewer.html";

    return new URL(configuredPath, window.location.href);
  }

  function attachPgnLinkHandlers(root) {
    if (root.dataset.oneDrive === "true" || root.dataset.archiveZip === "true") return;
    const links = root.querySelectorAll('a[href$=".pgn"], a[href*=".pgn?"]');

    links.forEach(function (link) {
      const originalHref = link.getAttribute("href") || "";
      const resolvedHref = resolvePgnHref(originalHref);

      if (resolvedHref) {
        link.setAttribute("href", resolvedHref);
        link.dataset.resolvedHref = resolvedHref;
      }

      link.addEventListener("click", async function (event) {
        event.preventDefault();

        const href = link.dataset.resolvedHref || link.getAttribute("href") || "";
        const resolvedHref = resolvePgnHref(href) || href;
        const viewerUrl = getPgnViewerUrl();
        const orientation = root.dataset.repertoireOrientation || repertoireOrientationFromPath(resolvedHref);
        if (orientation) viewerUrl.searchParams.set("orientation", orientation);

        if (resolvedHref && window.location.protocol !== "file:" && !/^file:/i.test(resolvedHref)) {
          viewerUrl.searchParams.set("source", resolvedHref);
          window.open(viewerUrl.toString(), "_blank", "noopener");
          return;
        }

        if (resolvedHref && /^file:/i.test(resolvedHref)) {
          try {
            const response = await fetch(resolvedHref);

            if (!response.ok) {
              throw new Error("Kon PGN niet laden");
            }

            const text = await response.text();
            viewerUrl.searchParams.set("pgn", encodeBase64Unicode(text));
            window.open(viewerUrl.toString(), "_blank", "noopener");
            return;
          } catch (error) {
            viewerUrl.searchParams.set("source", resolvedHref);
            window.open(viewerUrl.toString(), "_blank", "noopener");
            return;
          }
        }

        if (resolvedHref) {
          viewerUrl.searchParams.set("source", resolvedHref);
        }

        window.open(viewerUrl.toString(), "_blank", "noopener");
      });
    });
  }

  function getEffectiveOrientation(markdownOrientation) {
    if (boardOrientation === "black" || boardOrientation === "white") {
      return boardOrientation;
    }

    return markdownOrientation || "white";
  }

  function buildHistoryFromMoves(moves, startFen) {
    const replay = new window.Chess();
    const history = [{
      fen: startFen || replay.fen(),
      label: "Startstelling"
    }];

    if (startFen) {
      replay.load(startFen);
    }

    moves.forEach(function (move, index) {
      const replayMove = replay.move({
        from: move.from,
        to: move.to,
        promotion: move.promotion || "q"
      });

      if (!replayMove) {
        return;
      }

      history.push({
        fen: replay.fen(),
        label: `${index + 1}. ${move.san}`
      });
    });

    return history;
  }

  function buildMoveSequenceHistory(sequence) {
    const replay = new window.Chess();
    const normalized = normalizeMoveSequence(sequence);
    const tokens = normalized.split(" ");
    const verboseMoves = [];

    for (const token of tokens) {
      if (!token) {
        continue;
      }

      if (/^\d+\.$/.test(token) || /^\d+\.\.\.$/.test(token)) {
        continue;
      }

      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) {
        continue;
      }

      const move = replay.move(token, { sloppy: true });

      if (!move) {
        return null;
      }

      verboseMoves.push(move);
    }

    return buildHistoryFromMoves(verboseMoves, new window.Chess().fen());
  }

  function buildPgnHistory(chess) {
    const headers = chess.header();
    const startFen = headers.FEN || headers.Fen || null;
    const moves = chess.history({ verbose: true });

    return buildHistoryFromMoves(moves, startFen);
  }

  function createHistoryMarkup(history) {
    if (!history || history.length <= 1) {
      return "";
    }

    return [
      '  <div class="board-nav" data-board-nav>',
      '    <button type="button" class="board-nav-button" data-nav-action="prev">Vorige zet</button>',
      '    <span class="board-nav-status" data-board-nav-status></span>',
      '    <button type="button" class="board-nav-button" data-nav-action="next">Volgende zet</button>',
      '  </div>'
    ].join("\n");
  }

  function createBoardMarkup(kind, content, index, orientation) {
    const normalized = decodeHtml(content).trim();

    if (!normalized) {
      return "<p><strong>Viewer-fout:</strong> leeg schaakblok.</p>";
    }

    if (kind === "fen") {
      const chess = new window.Chess();

      if (!chess.load(normalized)) {
        return `<p><strong>Viewer-fout:</strong> ongeldige FEN in blok ${index + 1}.</p>`;
      }

      return [
        '<div class="board-card">',
        `  <div class="board cg-wrap orientation-${orientation}" data-fen="${normalized.replaceAll('"', '&quot;')}"><cg-container><cg-board></cg-board></cg-container><coords class="ranks"></coords><coords class="files"></coords></div>`,
        '  <div class="board-toolbar"><button type="button" class="board-reset">Reset bord</button><span class="board-status"></span></div>',
        `  <pre class="board-meta">${normalized}</pre>`,
        '</div>'
      ].join("\n");
    }

    const chess = new window.Chess();

    if (!loadPgn(chess, normalized)) {
      const fallbackHistory = buildMoveSequenceHistory(normalized);

      if (fallbackHistory && fallbackHistory.length > 1) {
        const finalFen = fallbackHistory[fallbackHistory.length - 1].fen;

        return [
          '<div class="board-card">',
          `  <div class="board cg-wrap orientation-${orientation}" data-fen="${finalFen.replaceAll('"', '&quot;')}" data-history="${escapeAttribute(encodeBase64Unicode(JSON.stringify(fallbackHistory)))}" data-history-index="${fallbackHistory.length - 1}"><cg-container><cg-board></cg-board></cg-container><coords class="ranks"></coords><coords class="files"></coords></div>`,
          '  <div class="board-toolbar"><button type="button" class="board-reset">Reset bord</button><span class="board-status"></span></div>',
          createHistoryMarkup(fallbackHistory),
          `  <p class="board-title">Stelling na variant ${index + 1}</p>`,
          `  <pre class="board-meta">${normalized}</pre>`,
          '</div>'
        ].join("\n");
      }

      return `<p><strong>Viewer-fout:</strong> ongeldige PGN in blok ${index + 1}.</p>`;
    }

    const headers = chess.header();
    const finalFen = chess.fen();
    const history = buildPgnHistory(chess);
    const title = [headers.White, headers.Black].filter(Boolean).join(" - ") || `PGN blok ${index + 1}`;

    return [
      '<div class="board-card">',
      `  <div class="board cg-wrap orientation-${orientation}" data-fen="${finalFen.replaceAll('"', '&quot;')}" data-history="${escapeAttribute(encodeBase64Unicode(JSON.stringify(history)))}" data-history-index="${history.length - 1}"><cg-container><cg-board></cg-board></cg-container><coords class="ranks"></coords><coords class="files"></coords></div>`,
      '  <div class="board-toolbar"><button type="button" class="board-reset">Reset bord</button><span class="board-status"></span></div>',
      createHistoryMarkup(history),
      `  <p class="board-title">${title}</p>`,
      `  <pre class="board-meta">${normalized}</pre>`,
      '</div>'
    ].join("\n");
  }

  function createInlinePgnMarkup(pgn, index, orientation) {
    const history = buildMoveSequenceHistory(pgn);

    if (!history || history.length <= 1) {
      return "";
    }

    const finalFen = history[history.length - 1].fen;

    return [
      '<div class="board-card board-card-inline">',
      `  <div class="board cg-wrap orientation-${orientation}" data-fen="${finalFen.replaceAll('"', '&quot;')}" data-history="${escapeAttribute(encodeBase64Unicode(JSON.stringify(history)))}" data-history-index="${history.length - 1}"><cg-container><cg-board></cg-board></cg-container><coords class="ranks"></coords><coords class="files"></coords></div>`,
      '  <div class="board-toolbar"><button type="button" class="board-reset">Reset bord</button><span class="board-status"></span></div>',
      createHistoryMarkup(history),
      `  <p class="board-title">Stelling na variant ${index + 1}</p>`,
      `  <pre class="board-meta">${pgn.trim()}</pre>`,
      '</div>'
    ].join("\n");
  }

  function injectBoards(html, orientation) {
    let fenIndex = 0;
    let pgnIndex = 0;

    const withFenBoards = html.replace(FEN_BLOCK, function (_, fen) {
      const markup = createBoardMarkup("fen", fen, fenIndex, orientation);
      fenIndex += 1;
      return markup;
    });

    return withFenBoards.replace(PGN_BLOCK, function (_, pgn) {
      const markup = createBoardMarkup("pgn", pgn, pgnIndex, orientation);
      pgnIndex += 1;
      return markup;
    });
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

  function getOrCreateBoardState(boardElement) {
    let state = boardStates.get(boardElement);

    if (state) {
      return state;
    }

    const chess = new window.Chess();
    const initialFen = boardElement.dataset.fen;
    const historyData = boardElement.dataset.history;
    let history = null;
    let historyIndex = -1;

    if (historyData) {
      try {
        history = JSON.parse(decodeBase64Unicode(historyData));
        historyIndex = Number(boardElement.dataset.historyIndex || history.length - 1);
      } catch (error) {
        history = null;
      }
    }

    const effectiveInitialFen = history && history[historyIndex] ? history[historyIndex].fen : initialFen;

    if (!effectiveInitialFen || !chess.load(effectiveInitialFen)) {
      return null;
    }

    state = {
      chess,
      initialFen: effectiveInitialFen,
      history,
      historyIndex,
      selectedSquare: null,
      legalMoves: [],
      lastMove: null,
      drag: null
    };

    boardStates.set(boardElement, state);
    return state;
  }

  function updateBoardStatus(boardElement, state) {
    const statusElement = boardElement.parentElement.querySelector(".board-status");

    if (!statusElement) {
      return;
    }

    if (state.chess.in_checkmate()) {
      statusElement.textContent = `Mat. ${state.chess.turn() === "w" ? "Wit" : "Zwart"} is aan zet en staat mat.`;
      return;
    }

    if (state.chess.in_draw()) {
      statusElement.textContent = "Remisestelling.";
      return;
    }

    const turnLabel = state.chess.turn() === "w" ? "Wit" : "Zwart";
    const checkLabel = state.chess.in_check() ? " schaak" : " aan zet";
    statusElement.textContent = `${turnLabel}${checkLabel}`;
  }

  function updateBoardNavigation(boardElement, state) {
    const navElement = boardElement.parentElement.querySelector("[data-board-nav]");

    if (!navElement) {
      return;
    }

    const statusElement = navElement.querySelector("[data-board-nav-status]");
    const prevButton = navElement.querySelector('[data-nav-action="prev"]');
    const nextButton = navElement.querySelector('[data-nav-action="next"]');
    const hasHistory = state.history && state.history.length > 1;

    navElement.hidden = !hasHistory;

    if (!hasHistory) {
      return;
    }

    if (statusElement) {
      statusElement.textContent = state.history[state.historyIndex].label;
    }

    if (prevButton) {
      prevButton.disabled = state.historyIndex <= 0;
    }

    if (nextButton) {
      nextButton.disabled = state.historyIndex >= state.history.length - 1;
    }
  }

  function jumpToHistory(boardElement, state, nextIndex) {
    if (!state.history || nextIndex < 0 || nextIndex >= state.history.length) {
      return;
    }

    state.historyIndex = nextIndex;
    state.initialFen = state.history[nextIndex].fen;
    boardElement.dataset.historyIndex = String(nextIndex);
    state.chess.load(state.initialFen);
    state.selectedSquare = null;
    state.legalMoves = [];
    state.lastMove = null;
    state.drag = null;
    renderFenBoard(boardElement);
  }

  function createPieceElement(pieceData, transformValue, extraClassName) {
    const piece = document.createElement("piece");

    piece.className = `${pieceData[0]} ${pieceData[1]}${extraClassName ? ` ${extraClassName}` : ""}`;
    piece.style.transform = transformValue;
    return piece;
  }

  function createDraggingPiece(boardElement, state) {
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
    const orientation = boardElement.classList.contains("orientation-black") ? "black" : "white";

    if (!boardRect.width || !boardRect.height) {
      return null;
    }

    const x = Math.min(Math.max(clientX - boardRect.left, 0), boardRect.width - 1);
    const y = Math.min(Math.max(clientY - boardRect.top, 0), boardRect.height - 1);
    const fileIndex = Math.floor((x / boardRect.width) * 8);
    const rankIndex = Math.floor((y / boardRect.height) * 8);

    return indicesToSquare(fileIndex, rankIndex, orientation);
  }

  function renderFenBoard(boardElement) {
    const state = getOrCreateBoardState(boardElement);

    if (!state) {
      return;
    }

    const fen = state.chess.fen();
    const placement = fen.split(" ")[0];
    const rows = placement.split("/");
    const orientation = boardElement.classList.contains("orientation-black") ? "black" : "white";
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
    }

    if (fileCoords) {
      fileCoords.innerHTML = "";
    }

    if (ranks) {
      const rankValues = orientation === "black" ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];

      for (const rank of rankValues) {
        const coord = document.createElement("coord");
        coord.textContent = String(rank);
        ranks.appendChild(coord);
      }
    }

    if (fileCoords) {
      files.forEach(function (file) {
        const coord = document.createElement("coord");
        coord.textContent = file;
        fileCoords.appendChild(coord);
      });
    }

    if (state.lastMove) {
      boardLayer.appendChild(createOverlaySquare("last-move", state.lastMove.from, orientation));
      boardLayer.appendChild(createOverlaySquare("last-move", state.lastMove.to, orientation));
    }

    if (state.selectedSquare) {
      boardLayer.appendChild(createOverlaySquare("selected", state.selectedSquare, orientation));
    }

    state.legalMoves.forEach(function (move) {
      const className = move.captured ? "move-dest oc" : "move-dest";
      boardLayer.appendChild(createOverlaySquare(className, move.to, orientation));
    });

    if (state.chess.in_check()) {
      const checkColor = state.chess.turn() === "w" ? "w" : "b";
      let kingSquare = null;

      for (const squareName of state.chess.SQUARES) {
        const piece = state.chess.get(squareName);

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

    const draggingPiece = createDraggingPiece(boardElement, state);

    if (draggingPiece) {
      boardLayer.appendChild(draggingPiece);
    }

    updateBoardStatus(boardElement, state);
    updateBoardNavigation(boardElement, state);
  }

  function mountBoards(root) {
    const boards = root.querySelectorAll(".board[data-fen]");

    boards.forEach(function (board) {
      getOrCreateBoardState(board);
      renderFenBoard(board);
    });
  }

  function bindBoardInteractions(root) {
    const boards = root.querySelectorAll(".board[data-fen]");

    boards.forEach(function (board) {
      if (board.dataset.interactiveBound === "true") {
        renderFenBoard(board);
        return;
      }

      board.dataset.interactiveBound = "true";
      board.addEventListener("pointerdown", function (event) {
        const state = getOrCreateBoardState(board);
        const squareName = getSquareFromPointer(board, event.clientX, event.clientY);

        if (!state || !squareName) {
          return;
        }

        const piece = state.chess.get(squareName);
        const turnColor = state.chess.turn();

        if (piece && piece.color === turnColor) {
          state.selectedSquare = squareName;
          state.legalMoves = state.chess.moves({ square: squareName, verbose: true });
          state.drag = {
            pointerId: event.pointerId,
            from: squareName,
            pieceData: PIECES[piece.color === "w" ? piece.type.toUpperCase() : piece.type],
            clientX: event.clientX,
            clientY: event.clientY
          };
          board.setPointerCapture(event.pointerId);
          event.preventDefault();
          renderFenBoard(board);
          return;
        }

        state.selectedSquare = null;
        state.legalMoves = [];
        renderFenBoard(board);
      });

      board.addEventListener("pointermove", function (event) {
        const state = getOrCreateBoardState(board);

        if (!state || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        state.drag.clientX = event.clientX;
        state.drag.clientY = event.clientY;
        renderFenBoard(board);
      });

      board.addEventListener("pointerup", function (event) {
        const state = getOrCreateBoardState(board);
        const squareName = getSquareFromPointer(board, event.clientX, event.clientY);

        if (!state || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        const selectedMove = squareName ? state.legalMoves.find(function (move) {
          return move.to === squareName;
        }) : null;
        const piece = squareName ? state.chess.get(squareName) : null;

        if (selectedMove) {
          const move = state.chess.move({
            from: state.selectedSquare,
            to: squareName,
            promotion: "q"
          });

          if (move) {
            state.lastMove = { from: move.from, to: move.to };
          }

          state.selectedSquare = null;
          state.legalMoves = [];
        } else if (piece && piece.color === state.chess.turn()) {
          state.selectedSquare = squareName;
          state.legalMoves = state.chess.moves({ square: squareName, verbose: true });
        } else {
          state.selectedSquare = null;
          state.legalMoves = [];
        }

        state.drag = null;
        board.releasePointerCapture(event.pointerId);
        renderFenBoard(board);
      });

      board.addEventListener("pointercancel", function (event) {
        const state = getOrCreateBoardState(board);

        if (!state || !state.drag || state.drag.pointerId !== event.pointerId) {
          return;
        }

        state.drag = null;
        renderFenBoard(board);
      });

      const resetButton = board.parentElement.querySelector(".board-reset");
      const navElement = board.parentElement.querySelector("[data-board-nav]");

      if (resetButton) {
        resetButton.addEventListener("click", function () {
          const state = getOrCreateBoardState(board);

          if (!state) {
            return;
          }

          state.chess.load(state.initialFen);
          state.selectedSquare = null;
          state.legalMoves = [];
          state.lastMove = null;
          state.drag = null;
          renderFenBoard(board);
        });
      }

      if (navElement) {
        navElement.addEventListener("click", function (event) {
          const target = event.target;

          if (!(target instanceof HTMLElement)) {
            return;
          }

          const action = target.dataset.navAction;
          const state = getOrCreateBoardState(board);

          if (!action || !state || !state.history) {
            return;
          }

          if (action === "prev") {
            jumpToHistory(board, state, state.historyIndex - 1);
            return;
          }

          if (action === "next") {
            jumpToHistory(board, state, state.historyIndex + 1);
          }
        });
      }
    });
  }

  function looksLikeMoveSequence(text) {
    const trimmed = text.trim();
    const moveNumbers = trimmed.match(/\d+\.(?:\.\.)?/g) || [];

    if (moveNumbers.length < 2) {
      return false;
    }

    return /^\d+\.(?:\.\.)?\s*\S+/.test(trimmed);
  }

  function injectInlineSequenceBoards(root, orientation) {
    const inlineCodes = root.querySelectorAll("code");
    let inlineIndex = 0;

    inlineCodes.forEach(function (code) {
      const text = code.textContent || "";

      if (!looksLikeMoveSequence(text)) {
        return;
      }

      const container = code.closest("li, p");

      if (!container || container.dataset.boardGenerated === "true") {
        return;
      }

      const markup = createInlinePgnMarkup(text, inlineIndex, orientation);

      if (!markup) {
        return;
      }

      container.insertAdjacentHTML("afterend", DOMPurify.sanitize(markup, {ADD_TAGS:["cg-container", "cg-board", "coords", "piece", "square"]}));
      container.dataset.boardGenerated = "true";
      inlineIndex += 1;
    });

    mountBoards(root);
  }

  const chapterSources = new Map([
    ["hoofdstuk-10", {
      path: "../../01-Repertoire/Wit/1.d4-c4-Nf3/Benoni/03-hoofdstuk-10-vertaald.md",
      title: "Hoofdstuk 10 · Benoni-systemen en Benko-gambiet",
    }],
    ["hoofdstuk-11", {
      path: "../../01-Repertoire/Wit/1.d4-c4-Nf3/Hollands/03-hoofdstuk-11-vertaald.md",
      title: "Hoofdstuk 11 · Hollands voor wit",
    }],
  ]);

  function renderLinkedMarkup(html, baseUrl) {
    const content = document.createElement("template");
    content.innerHTML = html;
    const elements = new Set(["A", "B", "BLOCKQUOTE", "BR", "CODE", "DEL", "EM", "H1", "H2", "H3",
      "H4", "H5", "H6", "HR", "I", "LI", "OL", "P", "PRE", "S", "STRONG", "TABLE", "TBODY",
      "TD", "TH", "THEAD", "TR", "UL"]);

    for (const element of content.content.querySelectorAll("*")) {
      if (!elements.has(element.tagName)) {
        element.replaceWith(document.createTextNode(element.textContent));
        continue;
      }

      const href = element.tagName === "A" ? element.getAttribute("href") : null;
      const codeClass = element.tagName === "CODE" ? element.className.match(/^language-[a-zA-Z0-9_-]+$/)?.[0] : null;
      for (const attribute of Array.from(element.attributes)) {
        element.removeAttribute(attribute.name);
      }
      if (codeClass) {
        element.className = codeClass;
      }
      if (href && URL.canParse(href, baseUrl)) {
        const link = new URL(href, baseUrl);
        if (link.protocol === "http:" || link.protocol === "https:" || link.protocol === window.location.protocol && link.protocol === "file:") {
          element.href = link.href;
        }
      }
    }

    return content.innerHTML;
  }

  function scrollToChapter(root, fragment) {
    for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      const match = heading.textContent.match(/^(\d+\.\d+)(?![\d.])/);
      if (match) {
        heading.id = `hoofdstuk-${match[1]}`;
      }
    }

    const chapter = document.getElementById(fragment.slice(1));
    if (chapter && root.contains(chapter)) {
      requestAnimationFrame(function () { chapter.scrollIntoView({ block: "start" }); });
    }
  }

  function renderMarkdown(root, markdown, fragment = "") {
    const settings = extractMarkdownSettings(markdown);
    const effectiveOrientation = getEffectiveOrientation(root.dataset.repertoireOrientation || settings.orientation);
    const linkedSource = root.dataset.linkedSource;
    markdownBasePath = normalizeBasePath(settings.basePath || linkedSource);

    const html = DOMPurify.sanitize(window.marked.parse(settings.content, { headerIds: true, mangle: false }), {FORBID_TAGS:["style", "form", "input", "button"]});
    root.innerHTML = DOMPurify.sanitize(injectBoards(linkedSource ? renderLinkedMarkup(html, linkedSource) : html, effectiveOrientation), {ADD_TAGS:["cg-container", "cg-board", "coords", "piece", "square"]});
    mountBoards(root);
    injectInlineSequenceBoards(root, effectiveOrientation);
    bindBoardInteractions(root);
    attachPgnLinkHandlers(root);
    scrollToChapter(root, fragment);
  }

  function bindOrientationControl(root) {
    const control = document.querySelector("[data-board-orientation]");

    if (!control) {
      return;
    }

    updateBoardOrientation(control.value);
    control.addEventListener("change", function () {
      updateBoardOrientation(control.value);

      if (root.dataset.currentMarkdown) {
        renderMarkdown(root, root.dataset.currentMarkdown);
      }
    });
  }

  async function loadMarkdown(markdownPath) {
    const response = await fetch(markdownPath);

    if (!response.ok) {
      throw new Error(`Kan markdown niet laden: ${markdownPath}`);
    }

    return response.text();
  }

  function setupFilePicker(root) {
    const picker = document.querySelector("[data-markdown-picker]");

    if (!picker) {
      return;
    }

    picker.hidden = false;
    picker.addEventListener("change", function (event) {
      const input = event.target;
      const file = input.files && input.files[0];

      if (!file) {
        return;
      }

      const reader = new FileReader();
      reader.onload = function () {
        const markdown = String(reader.result || "");

        window.RepertoireViewer.open(markdown, `Geladen uit lokaal bestand: ${file.name}`, { source: "local" });
      };
      reader.onerror = function () {
        root.innerHTML = "<p><strong>Viewer-fout:</strong> kon lokaal markdownbestand niet lezen.</p>";
        document.dispatchEvent(new CustomEvent("viewer:show-document", { detail: "markdown" }));
      };
      reader.readAsText(file, "utf-8");
    });
  }

  async function main() {
    const root = document.querySelector("[data-markdown-root]");
    const params = new URLSearchParams(window.location.search);
    const linkedChapter = params.has("pgn") || params.has("source") ? null : chapterSources.get(params.get("document"));
    const markdownPath = linkedChapter?.path || document.body.dataset.markdown;
    const isFileProtocol = window.location.protocol === "file:";
    const status = document.querySelector("[data-viewer-status]");

    if (!root) {
      return;
    }

    setupFilePicker(root);
    bindOrientationControl(root);

    if (linkedChapter) {
      const payload = params.get("markdown");
      if (payload) {
        window.RepertoireViewer.open(decodeBase64Unicode(payload), linkedChapter.title, {
          source: "link",
          linkedSource: new URL(linkedChapter.path, window.location.href).href,
          orientation: repertoireOrientationFromPath(linkedChapter.path),
          fragment: window.location.hash,
        });
        return;
      }
    }

    if (isFileProtocol) {
      if (status) {
        status.textContent = linkedChapter
          ? `Kies ${linkedChapter.path.split("/").pop()}. De viewer springt daarna naar de gevraagde paragraaf.`
          : "Kies hieronder handmatig een .md-bestand.";
      }
      return;
    }

    if (!markdownPath) {
      if (status) {
        status.textContent = "Kies hieronder een .md-bestand, of stel een standaardbron in via data-markdown.";
      }
      root.textContent = "Open een bestand uit OneDrive of kies een .md-bestand op je telefoon.";
      return;
    }

    try {
      const markdown = await loadMarkdown(markdownPath);
      window.RepertoireViewer.open(markdown, `Automatisch geladen: ${markdownPath}`, {
        source: "link",
        linkedSource: linkedChapter ? new URL(markdownPath, window.location.href).href : "",
        orientation: linkedChapter ? repertoireOrientationFromPath(markdownPath) : null,
        fragment: window.location.hash,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Onbekende viewer-fout";
      root.textContent = "Viewer-fout: " + message;
      if (status) {
        status.textContent = "Kies hieronder handmatig een .md-bestand.";
      }
    }
  }

  window.RepertoireViewer = {open(markdown, label, {
    source = "onedrive", orientation = null, path = "", linkedSource = "", fragment = "",
  } = {}) {
    const root = document.querySelector('[data-markdown-root]');
    const control = document.querySelector("[data-board-orientation]");
    if (orientation && control) {
      control.value = "auto";
      updateBoardOrientation(control.value);
    }
    function renderDocument(anchor = "") {
      root.dataset.oneDrive = String(source === "onedrive");
      root.dataset.archiveZip = String(source === "zip");
      root.dataset.linkedSource = linkedSource;
      root.dataset.documentPath = path;
      root.dataset.currentMarkdown = markdown;
      root.dataset.repertoireOrientation = orientation || "";
      renderMarkdown(root, markdown, anchor);
      document.querySelector('[data-viewer-status]').textContent = label;
    }
    renderDocument(fragment);
    const shouldScroll = document.dispatchEvent(new CustomEvent("viewer:show-document", {
      detail: { type: "markdown", restore: renderDocument, url: source === "link" ? window.location.href : "" },
      cancelable: true,
    }));
    if (shouldScroll && source !== "local") root.scrollIntoView({ block: "start" });
  }};
  main();
})();
