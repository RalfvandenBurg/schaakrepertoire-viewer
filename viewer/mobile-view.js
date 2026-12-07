(function () {
  const switcher = document.querySelector("[data-mobile-view-switch]");
  const browserPane = document.querySelector("[data-browse-pane]");
  const viewerPane = document.querySelector("[data-view-pane]");
  const documents = Array.from(viewerPane.querySelectorAll("[data-document-pane]"));
  const buttons = Array.from(switcher.querySelectorAll("[data-mobile-view]"));
  const scrollPositions = { browse: 0, view: 0 };
  const entries = [{ pane: "browse", scroll: 0 }];
  const homeUrl = new URL("./index.html", window.location.href).href;
  let active = entries[0];
  let activeIndex = 0;
  let openedDocument;

  history.replaceState({ repertoireView: 0 }, "");

  function show(next) {
    if (next === active) return;
    active.scroll = scrollPositions[active.pane] = window.scrollY;
    active = next;
    browserPane.hidden = next.pane !== "browse";
    viewerPane.hidden = next.pane !== "view";
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.mobileView === next.pane));
    }
    if (next.pane === "view" && next.document) {
      if (openedDocument !== next.document) next.document.restore?.();
      openedDocument = next.document;
      for (const pane of documents) {
        pane.hidden = pane.dataset.documentPane !== openedDocument.type;
      }
    }
    window.scrollTo(0, next.scroll);
  }

  function navigate(next, replace = false) {
    if (!replace) activeIndex += 1;
    entries.splice(activeIndex, Infinity, next);
    const url = next.pane === "view" ? next.document?.url || homeUrl : homeUrl;
    if (replace) history.replaceState({ repertoireView: activeIndex }, "", url);
    else history.pushState({ repertoireView: activeIndex }, "", url);
    show(next);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const pane = button.dataset.mobileView;
      if (pane === active.pane) return;
      navigate({ pane, document: openedDocument, scroll: scrollPositions[pane] });
    });
  }
  window.addEventListener("popstate", event => {
    const index = event.state?.repertoireView;
    const entry = entries[index];
    if (entry && index !== activeIndex) {
      activeIndex = index;
      show(entry);
      if (entry.pane === "view" && entry.document?.type === "pgn" &&
          entry.document.url && entry.document.url !== window.location.href) {
        history.replaceState(event.state, "", entry.document.url);
      }
    }
  });
  document.addEventListener("viewer:show-document", event => {
    openedDocument = typeof event.detail === "string" ? { type: event.detail } : event.detail;
    navigate({ pane: "view", document: openedDocument, scroll: 0 }, openedDocument.replace === true);
    event.preventDefault();
    buttons.find(button => button.dataset.mobileView === "view").focus({ preventScroll: true });
  });
  document.addEventListener("viewer:update-url", event => {
    if (active.pane === "view" && active.document === event.detail) {
      history.replaceState(history.state, "", event.detail.url);
    }
  });
  switcher.hidden = false;
})();
