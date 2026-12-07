(function () {
  const switcher = document.querySelector("[data-mobile-view-switch]");
  const browserPane = document.querySelector("[data-browse-pane]");
  const viewerPane = document.querySelector("[data-view-pane]");
  const documents = Array.from(viewerPane.querySelectorAll("[data-document-pane]"));
  const buttons = Array.from(switcher.querySelectorAll("[data-mobile-view]"));
  const scrollPositions = { browse: 0, view: 0 };
  const entries = [{ pane: "browse", scroll: 0 }];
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

  function navigate(next) {
    entries.splice(++activeIndex, Infinity, next);
    history.pushState({ repertoireView: activeIndex }, "");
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
    if (entries[index]) {
      activeIndex = index;
      show(entries[index]);
    }
  });
  document.addEventListener("viewer:show-document", event => {
    openedDocument = typeof event.detail === "string" ? { type: event.detail } : event.detail;
    navigate({ pane: "view", document: openedDocument, scroll: 0 });
    event.preventDefault();
    buttons.find(button => button.dataset.mobileView === "view").focus({ preventScroll: true });
  });
  switcher.hidden = false;
})();
