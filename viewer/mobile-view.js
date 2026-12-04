(function () {
  const switcher = document.querySelector("[data-mobile-view-switch]");
  const shell = switcher.closest(".viewer-shell");
  const buttons = Array.from(switcher.querySelectorAll("[data-mobile-view]"));
  const oneDrive = shell.querySelector("[data-onedrive]");
  const zip = shell.querySelector("[data-repertoire-zip]");
  const scrollPositions = { browse: 0, view: 0 };
  let active = "browse";

  function updateLayout() {
    shell.dataset.mobileActive = active;
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.mobileView === active));
    }
  }

  function show(next, openedDocument = false) {
    if (active === next && !openedDocument) return;
    if (active !== next) scrollPositions[active] = window.scrollY;
    if (openedDocument) scrollPositions.view = 0;
    active = next;
    updateLayout();
    window.scrollTo(0, scrollPositions[next]);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => show(button.dataset.mobileView));
  }
  document.addEventListener("viewer:show-document", event => {
    show("view", true);
    event.preventDefault();
    buttons.find(button => button.dataset.mobileView === "view").focus({ preventScroll: true });
  });
  zip.before(oneDrive);
  updateLayout();
})();
