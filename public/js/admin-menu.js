const adminSidebar = document.querySelector(".admin-sidebar");
const menuToggle = document.querySelector(".admin-menu-toggle");

if (adminSidebar && menuToggle) {
  const menuLabel = menuToggle.querySelector("span");
  const menuIcon = menuToggle.querySelector("path");

  function setMenu(open) {
    adminSidebar.classList.toggle("menu-open", open);
    menuToggle.setAttribute("aria-expanded", String(open));

    menuLabel.textContent = open ? "Close" : "Menu";

    menuIcon.setAttribute(
      "d",
      open
        ? "M6 6l12 12M18 6L6 18"
        : "M4 6h16M4 12h16M4 18h16"
    );
  }

  adminSidebar.classList.add("menu-ready");
  setMenu(false);

  menuToggle.addEventListener("click", () => {
    setMenu(!adminSidebar.classList.contains("menu-open"));
  });

  document.addEventListener("keydown", (event) => {
    if (
      event.key === "Escape" &&
      adminSidebar.classList.contains("menu-open")
    ) {
      setMenu(false);
      menuToggle.focus();
    }
  });
}