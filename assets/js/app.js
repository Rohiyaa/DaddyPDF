"use strict";

const toolCards = Array.from(document.querySelectorAll(".tool-card"));
const filterButtons = Array.from(document.querySelectorAll(".filter-button"));
const searchInput = document.querySelector("#tool-search");
const noResults = document.querySelector("#no-results");
const resultsMessage = document.querySelector("#results-message");
const resetButton = document.querySelector(".reset-button");
const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector("#primary-nav");
const yearLabel = document.querySelector("#current-year");
let activeFilter = "all";

function updateTools() {
    const query = searchInput.value.trim().toLowerCase();
    let visibleCount = 0;

    toolCards.forEach((card) => {
        const matchesCategory = activeFilter === "all" || card.dataset.category === activeFilter;
        const matchesQuery = !query || `${card.dataset.search} ${card.textContent}`.toLowerCase().includes(query);
        const isVisible = matchesCategory && matchesQuery;

        card.hidden = !isVisible;
        if (isVisible) visibleCount += 1;
    });

    noResults.hidden = visibleCount > 0;
    resultsMessage.textContent = query || activeFilter !== "all"
        ? `${visibleCount} ${visibleCount === 1 ? "tool" : "tools"} found`
        : "";
}

filterButtons.forEach((button) => {
    button.addEventListener("click", () => {
        activeFilter = button.dataset.filter;
        filterButtons.forEach((item) => {
            const isSelected = item === button;
            item.classList.toggle("selected", isSelected);
            item.setAttribute("aria-pressed", String(isSelected));
        });
        updateTools();
    });
});

searchInput.addEventListener("input", updateTools);

resetButton.addEventListener("click", () => {
    searchInput.value = "";
    activeFilter = "all";
    filterButtons.forEach((button) => {
        const isSelected = button.dataset.filter === "all";
        button.classList.toggle("selected", isSelected);
        button.setAttribute("aria-pressed", String(isSelected));
    });
    updateTools();
    searchInput.focus();
});

document.addEventListener("keydown", (event) => {
    const target = event.target;
    const isTyping = target instanceof HTMLElement
        && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

    if (event.key === "/" && !isTyping) {
        event.preventDefault();
        searchInput.focus();
    }

    if (event.key === "Escape" && document.activeElement === searchInput) {
        searchInput.value = "";
        updateTools();
        searchInput.blur();
    }
});

menuToggle.addEventListener("click", () => {
    const isOpen = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Open navigation" : "Close navigation");
    primaryNav.classList.toggle("open", !isOpen);
});

primaryNav.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) {
        primaryNav.classList.remove("open");
        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.setAttribute("aria-label", "Open navigation");
    }
});

yearLabel.textContent = String(new Date().getFullYear());

// Lazy tool workspace loader — keeps initial page load ultra-light.
let toolsBundlePromise = null;
const toolModal = document.querySelector("#tool-modal");
const toolModalBody = document.querySelector("#tool-modal-body");
const toolModalTitle = document.querySelector("#tool-modal-title");
const toolModalTag = document.querySelector("#tool-modal-tag");
const toolModalIcon = document.querySelector("#tool-modal-icon");

const TOOL_PREVIEW_META = {
    merge: { title: "Merge PDF", tag: "ORGANIZE", icon: "#icon-merge", color: "icon-lilac" },
    split: { title: "Split PDF", tag: "ORGANIZE", icon: "#icon-split", color: "icon-peach" },
    reorder: { title: "Reorder PDF", tag: "ORGANIZE", icon: "#icon-reorder", color: "icon-lilac" },
    compress: { title: "Compress PDF", tag: "OPTIMIZE", icon: "#icon-compress", color: "icon-mint" },
    "docx-to-pdf": { title: "DOCX to PDF", tag: "CONVERT", icon: "#icon-doc", color: "icon-blue" },
    "image-to-pdf": { title: "Image to PDF", tag: "CONVERT", icon: "#icon-image", color: "icon-yellow" }
};

function loadClassicScript(src) {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector(`script[data-lazy-src="${src}"]`);
        if (existing) {
            if (existing.dataset.loaded === "true") return resolve();
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = src;
        script.async = true;
        script.dataset.lazySrc = src;
        script.addEventListener("load", () => {
            script.dataset.loaded = "true";
            resolve();
        }, { once: true });
        script.addEventListener("error", () => reject(new Error(`Failed to load ${src}`)), { once: true });
        document.head.appendChild(script);
    });
}

function ensureToolsLoaded() {
    if (!toolsBundlePromise) {
        toolsBundlePromise = loadClassicScript("assets/js/tools-core.js")
            .then(() => loadClassicScript("assets/js/tools-handlers.js"))
            .catch((error) => {
                toolsBundlePromise = null;
                throw error;
            });
    }
    return toolsBundlePromise;
}

function showOpeningShell(toolId) {
    const meta = TOOL_PREVIEW_META[toolId];
    if (!meta || !toolModal) return;
    toolModalTag.textContent = meta.tag;
    toolModalTitle.textContent = meta.title;
    toolModalIcon.className = `tool-icon ${meta.color}`;
    toolModalIcon.innerHTML = `<svg aria-hidden="true"><use href="${meta.icon}"></use></svg>`;
    toolModalBody.innerHTML = `<div class="loading-state"><span class="spinner" aria-hidden="true"></span><span>Loading ${meta.title} locally in your browser...</span></div>`;
    toolModal.hidden = false;
    document.body.classList.add("modal-open");
}

function openTool(toolId, triggerEl) {
    if (!TOOL_PREVIEW_META[toolId]) return;
    showOpeningShell(toolId);
    ensureToolsLoaded()
        .then(() => {
            if (window.DaddyPDFTools) {
                window.DaddyPDFTools.open(toolId, triggerEl);
            }
        })
        .catch((error) => {
            toolModalBody.innerHTML = `<div class="banner banner-error"><svg aria-hidden="true"><use href="#icon-warning"></use></svg><div><p class="banner-title">Could not load tool</p><p>${error.message}. Please make sure the <code>assets</code> folder is present next to <code>index.html</code>.</p></div></div>`;
        });
}

// Allow closing the shell even before lazy scripts finish loading.
if (toolModal) {
    toolModal.addEventListener("click", (event) => {
        if (event.target instanceof Element && event.target.closest("[data-close-modal]")) {
            if (window.DaddyPDFTools && typeof window.DaddyPDFTools.close === "function") {
                window.DaddyPDFTools.close();
            } else {
                toolModal.hidden = true;
                document.body.classList.remove("modal-open");
            }
        }
    });
}

toolCards.forEach((card) => {
    const toolId = card.dataset.tool;
    if (!toolId) return;
    card.addEventListener("click", (event) => {
        const target = event.target;
        if (target instanceof HTMLAnchorElement) return;
        const triggerBtn = card.querySelector("[data-open-tool]") || card;
        openTool(toolId, triggerBtn);
    });
});
