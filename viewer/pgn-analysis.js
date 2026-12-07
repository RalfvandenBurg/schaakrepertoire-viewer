(function () {
  const escapeHeader = value => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ");
  const comment = value => value ? "{ " + String(value).replace(/[{}]/g, character => character === "{" ? "[" : "]") + " }" : "";

  function serialize(games, { notes = "", commentAt = () => undefined } = {}) {
    return games.map((game, gameIndex) => {
      const headers = { Event: game.title, Site: "?", Date: "????.??.??", Round: "?", White: "?", Black: "?", Result: "*", ...game.headers };
      headers.AnalysisRequest = "Partijanalyse gevraagd";
      if (!/^(1-0|0-1|1\/2-1\/2|\*)$/.test(headers.Result)) headers.Result = "*";
      const standard = new globalThis.Chess().fen();
      if (game.root.fen !== standard) {
        headers.SetUp = "1";
        headers.FEN = game.root.fen;
      }
      function annotation(node, path) {
        const replacement = commentAt(gameIndex, path);
        if (replacement !== undefined && replacement !== node.comment) return comment(replacement);
        return (node.rawComments?.length ? node.rawComments : [node.comment]).map(comment).filter(Boolean).join(" ");
      }
      function move(node, path) {
        return [node.label, ...(node.nags || []).map(nag => "$" + nag), annotation(node, path)].filter(Boolean).join(" ");
      }
      function continuation(parent, path) {
        const [main, ...alternatives] = parent.children;
        if (!main) return "";
        const mainPath = path.concat(main.san);
        return [move(main, mainPath), ...alternatives.map(node => {
          const branch = path.concat(node.san);
          return "( " + [move(node, branch), continuation(node, branch)].filter(Boolean).join(" ") + " )";
        }), continuation(main, mainPath)].filter(Boolean).join(" ");
      }
      const headerText = Object.entries(headers).map(([key, value]) => `[${key} "${escapeHeader(value)}"]`).join("\n");
      const moves = [notes && comment("Analyseverzoek: " + notes), annotation(game.root, []), continuation(game.root, []), headers.Result].filter(Boolean).join(" ");
      return headerText + "\n\n" + moves;
    }).join("\n\n") + "\n";
  }

  globalThis.PgnAnalysis = { serialize };
})();
