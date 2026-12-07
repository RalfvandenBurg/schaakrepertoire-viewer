(function () {
  const sources = ["local", "zip", "onedrive"];

  function parse(address) {
    const params = new URL(address).searchParams;
    if (params.get("stelling") !== "1") return null;
    const source = params.get("bron");
    const path = params.get("bestand") || "";
    const game = Number(params.get("partij"));
    const title = params.get("naam");
    const start = params.get("begin");
    const moves = (params.get("lijn") || "").split(" ").filter(Boolean);
    const orientation = params.get("bord");
    if (!sources.includes(source) || !title || !start || !params.has("partij") ||
        !Number.isSafeInteger(game) || game < 0 ||
        !["white", "black"].includes(orientation) ||
        (path && path.split("/").some(part => !part || part === "." || part === ".." || /[\\\u0000-\u001f]/.test(part))) ||
        (source !== "local" && !/\.pgn$/i.test(path)) ||
        moves.some(move => !/^(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?$/.test(move))) {
      return null;
    }
    return { source, path, game, title, start, moves, orientation };
  }

  function url(address, position) {
    const link = new URL("./index.html", address);
    link.search = new URLSearchParams({
      stelling: "1",
      bron: position.source,
      bestand: position.path,
      partij: position.game,
      naam: position.title,
      begin: position.start,
      lijn: position.moves.join(" "),
      bord: position.orientation,
    });
    return link.href;
  }

  function findGame(games, position) {
    function findLine(game) {
      if (game?.title !== position.title || game.root.fen !== position.start) return null;
      const line = [game.root];
      for (const move of position.moves) {
        const node = line.at(-1).children.find(child => child.san === move);
        if (!node) return null;
        line.push(node);
      }
      return line;
    }

    const preferred = findLine(games[position.game]);
    if (preferred) return { index: position.game, line: preferred };
    const matches = [];
    games.forEach((game, index) => {
      const line = findLine(game);
      if (line) matches.push({ index, line });
    });
    return matches.length === 1 ? matches[0] : null;
  }

  function question(position, labels, fen, link, text = "") {
    return [
      `Partij — ${position.title}`,
      position.path && `Bestand — ${position.path}`,
      `Zet — ${labels.at(-1) || "Startstelling"}`,
      labels.length && `Variant — ${labels.join(" ")}`,
      `FEN — ${fen}`,
      `Link — ${link}`,
    ].filter(Boolean).join("\n") + "\n\nMijn vraag\n" + (text ? text + "\n" : "");
  }

  globalThis.RepertoirePosition = { parse, url, findGame, question };
})();
