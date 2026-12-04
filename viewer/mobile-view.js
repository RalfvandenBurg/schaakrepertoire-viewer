(function () {
  const switcher = document.querySelector("[data-mobile-view-switch]");
  const browserPane = document.querySelector("[data-browse-pane]");
  const viewerPane = document.querySelector("[data-view-pane]");
  const documents = Array.from(viewerPane.querySelectorAll("[data-document-pane]"));
  const buttons = Array.from(switcher.querySelectorAll("[data-mobile-view]"));
  const scrollPositions = { browse: 0, view: 0 };
  let active = "browse";

  function show(next, openedDocument = false) {
    if (active === next && !openedDocument) return;
    if (active !== next) scrollPositions[active] = window.scrollY;
    if (openedDocument) scrollPositions.view = 0;
    active = next;
    browserPane.hidden = next !== "browse";
    viewerPane.hidden = next !== "view";
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.mobileView === active));
    }
    window.scrollTo(0, scrollPositions[next]);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => show(button.dataset.mobileView));
  }
  document.addEventListener("viewer:show-document", event => {
    for (const pane of documents) {
      pane.hidden = pane.dataset.documentPane !== event.detail;
    }
    show("view", true);
    event.preventDefault();
    buttons.find(button => button.dataset.mobileView === "view").focus({ preventScroll: true });
  });
  switcher.hidden = false;
})();
