(function () {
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
    if (kind === "mate") return (score > 0 ? "+" : "−") + "M" + Math.abs(score);
    return scoreFormat.format(score / 100);
  }

  window.createPgnAnalysis = function () {
    const score = document.querySelector("[data-pgn-engine-score]");
    const toggle = document.querySelector("[data-pgn-engine-toggle]");
    const variants = document.querySelector("[data-pgn-engine-variants]");
    const lines = document.querySelector("[data-pgn-engine-lines]");
    const status = document.querySelector("[data-pgn-engine-status]");
    const viewPane = document.querySelector("[data-view-pane]");
    const pgnPane = score.closest('[data-document-pane="pgn"]');
    const supported = !!(window.Worker && window.WebAssembly);
    let fen = null;
    let enabled = supported;
    let activation = 0;
    let starting = false;
    let worker = null;
    let ready = false;
    let active = null;
    let scheduledSearch;
    let startupTimeout;

    function clearLines(message) {
      lines.replaceChildren();
      status.textContent = message;
      status.hidden = false;
    }

    function renderLines() {
      lines.replaceChildren();
      for (const [, entry] of [...active.lines].sort((a, b) => a[0] - b[0])) {
        const chess = new window.Chess();
        if (!chess.load(active.fen)) continue;
        const moves = [];
        for (const uci of entry.pv) {
          const number = chess.fen().split(" ")[5];
          const move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
          if (!move) break;
          moves.push(move.color === "w" ? `${number}.${move.san}`
            : moves.length === 0 ? `${number}...${move.san}` : move.san);
        }
        if (!moves.length) continue;
        const item = document.createElement("li");
        const evaluation = document.createElement("strong");
        evaluation.textContent = entry.value;
        const depth = document.createElement("span");
        depth.className = "pgn-engine-depth";
        depth.textContent = `Diepte ${entry.depth}`;
        const continuation = document.createElement("span");
        continuation.className = "pgn-engine-continuation";
        continuation.tabIndex = 0;
        const sourceFen = active.fen;
        const pv = entry.pv.slice(0, moves.length);
        continuation.title = moves.join(" ");
        moves.forEach((label, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "pgn-engine-move";
          button.textContent = label;
          button.title = "Speel de enginevariant tot en met " + label;
          button.addEventListener("click", () => window.PgnViewer?.playEngineLine(sourceFen, pv, index + 1));
          if (index) continuation.append(" ");
          continuation.appendChild(button);
        });
        item.append(evaluation, depth, continuation);
        lines.appendChild(item);
      }
      status.hidden = lines.children.length > 0;
    }

    function showScore(value, description) {
      score.textContent = value;
      score.title = description;
      score.setAttribute("aria-label", description + (variants.hidden ? " Enginevarianten tonen." : " Enginevarianten verbergen."));
    }

    function setButton() {
      toggle.disabled = !fen || !supported;
      toggle.textContent = enabled ? "Stop engine" : "Start engine";
      toggle.setAttribute("aria-pressed", String(enabled));
    }

    function canAnalyze() {
      return enabled && fen && !document.hidden && !viewPane.hidden && !pgnPane.hidden;
    }

    function stopWorker() {
      activation++;
      starting = false;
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
      showScore("—", "Stockfish kon in deze browser niet worden gestart.");
      clearLines("Stockfish kon in deze browser niet worden gestart.");
    }

    function queueSearch() {
      clearTimeout(scheduledSearch);
      if (!canAnalyze() || !ready || active) return;

      scheduledSearch = setTimeout(function () {
        const chess = new window.Chess();
        chess.load(fen);
        if (chess.in_checkmate()) {
          showScore("Mat", "Mat voor " + (chess.turn() === "w" ? "zwart." : "wit."));
          clearLines("Matstelling: er zijn geen vervolgzetten.");
          return;
        }
        if (chess.in_draw()) {
          showScore(scoreFormat.format(0), "Remise, evaluatie 0,00 vanuit wit.");
          clearLines("Remisestelling.");
          return;
        }

        active = { fen, depth: 0, stopping: false, lines: new Map() };
        worker.postMessage("setoption name MultiPV value " + (variants.hidden ? 1 : 3));
        worker.postMessage("position fen " + fen);
        worker.postMessage("go movetime 1200");
      }, 120);
    }

    function readEngineLine(message) {
      if (message === "uciok") {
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
          if (!finished.depth) {
            showScore("—", "Geen engine-evaluatie beschikbaar.");
            clearLines("Geen enginevarianten beschikbaar.");
          }
        } else {
          queueSearch();
        }
        return;
      }
      if (!active || active.stopping || active.fen !== fen) return;

      const depth = Number(/\bdepth (\d+)\b/.exec(message)?.[1]);
      const evaluation = /\bscore (cp|mate) (-?\d+)\b/.exec(message);
      const rank = Number(/\bmultipv (\d+)\b/.exec(message)?.[1] || 1);
      if (!depth || depth < (active.lines.get(rank)?.depth || 0) || !evaluation || /\b(?:upperbound|lowerbound)\b/.test(message)) return;
      const value = describeScore(evaluation[1], Number(evaluation[2]), active.fen.split(" ")[1] === "w");
      if (rank === 1) {
        active.depth = depth;
        showScore(value, "Stockfish 19 Lite, diepte " + depth + ", evaluatie " + value + " vanuit wit.");
      }
      const pv = /\bpv ((?:[a-h][1-8][a-h][1-8][qrbn]?\s*)+)$/.exec(message)?.[1];
      if (pv) {
        active.lines.set(rank, { depth, value, pv: pv.trim().split(/\s+/) });
        renderLines();
      }
    }

    async function startWorker() {
      const version = ++activation;
      starting = true;
      showScore("—", "Stockfish laden…");
      try {
        await loadEngineAsset();
        if (version !== activation) return;
        starting = false;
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
    }

    function syncEngine() {
      if (!canAnalyze()) {
        if (worker || starting) stopWorker();
        return;
      }
      if (!worker && !starting) startWorker();
      else queueSearch();
    }

    toggle.addEventListener("click", function () {
      enabled = !enabled;
      setButton();
      if (!enabled) {
        showScore("—", "Engine uit.");
        clearLines("Engine uit. Kies Start engine om varianten te bekijken.");
      } else clearLines("Stockfish rekent…");
      syncEngine();
    });
    score.addEventListener("click", function () {
      variants.hidden = !variants.hidden;
      score.setAttribute("aria-expanded", String(!variants.hidden));
      showScore(score.textContent, score.title);
      if (!canAnalyze()) return;
      clearLines("Stockfish rekent…");
      if (active && !active.stopping) {
        active.stopping = true;
        worker.postMessage("stop");
      }
      syncEngine();
    });
    const visibility = new MutationObserver(syncEngine);
    visibility.observe(viewPane, { attributes: true, attributeFilter: ["hidden"] });
    visibility.observe(pgnPane, { attributes: true, attributeFilter: ["hidden"] });
    document.addEventListener("visibilitychange", syncEngine);

    if (!supported) {
      showScore("—", "Deze browser ondersteunt de lokale engine niet.");
      clearLines("Deze browser ondersteunt de lokale engine niet.");
    }
    setButton();
    return function setPosition(position) {
      if (position === fen) return;
      fen = position;
      setButton();
      if (enabled) showScore("—", fen ? "Stockfish rekent…" : "Kies een partij.");
      clearLines(!supported ? "Deze browser ondersteunt de lokale engine niet."
        : !enabled ? "Engine uit. Kies Start engine om varianten te bekijken."
        : fen ? "Stockfish rekent…" : "Kies een partij.");
      if (active && !active.stopping) {
        active.stopping = true;
        worker.postMessage("stop");
      }
      syncEngine();
    };
  };
})();
