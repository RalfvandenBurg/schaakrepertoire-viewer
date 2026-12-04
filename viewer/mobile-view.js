(function () {
  const switcher = document.querySelector("[data-mobile-view-switch]");
  const shell = switcher.closest(".viewer-shell");
  const buttons = Array.from(switcher.querySelectorAll("[data-mobile-view]"));
  const oneDrive = shell.querySelector("[data-onedrive]");
  const zip = shell.querySelector("[data-repertoire-zip]");
  const mobile = window.matchMedia("(max-width: 700px)");
  const scrollPositions = { browse: 0, view: 0 };
  let active = "browse";

  function updateLayout() {
    if (mobile.matches) {
      shell.dataset.mobileActive = active;
      if (zip.nextElementSibling === oneDrive) zip.before(oneDrive);
    } else {
      delete shell.dataset.mobileActive;
      if (oneDrive.nextElementSibling === zip) oneDrive.before(zip);
    }
    for (const button of buttons) {
      button.setAttribute("aria-pressed", String(button.dataset.mobileView === active));
    }
  }

  function show(next, openedDocument = false) {
    if (active === next && !openedDocument) return;
    if (mobile.matches && active !== next) scrollPositions[active] = window.scrollY;
    if (openedDocument) scrollPositions.view = 0;
    active = next;
    updateLayout();
    if (mobile.matches) window.scrollTo(0, scrollPositions[next]);
  }

  for (const button of buttons) {
    button.addEventListener("click", () => show(button.dataset.mobileView));
  }
  document.addEventListener("viewer:show-document", event => {
    show("view", true);
    if (mobile.matches) {
      event.preventDefault();
      buttons.find(button => button.dataset.mobileView === "view").focus({ preventScroll: true });
    }
  });
  mobile.addEventListener("change", updateLayout);
  updateLayout();
})();
