(function () {
  const maxLines = 3;
  const assetUrl = new URL("stockfish-19-lite-single.browser.js", document.currentScript.src);
  const scoreFormat = new Intl.NumberFormat("nl-NL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero"
  });
  let assetLoad;

  function loadEngineAsset() {
    if (assetLoad) return assetLoad;
    assetLoad = new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      const timeout = setTimeout(fail, 12000);
      function fail() {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("Stockfish laden mislukt"));
      }
      script.src = assetUrl;
      script.onload = function () {
        clearTimeout(timeout);
        script.remove();
        if (window.createStockfish19Worker) resolve();
        else fail();
      };
      script.onerror = fail;
      document.head.append(script);
    }).catch(function (error) {
      assetLoad = null;
      throw error;
    });
    return assetLoad;
  }

  function describeScore(kind, value, whiteToMove) {
    const score = whiteToMove ? value : -value;
    if (kind === "mate") {
      return "Mat voor " + (score > 0 ? "wit" : "zwart") + " in " + Math.abs(score);
    }
    return scoreFormat.format(score / 100);
  }

  function describeMoves(fen, uciMoves) {
    const chess = new window.Chess();
    chess.load(fen);
    let moveNumber = Number(fen.split(" ")[5]);
    const notation = [];
    for (const [index, uci] of uciMoves.slice(0, 8).entries()) {
      const turn = chess.turn();
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci[4]
      });
      if (!move) break;
      const prefix = turn === "w" ? moveNumber + ". " : index === 0 ? moveNumber + "... " : "";
      notation.push(prefix + move.san);
      if (turn === "b") moveNumber++;
    }
    return notation.join(" ");
  }

  window.createPgnAnalysis = function () {
    const panel = document.querySelector("[data-pgn-engine]");
    const toggle = panel.querySelector("button");
    const status = panel.querySelector("[data-engine-status]");
    const lines = panel.querySelector("ol");
    const supported = !!(window.Worker && window.WebAssembly);
    let fen = null;
    let enabled = false;
    let activation = 0;
    let worker = null;
    let ready = false;
    let active = null;
    let scheduledSearch;
    let startupTimeout;

    function setButton() {
      toggle.disabled = !fen || !supported;
      toggle.textContent = enabled ? "Stop engine" : "Start engine";
      toggle.setAttribute("aria-pressed", String(enabled));
    }

    function stopWorker() {
      clearTimeout(scheduledSearch);
      clearTimeout(startupTimeout);
      worker?.terminate();
      worker = null;
      ready = false;
      active = null;
    }

    function showFailure() {
      stopWorker();
      enabled = false;
      setButton();
      lines.replaceChildren();
      status.textContent = "Stockfish kon in deze browser niet worden gestart.";
    }

    function showLines(search) {
      const rows = [];
      for (let rank = 1; rank <= search.lineCount; rank++) {
        const { score, variation } = search.results.get(rank);
        const row = document.createElement("li");
        const evaluation = document.createElement("strong");
        evaluation.textContent = score;
        const moves = document.createElement("span");
        moves.textContent = variation;
        row.append(evaluation, " ", moves);
        rows.push(row);
      }
      lines.replaceChildren(...rows);
    }

    function queueSearch() {
      clearTimeout(scheduledSearch);
      if (!enabled || !ready || !fen || active) return;

      scheduledSearch = setTimeout(function () {
        const chess = new window.Chess();
        chess.load(fen);
        if (chess.in_checkmate() || chess.in_draw()) {
          status.textContent = chess.in_checkmate() ? "Mat. Geen vervolgzetten." : "Remise.";
          return;
        }

        const lineCount = Math.min(maxLines, chess.moves().length);
        active = { fen, lineCount, depth: 0, results: new Map(), stopping: false };
        status.textContent = "Stockfish 19 rekent…";
        worker.postMessage("position fen " + fen);
        worker.postMessage("go movetime 1200");
      }, 120);
    }

    function readEngineLine(message) {
      if (message === "uciok") {
        worker.postMessage("setoption name MultiPV value " + maxLines);
        worker.postMessage("isready");
        return;
      }
      if (message === "readyok") {
        clearTimeout(startupTimeout);
        ready = true;
        queueSearch();
        return;
      }
      if (message.startsWith("bestmove ")) {
        const finished = active;
        active = null;
        if (finished && finished.fen === fen && !finished.stopping) {
          status.textContent = finished.shownDepth
            ? "Stockfish 19 Lite · diepte " + finished.shownDepth + " · vanuit wit"
            : "Geen enginevarianten beschikbaar.";
        } else {
          queueSearch();
        }
        return;
      }
      if (!active || active.stopping || active.fen !== fen) return;

      const depth = Number(/\bdepth (\d+)\b/.exec(message)?.[1]);
      const rank = Number(/\bmultipv (\d+)\b/.exec(message)?.[1]);
      const score = /\bscore (cp|mate) (-?\d+)\b/.exec(message);
      const pv = /\bpv (.+)$/.exec(message);
      if (!depth || !rank || rank > active.lineCount || !score || !pv) return;

      if (depth < active.depth) return;
      if (depth > active.depth) {
        active.depth = depth;
        active.results.clear();
      }
      active.results.set(rank, {
        score: describeScore(score[1], Number(score[2]), active.fen.split(" ")[1] === "w"),
        variation: describeMoves(active.fen, pv[1].trim().split(/\s+/))
      });
      if (active.results.size === active.lineCount) {
        active.shownDepth = depth;
        showLines(active);
        status.textContent = "Stockfish 19 Lite · diepte " + depth + " · vanuit wit · rekent…";
      }
    }

    toggle.addEventListener("click", async function () {
      const version = ++activation;
      if (enabled) {
        enabled = false;
        stopWorker();
        setButton();
        lines.replaceChildren();
        status.textContent = "Engine uit.";
        return;
      }

      enabled = true;
      setButton();
      status.textContent = "Stockfish laden…";
      try {
        await loadEngineAsset();
        if (version !== activation) return;
        const engine = window.createStockfish19Worker();
        worker = engine;
        engine.onmessage = function (event) {
          if (worker === engine && typeof event.data === "string") readEngineLine(event.data);
        };
        engine.onerror = function (event) {
          if (worker === engine) {
            event.preventDefault();
            showFailure();
          }
        };
        startupTimeout = setTimeout(showFailure, 12000);
        engine.postMessage("uci");
      } catch {
        if (version === activation) showFailure();
      }
    });

    if (!supported) status.textContent = "Deze browser ondersteunt de lokale engine niet.";
    setButton();
    return function setPosition(position) {
      if (position === fen) return;
      fen = position;
      setButton();
      if (!enabled) return;
      lines.replaceChildren();
      status.textContent = fen ? (ready ? "Stockfish rekent…" : "Stockfish laden…") : "Kies een partij.";
      if (active && !active.stopping) {
        active.stopping = true;
        worker.postMessage("stop");
      }
      queueSearch();
    };
  };
})();
