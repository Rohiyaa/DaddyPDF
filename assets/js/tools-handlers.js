"use strict";

(function () {
    const C = window.DaddyPDFCore;

    function isPdfFile(file) {
        return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    }

    function isDocxFile(file) {
        return /\.docx$/i.test(file.name)
            || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }

    function isImageFile(file) {
        return /^image\/(jpeg|jpg|png|webp|gif|bmp)$/i.test(file.type)
            || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name);
    }

    function showError(host, message) {
        host.innerHTML = "";
        host.appendChild(C.makeBanner("error", "Something went wrong", `<p>${C.escapeHtml(message)}</p>`));
    }

    function clearHost(host) {
        host.innerHTML = "";
    }

    // ─────────────────────────────────────────────────────────────
    // 1. MERGE PDF
    // ─────────────────────────────────────────────────────────────
    C.registerTool({
        id: "merge",
        title: "Merge PDF",
        tag: "ORGANIZE",
        icon: "icon-merge",
        color: "icon-lilac",
        mount(container) {
            const files = []; // { id, file, name, size, buffer, pageCount, loading, error }
            let nextId = 1;
            let activeToken = null;
            let resultBlob = null;
            let resultName = "merged.pdf";

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <h3 class="tool-panel-title">Files to combine</h3>
                    <span class="tool-meta" id="merge-summary"></span>
                </div>
                <ul class="file-list" id="merge-list"></ul>
                <div class="field-grid tool-section">
                    <div class="field">
                        <label for="merge-output-name">Output filename</label>
                        <input class="text-input" id="merge-output-name" type="text" value="merged.pdf" placeholder="merged.pdf">
                    </div>
                </div>
                <div class="tool-actions">
                    <button class="btn btn-secondary" type="button" id="merge-clear">Clear all</button>
                    <div class="tool-actions-group">
                        <button class="btn btn-primary" type="button" id="merge-run">${C.iconSvg("icon-merge")}<span>Merge PDFs</span></button>
                    </div>
                </div>
            `;

            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alertHost, dropHost, workspace);

            const listEl = panel.querySelector("#merge-list");
            const summaryEl = panel.querySelector("#merge-summary");
            const outputInput = panel.querySelector("#merge-output-name");
            const runBtn = panel.querySelector("#merge-run");
            const clearBtn = panel.querySelector("#merge-clear");

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: ".pdf,application/pdf",
                    multiple: true,
                    compact: files.length > 0,
                    title: files.length > 0 ? "Add more PDF files" : "Drop PDF files here or click to browse",
                    subtitle: files.length > 0 ? "Drag files below to set their order" : "Select 2 or more PDF files. Processed locally in your browser.",
                    onFiles: handleFiles
                }));
            }

            function updateSummary() {
                const knownPages = files.reduce((sum, f) => sum + (f.pageCount || 0), 0);
                const totalSize = files.reduce((sum, f) => sum + f.size, 0);
                const pagePart = knownPages > 0 ? ` · ${knownPages} page${knownPages === 1 ? "" : "s"}` : "";
                summaryEl.textContent = `${files.length} file${files.length === 1 ? "" : "s"}${pagePart} · ${C.formatBytes(totalSize)}`;
                runBtn.disabled = files.length < 2 || files.some((f) => f.loading);
            }

            function renderList() {
                workspace.hidden = files.length === 0;
                renderDropzone();
                listEl.innerHTML = "";

                files.forEach((item, index) => {
                    const li = document.createElement("li");
                    li.className = "file-item";
                    li.draggable = true;
                    const pageLabel = item.loading
                        ? "Reading pages..."
                        : item.error
                            ? item.error
                            : `${item.pageCount} page${item.pageCount === 1 ? "" : "s"}`;

                    li.innerHTML = `
                        <div class="file-item-info">
                            <span class="file-badge">${index + 1}</span>
                            <div class="file-text">
                                <p class="file-name" title="${C.escapeHtml(item.name)}">${C.escapeHtml(item.name)}</p>
                                <p class="file-meta">${C.formatBytes(item.size)} · ${C.escapeHtml(pageLabel)}</p>
                            </div>
                        </div>
                        <div class="file-item-controls">
                            <button class="icon-btn" type="button" data-move="up" title="Move up" ${index === 0 ? "disabled" : ""}>${C.iconSvg("icon-up")}</button>
                            <button class="icon-btn" type="button" data-move="down" title="Move down" ${index === files.length - 1 ? "disabled" : ""}>${C.iconSvg("icon-down")}</button>
                            <button class="icon-btn danger" type="button" data-remove="true" title="Remove file">${C.iconSvg("icon-trash")}</button>
                        </div>
                    `;

                    li.querySelector('[data-move="up"]').addEventListener("click", () => {
                        if (index > 0) {
                            const [moved] = files.splice(index, 1);
                            files.splice(index - 1, 0, moved);
                            resultHost.innerHTML = "";
                            renderList();
                        }
                    });
                    li.querySelector('[data-move="down"]').addEventListener("click", () => {
                        if (index < files.length - 1) {
                            const [moved] = files.splice(index, 1);
                            files.splice(index + 1, 0, moved);
                            resultHost.innerHTML = "";
                            renderList();
                        }
                    });
                    li.querySelector("[data-remove]").addEventListener("click", () => {
                        files.splice(index, 1);
                        resultHost.innerHTML = "";
                        renderList();
                    });

                    listEl.appendChild(li);
                });

                updateSummary();
            }

            C.enableDragSort(listEl, ".file-item", (from, to) => {
                const [moved] = files.splice(from, 1);
                files.splice(to, 0, moved);
                resultHost.innerHTML = "";
                renderList();
            });

            async function handleFiles(incoming) {
                clearHost(alertHost);
                resultHost.innerHTML = "";
                const valid = incoming.filter(isPdfFile);
                const skipped = incoming.length - valid.length;
                if (skipped > 0) {
                    alertHost.appendChild(C.makeBanner("warn", "Some files skipped", `<p>Only PDF files are accepted (${skipped} skipped).</p>`));
                }
                if (!valid.length) return;

                const added = valid.map((file) => ({
                    id: nextId++,
                    file,
                    name: file.name,
                    size: file.size,
                    buffer: null,
                    pageCount: 0,
                    loading: true,
                    error: null
                }));
                files.push(...added);
                renderList();

                for (const entry of added) {
                    try {
                        const buffer = await entry.file.arrayBuffer();
                        entry.buffer = buffer;
                        const info = await C.runPdfTask("inspect", { buffer });
                        entry.pageCount = info.pageCount;
                    } catch (err) {
                        entry.error = /encrypt/i.test(String(err.message)) ? "Password-protected" : "Could not read PDF";
                    } finally {
                        entry.loading = false;
                        renderList();
                    }
                    await C.yieldToUI();
                }
            }

            clearBtn.addEventListener("click", () => {
                if (activeToken) activeToken.cancel();
                files.length = 0;
                resultBlob = null;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                progress.hide();
                renderList();
            });

            runBtn.addEventListener("click", async () => {
                if (files.length < 2) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                const bad = files.find((f) => !f.buffer || f.error);
                if (bad) {
                    showError(alertHost, `Please remove "${bad.name}" (${bad.error || "unreadable file"}) before merging.`);
                    return;
                }

                const rawName = C.sanitizeFilename(outputInput.value, "merged.pdf");
                resultName = /\.pdf$/i.test(rawName) ? rawName : `${rawName}.pdf`;

                activeToken = C.createCancelToken();
                runBtn.disabled = true;
                clearBtn.disabled = true;
                progress.start("Starting merge...", activeToken);

                try {
                    const res = await C.runPdfTask(
                        "merge",
                        { files: files.map((f) => ({ name: f.name, buffer: f.buffer })) },
                        {
                            token: activeToken,
                            onProgress: (pct, label) => progress.update(pct, label)
                        }
                    );
                    resultBlob = new Blob([res.bytes], { type: "application/pdf" });
                    progress.hide();
                    resultHost.appendChild(C.makeResultBox({
                        title: "Merged PDF is ready",
                        meta: resultName,
                        stats: [`${res.pageCount} pages`, C.formatBytes(resultBlob.size)],
                        downloadLabel: "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName)
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not merge PDFs.");
                    }
                } finally {
                    activeToken = null;
                    clearBtn.disabled = false;
                    updateSummary();
                }
            });

            renderList();

            return () => {
                if (activeToken) activeToken.cancel();
                files.length = 0;
                resultBlob = null;
            };
        }
    });

    // ─────────────────────────────────────────────────────────────
    // 2. SPLIT PDF
    // ─────────────────────────────────────────────────────────────
    C.registerTool({
        id: "split",
        title: "Split PDF",
        tag: "ORGANIZE",
        icon: "icon-split",
        color: "icon-peach",
        mount(container) {
            let sourceFile = null;
            let sourceBuffer = null;
            let pageCount = 0;
            let splitMode = "ranges"; // "ranges" | "every"
            let pdfDoc = null;
            let previewVisible = false;
            const selectedPages = new Set();
            let activeToken = null;
            let previewToken = null;
            let resultBlob = null;
            let resultName = "split.pdf";
            let thumbObserver = null;

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <div>
                        <h3 class="tool-panel-title" id="split-file-name">document.pdf</h3>
                        <span class="tool-meta" id="split-file-meta"></span>
                    </div>
                    <button class="btn btn-soft btn-sm" type="button" id="split-toggle-preview">Show page previews</button>
                </div>

                <div class="segmented-control" role="radiogroup" aria-label="Split method">
                    <button class="mode-option active" type="button" data-mode="ranges">
                        <strong>Custom page ranges</strong>
                        <span>Pick specific pages like 1-3, 5, 7-9</span>
                    </button>
                    <button class="mode-option" type="button" data-mode="every">
                        <strong>Split every N pages</strong>
                        <span>Break evenly into smaller PDFs</span>
                    </button>
                </div>

                <div class="tool-section" id="split-ranges-box">
                    <div class="field">
                        <label for="split-range-input">Pages or ranges</label>
                        <input class="text-input" id="split-range-input" type="text" placeholder="e.g. 1-3, 5, 7-9">
                        <span class="field-hint" id="split-range-hint">Separate multiple groups with commas.</span>
                    </div>
                    <div class="tool-section" style="margin-top:10px;">
                        <label class="checkbox-label">
                            <input type="checkbox" id="split-combine-check">
                            <span>Combine selected ranges into a single PDF instead of separate files</span>
                        </label>
                    </div>
                </div>

                <div class="tool-section" id="split-every-box" hidden>
                    <div class="field" style="max-width:240px;">
                        <label for="split-every-input">Pages per file</label>
                        <input class="text-input" id="split-every-input" type="number" min="1" value="1">
                        <span class="field-hint" id="split-every-hint"></span>
                    </div>
                </div>

                <div class="tool-section" id="split-preview-wrap" hidden>
                    <p class="field-hint" style="margin:0 0 8px;">Click pages to select them into the range input.</p>
                    <div class="thumb-grid" id="split-thumb-grid"></div>
                </div>

                <div class="tool-actions">
                    <span class="tool-meta" id="split-output-summary"></span>
                    <button class="btn btn-primary" type="button" id="split-run">${C.iconSvg("icon-split")}<span>Split PDF</span></button>
                </div>
            `;

            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alertHost, dropHost, workspace);

            const fileNameEl = panel.querySelector("#split-file-name");
            const fileMetaEl = panel.querySelector("#split-file-meta");
            const togglePreviewBtn = panel.querySelector("#split-toggle-preview");
            const modeBtns = Array.from(panel.querySelectorAll("[data-mode]"));
            const rangesBox = panel.querySelector("#split-ranges-box");
            const everyBox = panel.querySelector("#split-every-box");
            const rangeInput = panel.querySelector("#split-range-input");
            const rangeHint = panel.querySelector("#split-range-hint");
            const combineCheck = panel.querySelector("#split-combine-check");
            const everyInput = panel.querySelector("#split-every-input");
            const everyHint = panel.querySelector("#split-every-hint");
            const previewWrap = panel.querySelector("#split-preview-wrap");
            const thumbGrid = panel.querySelector("#split-thumb-grid");
            const outputSummary = panel.querySelector("#split-output-summary");
            const runBtn = panel.querySelector("#split-run");

            function destroyPreview() {
                if (previewToken) {
                    previewToken.cancel();
                    previewToken = null;
                }
                if (thumbObserver) {
                    thumbObserver.disconnect();
                    thumbObserver = null;
                }
                thumbGrid.querySelectorAll("canvas").forEach(C.releaseCanvas);
                thumbGrid.innerHTML = "";
                if (pdfDoc) {
                    try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
                    pdfDoc = null;
                }
            }

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: ".pdf,application/pdf",
                    multiple: false,
                    compact: Boolean(sourceFile),
                    title: sourceFile ? "Choose a different PDF" : "Drop a PDF file here or click to browse",
                    subtitle: sourceFile ? "Current selections will be reset" : "Extract specific pages or split into equal parts.",
                    onFiles: (files) => handleFile(files[0])
                }));
            }

            function computePlan() {
                if (!pageCount) return { groups: [], error: null, outputMode: "separate" };
                if (splitMode === "ranges") {
                    const parsed = C.parsePageRanges(rangeInput.value, pageCount);
                    return {
                        groups: parsed.groups,
                        error: parsed.error,
                        outputMode: combineCheck.checked ? "combined" : "separate"
                    };
                }
                const n = Math.max(1, Math.min(pageCount, Math.floor(Number(everyInput.value) || 1)));
                return {
                    groups: C.buildEveryNGroups(pageCount, n),
                    error: null,
                    outputMode: "separate"
                };
            }

            function updateSummary() {
                const plan = computePlan();
                if (splitMode === "ranges") {
                    rangeHint.textContent = plan.error || `Valid range · Pages 1-${pageCount} available.`;
                    rangeHint.style.color = plan.error ? "#b93838" : "";
                } else {
                    const count = plan.groups.length;
                    everyHint.textContent = `Creates ${count} PDF file${count === 1 ? "" : "s"}.`;
                }

                if (!pageCount || plan.error || !plan.groups.length) {
                    outputSummary.textContent = "";
                    runBtn.disabled = true;
                    return;
                }

                runBtn.disabled = false;
                if (plan.outputMode === "combined") {
                    const total = plan.groups.reduce((sum, g) => sum + g.pages.length, 0);
                    outputSummary.textContent = `Output: 1 PDF (${total} page${total === 1 ? "" : "s"})`;
                } else if (plan.groups.length === 1) {
                    outputSummary.textContent = `Output: 1 PDF (${plan.groups[0].pages.length} page${plan.groups[0].pages.length === 1 ? "" : "s"})`;
                } else {
                    outputSummary.textContent = `Output: ZIP with ${plan.groups.length} PDFs`;
                }
            }

            function syncRangeFromSelection() {
                const sorted = Array.from(selectedPages).sort((a, b) => a - b);
                if (!sorted.length) {
                    rangeInput.value = "";
                    updateSummary();
                    return;
                }
                const ranges = [];
                let start = sorted[0];
                let prev = sorted[0];
                for (let i = 1; i < sorted.length; i += 1) {
                    if (sorted[i] === prev + 1) {
                        prev = sorted[i];
                    } else {
                        ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
                        start = sorted[i];
                        prev = sorted[i];
                    }
                }
                ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
                rangeInput.value = ranges.join(", ");
                if (splitMode !== "ranges") setMode("ranges");
                updateSummary();
            }

            function setMode(nextMode) {
                splitMode = nextMode;
                modeBtns.forEach((btn) => btn.classList.toggle("active", btn.dataset.mode === nextMode));
                rangesBox.hidden = nextMode !== "ranges";
                everyBox.hidden = nextMode !== "every";
                resultHost.innerHTML = "";
                updateSummary();
            }

            async function ensurePreviewsRendered() {
                if (!sourceBuffer) return;
                previewWrap.hidden = false;
                togglePreviewBtn.textContent = "Hide page previews";
                if (thumbGrid.children.length > 0) return;

                previewToken = C.createCancelToken();
                const localToken = previewToken;
                thumbGrid.innerHTML = "";
                const cards = [];

                for (let p = 1; p <= pageCount; p += 1) {
                    const card = document.createElement("div");
                    card.className = `thumb-card selectable${selectedPages.has(p) ? " selected" : ""}`;
                    card.dataset.page = String(p);
                    card.innerHTML = `
                        <div class="thumb-preview">
                            <span class="thumb-badge">${p}</span>
                            <span class="thumb-placeholder">Page ${p}</span>
                        </div>
                        <div class="thumb-label"><span>Page ${p}</span></div>
                    `;
                    card.addEventListener("click", () => {
                        if (selectedPages.has(p)) selectedPages.delete(p);
                        else selectedPages.add(p);
                        card.classList.toggle("selected", selectedPages.has(p));
                        syncRangeFromSelection();
                    });
                    thumbGrid.appendChild(card);
                    cards.push(card);
                }

                try {
                    pdfDoc = await C.openPdfJsDocument(sourceBuffer);
                } catch (_) {
                    showError(alertHost, "Could not render page previews, but you can still split by typing page ranges.");
                    return;
                }

                const queue = [];
                let rendering = false;

                async function processQueue() {
                    if (rendering) return;
                    rendering = true;
                    while (queue.length > 0 && !localToken.cancelled && pdfDoc) {
                        const card = queue.shift();
                        if (card.dataset.rendered === "true") continue;
                        card.dataset.rendered = "true";
                        const p = Number(card.dataset.page);
                        try {
                            const page = await pdfDoc.getPage(p);
                            if (localToken.cancelled) break;
                            const vp1 = page.getViewport({ scale: 1 });
                            const scale = Math.min(130 / vp1.width, 165 / vp1.height, 0.5);
                            const viewport = page.getViewport({ scale });
                            const canvas = document.createElement("canvas");
                            canvas.width = Math.max(1, Math.floor(viewport.width));
                            canvas.height = Math.max(1, Math.floor(viewport.height));
                            const ctx = canvas.getContext("2d", { alpha: false });
                            await page.render({ canvasContext: ctx, viewport }).promise;
                            if (localToken.cancelled) {
                                C.releaseCanvas(canvas);
                                break;
                            }
                            const previewEl = card.querySelector(".thumb-preview");
                            const placeholder = previewEl.querySelector(".thumb-placeholder");
                            if (placeholder) placeholder.remove();
                            previewEl.appendChild(canvas);
                            page.cleanup();
                        } catch (_) {
                            // Keep placeholder text
                        }
                        await C.yieldToUI();
                    }
                    rendering = false;
                }

                if ("IntersectionObserver" in window) {
                    thumbObserver = new IntersectionObserver((entries) => {
                        entries.forEach((entry) => {
                            if (entry.isIntersecting) {
                                const card = entry.target;
                                if (card.dataset.rendered !== "true") {
                                    queue.push(card);
                                }
                                thumbObserver.unobserve(card);
                            }
                        });
                        processQueue();
                    }, { root: thumbGrid, rootMargin: "160px" });
                    cards.forEach((card) => thumbObserver.observe(card));
                } else {
                    queue.push(...cards.slice(0, 30));
                    processQueue();
                }
            }

            async function handleFile(file) {
                if (!file) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                if (!isPdfFile(file)) {
                    showError(alertHost, "Please choose a valid PDF file.");
                    return;
                }
                destroyPreview();
                previewVisible = false;
                togglePreviewBtn.textContent = "Show page previews";
                previewWrap.hidden = true;
                selectedPages.clear();

                try {
                    const buffer = await file.arrayBuffer();
                    const info = await C.runPdfTask("inspect", { buffer });
                    sourceFile = file;
                    sourceBuffer = buffer;
                    pageCount = info.pageCount;
                    fileNameEl.textContent = file.name;
                    fileMetaEl.textContent = `${pageCount} page${pageCount === 1 ? "" : "s"} · ${C.formatBytes(file.size)}`;
                    rangeInput.value = pageCount > 1 ? `1-${Math.min(pageCount, Math.ceil(pageCount / 2))}` : "1";
                    everyInput.max = String(pageCount);
                    everyInput.value = "1";
                    workspace.hidden = false;
                    renderDropzone();
                    updateSummary();
                } catch (err) {
                    sourceFile = null;
                    sourceBuffer = null;
                    pageCount = 0;
                    workspace.hidden = true;
                    renderDropzone();
                    showError(alertHost, /encrypt/i.test(String(err.message))
                        ? "This PDF is password-protected or encrypted. Remove the password first."
                        : `Could not read PDF: ${err.message}`);
                }
            }

            modeBtns.forEach((btn) => btn.addEventListener("click", () => setMode(btn.dataset.mode)));
            rangeInput.addEventListener("input", () => { resultHost.innerHTML = ""; updateSummary(); });
            combineCheck.addEventListener("change", () => { resultHost.innerHTML = ""; updateSummary(); });
            everyInput.addEventListener("input", () => { resultHost.innerHTML = ""; updateSummary(); });

            togglePreviewBtn.addEventListener("click", () => {
                previewVisible = !previewVisible;
                if (previewVisible) {
                    ensurePreviewsRendered();
                } else {
                    previewWrap.hidden = true;
                    togglePreviewBtn.textContent = "Show page previews";
                }
            });

            runBtn.addEventListener("click", async () => {
                const plan = computePlan();
                if (!sourceBuffer || plan.error || !plan.groups.length) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                activeToken = C.createCancelToken();
                runBtn.disabled = true;
                progress.start("Splitting PDF...", activeToken);

                try {
                    const res = await C.runPdfTask(
                        "split",
                        {
                            buffer: sourceBuffer,
                            groups: plan.groups,
                            outputMode: plan.outputMode,
                            baseName: C.sanitizeFilename(C.stripExt(sourceFile.name), "split")
                        },
                        {
                            token: activeToken,
                            onProgress: (pct, label) => progress.update(pct, label)
                        }
                    );
                    resultBlob = new Blob([res.bytes], { type: res.mime });
                    resultName = res.filename;
                    progress.hide();
                    resultHost.appendChild(C.makeResultBox({
                        title: res.fileCount > 1 ? "Split archive is ready" : "Extracted PDF is ready",
                        meta: resultName,
                        stats: [
                            `${res.fileCount} file${res.fileCount === 1 ? "" : "s"}`,
                            `${res.pageCount} page${res.pageCount === 1 ? "" : "s"}`,
                            C.formatBytes(resultBlob.size)
                        ],
                        downloadLabel: res.mime === "application/zip" ? "Download ZIP" : "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName)
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not split PDF.");
                    }
                } finally {
                    activeToken = null;
                    updateSummary();
                }
            });

            renderDropzone();

            return () => {
                if (activeToken) activeToken.cancel();
                destroyPreview();
                sourceBuffer = null;
                resultBlob = null;
            };
        }
    });

    // ─────────────────────────────────────────────────────────────
    // 3. REORDER PDF
    // ─────────────────────────────────────────────────────────────
    C.registerTool({
        id: "reorder",
        title: "Reorder PDF",
        tag: "ORGANIZE",
        icon: "icon-reorder",
        color: "icon-lilac",
        mount(container) {
            let sourceFile = null;
            let sourceBuffer = null;
            let pages = []; // { pageNumber, rotation, removed }
            let pdfDoc = null;
            let thumbObserver = null;
            let previewToken = null;
            let activeToken = null;
            let resultBlob = null;
            let resultName = "reordered.pdf";
            const thumbCache = new Map(); // pageNumber -> dataURL

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <div>
                        <h3 class="tool-panel-title" id="reorder-file-name">document.pdf</h3>
                        <span class="tool-meta" id="reorder-summary"></span>
                    </div>
                    <div class="tool-actions-group">
                        <button class="btn btn-secondary btn-sm" type="button" id="reorder-reverse">Reverse</button>
                        <button class="btn btn-secondary btn-sm" type="button" id="reorder-rotate-all">${C.iconSvg("icon-rotate")}<span>Rotate all</span></button>
                        <button class="btn btn-secondary btn-sm" type="button" id="reorder-reset">Reset</button>
                    </div>
                </div>
                <p class="field-hint" style="margin:0 0 10px;">Drag pages to reorder, use arrows on touch/keyboard, rotate 90°, or remove pages.</p>
                <div class="thumb-grid" id="reorder-grid"></div>
                <div class="tool-actions">
                    <span class="tool-meta" id="reorder-active-count"></span>
                    <button class="btn btn-primary" type="button" id="reorder-run">${C.iconSvg("icon-download")}<span>Save reordered PDF</span></button>
                </div>
            `;

            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alertHost, dropHost, workspace);

            const fileNameEl = panel.querySelector("#reorder-file-name");
            const summaryEl = panel.querySelector("#reorder-summary");
            const activeCountEl = panel.querySelector("#reorder-active-count");
            const gridEl = panel.querySelector("#reorder-grid");
            const reverseBtn = panel.querySelector("#reorder-reverse");
            const rotateAllBtn = panel.querySelector("#reorder-rotate-all");
            const resetBtn = panel.querySelector("#reorder-reset");
            const runBtn = panel.querySelector("#reorder-run");

            function destroyPreview() {
                if (previewToken) {
                    previewToken.cancel();
                    previewToken = null;
                }
                if (thumbObserver) {
                    thumbObserver.disconnect();
                    thumbObserver = null;
                }
                thumbCache.clear();
                if (pdfDoc) {
                    try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
                    pdfDoc = null;
                }
            }

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: ".pdf,application/pdf",
                    multiple: false,
                    compact: Boolean(sourceFile),
                    title: sourceFile ? "Choose a different PDF" : "Drop a PDF file here or click to browse",
                    subtitle: sourceFile ? "Replaces the current page list" : "Drag and drop pages into any order, rotate, or delete.",
                    onFiles: (files) => handleFile(files[0])
                }));
            }

            function updateCounts() {
                const kept = pages.filter((p) => !p.removed).length;
                const removed = pages.length - kept;
                summaryEl.textContent = `${pages.length} total pages · ${C.formatBytes(sourceFile ? sourceFile.size : 0)}`;
                activeCountEl.textContent = removed > 0 ? `${kept} kept · ${removed} removed` : `${kept} pages in output`;
                runBtn.disabled = kept === 0;
            }

            function renderGrid() {
                if (thumbObserver) thumbObserver.disconnect();
                gridEl.innerHTML = "";
                const queue = [];
                let rendering = false;

                async function pumpQueue() {
                    if (rendering || !pdfDoc || !previewToken) return;
                    const token = previewToken;
                    rendering = true;
                    while (queue.length > 0 && !token.cancelled && pdfDoc) {
                        const pageNumber = queue.shift();
                        if (thumbCache.has(pageNumber)) continue;
                        try {
                            const page = await pdfDoc.getPage(pageNumber);
                            if (token.cancelled) break;
                            const vp1 = page.getViewport({ scale: 1 });
                            const scale = Math.min(130 / vp1.width, 165 / vp1.height, 0.45);
                            const viewport = page.getViewport({ scale });
                            const canvas = document.createElement("canvas");
                            canvas.width = Math.max(1, Math.floor(viewport.width));
                            canvas.height = Math.max(1, Math.floor(viewport.height));
                            const ctx = canvas.getContext("2d", { alpha: false });
                            await page.render({ canvasContext: ctx, viewport }).promise;
                            const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
                            C.releaseCanvas(canvas);
                            page.cleanup();
                            if (token.cancelled) break;
                            thumbCache.set(pageNumber, dataUrl);
                            const livePreview = gridEl.querySelector(`[data-orig-page="${pageNumber}"] .thumb-preview`);
                            if (livePreview) {
                                const placeholder = livePreview.querySelector(".thumb-placeholder");
                                if (placeholder) placeholder.remove();
                                const img = document.createElement("img");
                                img.src = dataUrl;
                                img.alt = `Page ${pageNumber}`;
                                const entry = pages.find((x) => x.pageNumber === pageNumber);
                                if (entry && entry.rotation) {
                                    img.style.transform = `rotate(${entry.rotation}deg)`;
                                }
                                livePreview.appendChild(img);
                            }
                        } catch (_) {
                            // Keep placeholder
                        }
                        await C.yieldToUI();
                    }
                    rendering = false;
                }

                pages.forEach((entry, index) => {
                    const card = document.createElement("div");
                    card.className = `thumb-card${entry.removed ? " removed" : ""}`;
                    card.draggable = true;
                    card.dataset.origPage = String(entry.pageNumber);

                    const cachedUrl = thumbCache.get(entry.pageNumber);
                    const previewInner = cachedUrl
                        ? `<img src="${cachedUrl}" alt="Page ${entry.pageNumber}" style="transform:rotate(${entry.rotation}deg)">`
                        : `<span class="thumb-placeholder">Page ${entry.pageNumber}</span>`;

                    card.innerHTML = `
                        <div class="thumb-preview">
                            <span class="thumb-badge">${entry.removed ? "Removed" : index + 1}</span>
                            ${previewInner}
                        </div>
                        <div class="thumb-label">
                            <span>Orig. ${entry.pageNumber}</span>
                            ${entry.rotation ? `<span>${entry.rotation}°</span>` : ""}
                        </div>
                        <div class="thumb-controls">
                            <button class="icon-btn" type="button" data-act="left" title="Move left" ${index === 0 ? "disabled" : ""}>${C.iconSvg("icon-left")}</button>
                            <button class="icon-btn" type="button" data-act="right" title="Move right" ${index === pages.length - 1 ? "disabled" : ""}>${C.iconSvg("icon-right")}</button>
                            <button class="icon-btn" type="button" data-act="rotate" title="Rotate 90°">${C.iconSvg("icon-rotate")}</button>
                            <button class="icon-btn ${entry.removed ? "" : "danger"}" type="button" data-act="toggle" title="${entry.removed ? "Restore page" : "Remove page"}">${C.iconSvg(entry.removed ? "icon-undo" : "icon-trash")}</button>
                        </div>
                    `;

                    card.querySelector('[data-act="left"]').addEventListener("click", () => {
                        if (index > 0) {
                            const [m] = pages.splice(index, 1);
                            pages.splice(index - 1, 0, m);
                            resultHost.innerHTML = "";
                            renderGrid();
                        }
                    });
                    card.querySelector('[data-act="right"]').addEventListener("click", () => {
                        if (index < pages.length - 1) {
                            const [m] = pages.splice(index, 1);
                            pages.splice(index + 1, 0, m);
                            resultHost.innerHTML = "";
                            renderGrid();
                        }
                    });
                    card.querySelector('[data-act="rotate"]').addEventListener("click", () => {
                        entry.rotation = (entry.rotation + 90) % 360;
                        resultHost.innerHTML = "";
                        renderGrid();
                    });
                    card.querySelector('[data-act="toggle"]').addEventListener("click", () => {
                        entry.removed = !entry.removed;
                        resultHost.innerHTML = "";
                        renderGrid();
                    });

                    gridEl.appendChild(card);

                    if (!cachedUrl && pdfDoc && !("IntersectionObserver" in window)) {
                        queue.push(entry.pageNumber);
                    }
                });

                if (pdfDoc && "IntersectionObserver" in window) {
                    thumbObserver = new IntersectionObserver((entries) => {
                        entries.forEach((ioEntry) => {
                            if (ioEntry.isIntersecting) {
                                const pageNumber = Number(ioEntry.target.dataset.origPage);
                                if (!thumbCache.has(pageNumber)) {
                                    queue.push(pageNumber);
                                }
                                thumbObserver.unobserve(ioEntry.target);
                            }
                        });
                        pumpQueue();
                    }, { root: gridEl, rootMargin: "160px" });

                    gridEl.querySelectorAll(".thumb-card").forEach((card) => {
                        const pNum = Number(card.dataset.origPage);
                        if (!thumbCache.has(pNum)) thumbObserver.observe(card);
                    });
                } else {
                    pumpQueue();
                }

                updateCounts();
            }

            C.enableDragSort(gridEl, ".thumb-card", (from, to) => {
                const [moved] = pages.splice(from, 1);
                pages.splice(to, 0, moved);
                resultHost.innerHTML = "";
                renderGrid();
            });

            async function handleFile(file) {
                if (!file) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                if (!isPdfFile(file)) {
                    showError(alertHost, "Please choose a valid PDF file.");
                    return;
                }
                destroyPreview();
                try {
                    const buffer = await file.arrayBuffer();
                    const info = await C.runPdfTask("inspect", { buffer });
                    sourceFile = file;
                    sourceBuffer = buffer;
                    pages = Array.from({ length: info.pageCount }, (_, i) => ({
                        pageNumber: i + 1,
                        rotation: 0,
                        removed: false
                    }));
                    fileNameEl.textContent = file.name;
                    workspace.hidden = false;
                    renderDropzone();

                    previewToken = C.createCancelToken();
                    renderGrid();
                    try {
                        pdfDoc = await C.openPdfJsDocument(sourceBuffer);
                        renderGrid();
                    } catch (_) {
                        alertHost.appendChild(C.makeBanner("warn", "Thumbnails unavailable", "<p>You can still reorder and save pages using their page numbers.</p>"));
                    }
                } catch (err) {
                    sourceFile = null;
                    sourceBuffer = null;
                    pages = [];
                    workspace.hidden = true;
                    renderDropzone();
                    showError(alertHost, /encrypt/i.test(String(err.message))
                        ? "This PDF is password-protected or encrypted. Remove the password first."
                        : `Could not read PDF: ${err.message}`);
                }
            }

            reverseBtn.addEventListener("click", () => {
                pages.reverse();
                resultHost.innerHTML = "";
                renderGrid();
            });
            rotateAllBtn.addEventListener("click", () => {
                pages.forEach((p) => { if (!p.removed) p.rotation = (p.rotation + 90) % 360; });
                resultHost.innerHTML = "";
                renderGrid();
            });
            resetBtn.addEventListener("click", () => {
                pages.sort((a, b) => a.pageNumber - b.pageNumber);
                pages.forEach((p) => { p.rotation = 0; p.removed = false; });
                resultHost.innerHTML = "";
                renderGrid();
            });

            runBtn.addEventListener("click", async () => {
                const kept = pages.filter((p) => !p.removed);
                if (!sourceBuffer || !kept.length) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                resultName = `${C.sanitizeFilename(C.stripExt(sourceFile.name), "document")}-reordered.pdf`;

                activeToken = C.createCancelToken();
                runBtn.disabled = true;
                progress.start("Reordering PDF...", activeToken);

                try {
                    const res = await C.runPdfTask(
                        "reorder",
                        {
                            buffer: sourceBuffer,
                            items: kept.map((p) => ({ pageNumber: p.pageNumber, rotation: p.rotation }))
                        },
                        {
                            token: activeToken,
                            onProgress: (pct, label) => progress.update(pct, label)
                        }
                    );
                    resultBlob = new Blob([res.bytes], { type: "application/pdf" });
                    progress.hide();
                    resultHost.appendChild(C.makeResultBox({
                        title: "Reordered PDF is ready",
                        meta: resultName,
                        stats: [`${res.pageCount} pages`, C.formatBytes(resultBlob.size)],
                        downloadLabel: "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName)
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not reorder PDF.");
                    }
                } finally {
                    activeToken = null;
                    updateCounts();
                }
            });

            renderDropzone();

            return () => {
                if (activeToken) activeToken.cancel();
                destroyPreview();
                sourceBuffer = null;
                resultBlob = null;
            };
        }
    });

    // ─────────────────────────────────────────────────────────────
    // 4. COMPRESS PDF
    // ─────────────────────────────────────────────────────────────
    C.registerTool({
        id: "compress",
        title: "Compress PDF",
        tag: "OPTIMIZE",
        icon: "icon-compress",
        color: "icon-mint",
        mount(container) {
            let sourceFile = null;
            let sourceBuffer = null;
            let pageCount = 0;
            let mode = "balanced"; // "lossless" | "balanced" | "strong"
            let activeToken = null;
            let resultBlob = null;
            let resultName = "compressed.pdf";

            const PRESETS = {
                balanced: { scale: 1.45, quality: 0.68 },
                strong: { scale: 1.1, quality: 0.50 }
            };

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <div>
                        <h3 class="tool-panel-title" id="compress-file-name">document.pdf</h3>
                        <span class="tool-meta" id="compress-file-meta"></span>
                    </div>
                </div>

                <div class="radio-group" role="radiogroup" aria-label="Compression level">
                    <button class="mode-option" type="button" data-mode="lossless">
                        <strong>Smart Optimize</strong>
                        <span>Keeps crisp vector text & searchability. Mild savings.</span>
                    </button>
                    <button class="mode-option active" type="button" data-mode="balanced">
                        <strong>Balanced</strong>
                        <span>Smaller file, clear readability. Rasterizes pages.</span>
                    </button>
                    <button class="mode-option" type="button" data-mode="strong">
                        <strong>Strong</strong>
                        <span>Smallest file for email & uploads. Lower sharpness.</span>
                    </button>
                </div>

                <div class="tool-section" id="compress-options-raster">
                    <div class="field-grid">
                        <div class="field">
                            <label for="compress-quality">JPEG quality</label>
                            <div class="range-row">
                                <input id="compress-quality" type="range" min="30" max="90" step="2" value="68">
                                <span class="range-value" id="compress-quality-val">68%</span>
                            </div>
                        </div>
                        <div class="field">
                            <label for="compress-scale">Render resolution</label>
                            <div class="range-row">
                                <input id="compress-scale" type="range" min="80" max="200" step="10" value="140">
                                <span class="range-value" id="compress-scale-val">1.4x</span>
                            </div>
                        </div>
                    </div>
                    <p class="field-hint" style="margin:10px 0 0;">Note: Balanced and Strong modes convert pages to compressed JPEG images, so text inside the output won't be selectable. Use Smart Optimize to keep selectable text.</p>
                </div>

                <div class="tool-section" id="compress-options-lossless" hidden>
                    <label class="checkbox-label">
                        <input type="checkbox" id="compress-strip-meta" checked>
                        <span>Strip document metadata (title, author, keywords) for slightly smaller output</span>
                    </label>
                </div>

                <div class="tool-actions">
                    <span class="tool-meta" id="compress-hint">Processed one page at a time so your browser stays responsive.</span>
                    <button class="btn btn-primary" type="button" id="compress-run">${C.iconSvg("icon-compress")}<span>Compress PDF</span></button>
                </div>
            `;

            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alertHost, dropHost, workspace);

            const fileNameEl = panel.querySelector("#compress-file-name");
            const fileMetaEl = panel.querySelector("#compress-file-meta");
            const modeBtns = Array.from(panel.querySelectorAll("[data-mode]"));
            const rasterOpts = panel.querySelector("#compress-options-raster");
            const losslessOpts = panel.querySelector("#compress-options-lossless");
            const qualityInput = panel.querySelector("#compress-quality");
            const qualityVal = panel.querySelector("#compress-quality-val");
            const scaleInput = panel.querySelector("#compress-scale");
            const scaleVal = panel.querySelector("#compress-scale-val");
            const stripMetaCheck = panel.querySelector("#compress-strip-meta");
            const runBtn = panel.querySelector("#compress-run");

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: ".pdf,application/pdf",
                    multiple: false,
                    compact: Boolean(sourceFile),
                    title: sourceFile ? "Choose a different PDF" : "Drop a PDF file here or click to browse",
                    subtitle: sourceFile ? "Replaces the current file" : "Shrink large PDFs directly in your browser.",
                    onFiles: (files) => handleFile(files[0])
                }));
            }

            function setMode(next) {
                mode = next;
                modeBtns.forEach((b) => b.classList.toggle("active", b.dataset.mode === next));
                rasterOpts.hidden = next === "lossless";
                losslessOpts.hidden = next !== "lossless";
                if (PRESETS[next]) {
                    qualityInput.value = String(Math.round(PRESETS[next].quality * 100));
                    scaleInput.value = String(Math.round(PRESETS[next].scale * 100));
                    qualityVal.textContent = `${qualityInput.value}%`;
                    scaleVal.textContent = `${(Number(scaleInput.value) / 100).toFixed(1)}x`;
                }
                resultHost.innerHTML = "";
            }

            modeBtns.forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
            qualityInput.addEventListener("input", () => { qualityVal.textContent = `${qualityInput.value}%`; });
            scaleInput.addEventListener("input", () => { scaleVal.textContent = `${(Number(scaleInput.value) / 100).toFixed(1)}x`; });

            async function handleFile(file) {
                if (!file) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                if (!isPdfFile(file)) {
                    showError(alertHost, "Please choose a valid PDF file.");
                    return;
                }
                try {
                    const buffer = await file.arrayBuffer();
                    const info = await C.runPdfTask("inspect", { buffer });
                    sourceFile = file;
                    sourceBuffer = buffer;
                    pageCount = info.pageCount;
                    fileNameEl.textContent = file.name;
                    fileMetaEl.textContent = `${pageCount} page${pageCount === 1 ? "" : "s"} · Original size: ${C.formatBytes(file.size)}`;
                    workspace.hidden = false;
                    renderDropzone();
                } catch (err) {
                    sourceFile = null;
                    sourceBuffer = null;
                    workspace.hidden = true;
                    renderDropzone();
                    showError(alertHost, /encrypt/i.test(String(err.message))
                        ? "This PDF is password-protected or encrypted. Remove the password first."
                        : `Could not read PDF: ${err.message}`);
                }
            }

            runBtn.addEventListener("click", async () => {
                if (!sourceBuffer || !sourceFile) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                resultName = `${C.sanitizeFilename(C.stripExt(sourceFile.name), "document")}-compressed.pdf`;

                activeToken = C.createCancelToken();
                const token = activeToken;
                runBtn.disabled = true;
                progress.start("Preparing compression...", token);

                let pdfDoc = null;
                try {
                    let outBytes;
                    if (mode === "lossless") {
                        const res = await C.runPdfTask(
                            "compressLossless",
                            { buffer: sourceBuffer, stripMetadata: stripMetaCheck.checked },
                            { token, onProgress: (pct, label) => progress.update(pct, label) }
                        );
                        outBytes = new Uint8Array(res.bytes);
                    } else {
                        const quality = Number(qualityInput.value) / 100;
                        const renderScale = Number(scaleInput.value) / 100;
                        const PDFLib = await C.libs.pdfLib();
                        pdfDoc = await C.openPdfJsDocument(sourceBuffer);
                        const outDoc = await PDFLib.PDFDocument.create();
                        const total = pdfDoc.numPages;

                        for (let p = 1; p <= total; p += 1) {
                            token.throwIfCancelled();
                            const pct = Math.round(((p - 1) / total) * 90);
                            progress.update(pct, `Compressing page ${p} of ${total}...`);
                            await C.yieldToUI();

                            const page = await pdfDoc.getPage(p);
                            const baseVp = page.getViewport({ scale: 1 });
                            const maxEdge = 2400;
                            const cappedScale = Math.min(renderScale, maxEdge / Math.max(baseVp.width, baseVp.height));
                            const viewport = page.getViewport({ scale: cappedScale });

                            const canvas = document.createElement("canvas");
                            canvas.width = Math.max(1, Math.floor(viewport.width));
                            canvas.height = Math.max(1, Math.floor(viewport.height));
                            const ctx = canvas.getContext("2d", { alpha: false });
                            ctx.fillStyle = "#ffffff";
                            ctx.fillRect(0, 0, canvas.width, canvas.height);

                            await page.render({ canvasContext: ctx, viewport }).promise;
                            token.throwIfCancelled();

                            const jpegBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
                            C.releaseCanvas(canvas);
                            page.cleanup();
                            if (!jpegBlob) throw new Error(`Failed to encode page ${p}.`);

                            const jpegBytes = await jpegBlob.arrayBuffer();
                            const img = await outDoc.embedJpg(jpegBytes);
                            const pdfPage = outDoc.addPage([baseVp.width, baseVp.height]);
                            pdfPage.drawImage(img, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
                        }

                        token.throwIfCancelled();
                        progress.update(94, "Finalizing compressed PDF...");
                        await C.yieldToUI();
                        outBytes = await outDoc.save({ useObjectStreams: true });
                    }

                    resultBlob = new Blob([outBytes], { type: "application/pdf" });
                    progress.hide();

                    const originalSize = sourceFile.size;
                    const newSize = resultBlob.size;
                    const diff = originalSize - newSize;
                    const pctSaved = originalSize > 0 ? Math.round((diff / originalSize) * 100) : 0;

                    if (newSize >= originalSize) {
                        alertHost.appendChild(C.makeBanner(
                            "warn",
                            "File is already well-optimized",
                            `<p>This method produced ${C.formatBytes(newSize)} (original is ${C.formatBytes(originalSize)}). ${mode === "lossless" ? "Try Balanced or Strong mode to reduce image sizes." : "Try lowering JPEG quality or render resolution."}</p>`
                        ));
                    }

                    resultHost.appendChild(C.makeResultBox({
                        title: diff > 0 ? `Saved ${pctSaved}% (${C.formatBytes(diff)})` : "Optimization finished",
                        meta: resultName,
                        stats: [
                            `Original: ${C.formatBytes(originalSize)}`,
                            `New: ${C.formatBytes(newSize)}`,
                            `${pageCount} pages`
                        ],
                        downloadLabel: "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName),
                        extraButtons: diff <= 0 ? [{
                            label: "Download original",
                            className: "btn-secondary",
                            onClick: () => C.triggerDownload(sourceFile, sourceFile.name)
                        }] : []
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not compress PDF.");
                    }
                } finally {
                    if (pdfDoc) {
                        try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
                    }
                    activeToken = null;
                    runBtn.disabled = false;
                }
            });

            renderDropzone();

            return () => {
                if (activeToken) activeToken.cancel();
                sourceBuffer = null;
                resultBlob = null;
            };
        }
    });

    // ─────────────────────────────────────────────────────────────
    // 5. DOCX TO PDF (with XML layout-change detector + live preview)
    // ─────────────────────────────────────────────────────────────
    const WEB_SAFE_FONTS = new Set([
        "arial", "helvetica", "times new roman", "times", "courier new", "courier",
        "georgia", "verdana", "tahoma", "trebuchet ms", "impact", "comic sans ms",
        "palatino", "garamond", "bookman", "symbol", "wingdings", "webdings",
        "sans-serif", "serif", "monospace", "segoe ui", "consolas", "lucida console",
        "lucida sans unicode", "calibri", "cambria", "candara", "corbel", "constantia"
    ]);

    async function analyzeDocxLayoutRisks(arrayBuffer) {
        const JSZip = await C.libs.jsZip();
        const zip = await JSZip.loadAsync(arrayBuffer);
        const warnings = [];
        let declaredPages = null;

        const fileNames = Object.keys(zip.files);

        const docXmlEntry = zip.file("word/document.xml");
        if (!docXmlEntry) {
            throw new Error("This file does not appear to be a valid .docx Word document.");
        }
        const docXml = await docXmlEntry.async("text");

        const appXmlEntry = zip.file("docProps/app.xml");
        if (appXmlEntry) {
            const appXml = await appXmlEntry.async("text");
            const pageMatch = appXml.match(/<Pages>\s*(\d+)\s*<\/Pages>/i);
            if (pageMatch) declaredPages = Number(pageMatch[1]);
        }

        if (/<wp:anchor\b|<v:shape\b|<w:txbxContent\b|<wps:txbx\b/.test(docXml)) {
            warnings.push("Floating images, shapes, or text boxes — positioning may shift relative to Microsoft Word.");
        }

        if (/<w:tbl\b/.test(docXml)) {
            const hasMerge = /<w:gridSpan\b|<w:vMerge\b/.test(docXml);
            const tableCount = (docXml.match(/<w:tbl\b/g) || []).length;
            if (hasMerge) {
                warnings.push("Tables with merged cells — column widths or row breaks may shift slightly.");
            } else if (tableCount > 0) {
                warnings.push(`Tables (${tableCount}) — borders, padding, or row pagination may look slightly different.`);
            }
        }

        const colsMatches = docXml.match(/<w:cols[^>]*w:num="(\d+)"/g) || [];
        if (colsMatches.some((m) => Number((m.match(/w:num="(\d+)"/) || [])[1]) > 1)) {
            warnings.push("Multi-column layout — column breaks and flow may not match Word exactly.");
        }

        const headerFiles = fileNames.filter((n) => /^word\/header\d*\.xml$/i.test(n));
        const footerFiles = fileNames.filter((n) => /^word\/footer\d*\.xml$/i.test(n));
        if (headerFiles.length || footerFiles.length) {
            warnings.push("Headers or footers — page numbers and alignment may shift slightly.");
        }

        if (zip.file("word/footnotes.xml") || zip.file("word/endnotes.xml")) {
            const fnXml = zip.file("word/footnotes.xml") ? await zip.file("word/footnotes.xml").async("text") : "";
            const enXml = zip.file("word/endnotes.xml") ? await zip.file("word/endnotes.xml").async("text") : "";
            if (/<w:footnote[^>]*w:id="[1-9]/.test(fnXml) || /<w:endnote[^>]*w:id="[1-9]/.test(enXml)) {
                warnings.push("Footnotes or endnotes — bottom-of-page spacing may differ.");
            }
        }
        if (zip.file("word/comments.xml")) {
            warnings.push("Review comments are present and won't render identically to Word's margin view.");
        }

        if (/<w:ins\b|<w:del\b/.test(docXml)) {
            warnings.push("Tracked changes detected — revisions may render differently from your accepted/rejected view.");
        }

        if (fileNames.some((n) => /^word\/diagrams\//i.test(n))) {
            warnings.push("SmartArt diagrams — may not render accurately in the browser.");
        }
        if (fileNames.some((n) => /^word\/charts\//i.test(n))) {
            warnings.push("Embedded charts — Word charts may be missing or look simplified.");
        }
        if (/<m:oMath\b|<m:oMathPara\b/.test(docXml)) {
            warnings.push("Math equations — equation spacing and symbols may change.");
        }
        if (fileNames.some((n) => /^word\/embeddings\//i.test(n))) {
            warnings.push("Embedded objects (e.g. Excel sheets) cannot be rendered directly in the browser.");
        }

        if (/<w:background\b/.test(docXml) || fileNames.some((n) => /^word\/header\d*\.xml$/i.test(n) && /watermark/i.test(n))) {
            warnings.push("Page background or watermark detected — visual appearance may change.");
        }

        const fontTableEntry = zip.file("word/fontTable.xml");
        const nonStandardFonts = [];
        if (fontTableEntry) {
            const fontXml = await fontTableEntry.async("text");
            const matches = fontXml.matchAll(/<w:font[^>]*w:name="([^"]+)"/g);
            for (const m of matches) {
                const fontName = m[1].trim();
                if (!fontName) continue;
                if (!WEB_SAFE_FONTS.has(fontName.toLowerCase())) {
                    nonStandardFonts.push(fontName);
                }
            }
        }
        const hasEmbeddedFonts = fileNames.some((n) => /^word\/fonts\//i.test(n));
        if (hasEmbeddedFonts || nonStandardFonts.length > 0) {
            const sample = nonStandardFonts.slice(0, 4).join(", ");
            const extra = nonStandardFonts.length > 4 ? ` (+${nonStandardFonts.length - 4} more)` : "";
            warnings.push(
                sample
                    ? `Custom fonts (${sample}${extra}) — if not installed on this device, fallback fonts may change line wrapping and page breaks.`
                    : "Embedded fonts detected — fallback fonts may slightly change line wrapping and page breaks."
            );
        }

        return { warnings, declaredPages };
    }

    function printDocxHtml(styleHtml, bodyHtml, title) {
        const iframe = document.createElement("iframe");
        iframe.style.position = "fixed";
        iframe.style.right = "0";
        iframe.style.bottom = "0";
        iframe.style.width = "0";
        iframe.style.height = "0";
        iframe.style.border = "0";
        document.body.appendChild(iframe);

        const win = iframe.contentWindow;
        const doc = win.document;
        doc.open();
        doc.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${C.escapeHtml(title)}</title>
<style>
  @page { margin: 0; }
  html, body { margin: 0; padding: 0; background: #fff; }
  .docx-wrapper { background: #fff !important; padding: 0 !important; display: block !important; }
  .docx-wrapper > section.docx { box-shadow: none !important; margin: 0 auto !important; page-break-after: always; break-after: page; }
  .docx-wrapper > section.docx:last-child { page-break-after: auto; break-after: auto; }
  @media print {
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  }
</style>
${styleHtml}
</head>
<body>${bodyHtml}</body>
</html>`);
        doc.close();

        const cleanup = () => setTimeout(() => iframe.remove(), 1500);
        win.onafterprint = cleanup;
        setTimeout(() => {
            win.focus();
            win.print();
            setTimeout(cleanup, 60000);
        }, 300);
    }

    C.registerTool({
        id: "docx-to-pdf",
        title: "DOCX to PDF",
        tag: "CONVERT",
        icon: "icon-doc",
        color: "icon-blue",
        mount(container) {
            let sourceFile = null;
            let activeToken = null;
            let resultBlob = null;
            let resultName = "document.pdf";

            const alwaysNotice = C.makeBanner(
                "warn",
                "Heads up: Browser-based DOCX conversion may alter layout",
                `<p>Word documents are rendered directly in your browser without Microsoft Word or a server. Complex tables, custom fonts, floating shapes, headers/footers, or page breaks may shift. Always check the live preview below before saving.</p>`
            );

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <div>
                        <h3 class="tool-panel-title" id="docx-file-name">document.docx</h3>
                        <span class="tool-meta" id="docx-file-meta"></span>
                    </div>
                    <div class="tool-actions-group">
                        <button class="btn btn-secondary btn-sm" type="button" id="docx-print-btn">${C.iconSvg("icon-print")}<span>Print / Save vector PDF</span></button>
                    </div>
                </div>

                <div class="docx-preview-wrap" id="docx-preview-wrap">
                    <div class="docx-preview-stage" id="docx-preview-stage"></div>
                </div>
                <p class="field-hint" style="margin:8px 0 0;">Direct <strong>Download PDF</strong> saves crisp page images right away. Use <strong>Print / Save vector PDF</strong> if you need selectable/searchable text.</p>

                <div class="tool-actions">
                    <div class="field" style="flex-direction:row;align-items:center;gap:8px;">
                        <label for="docx-quality" style="white-space:nowrap;">Export quality</label>
                        <select class="select-input" id="docx-quality" style="height:34px;font-size:12px;">
                            <option value="1.5">Standard (faster, smaller)</option>
                            <option value="2" selected>High (sharper text)</option>
                        </select>
                    </div>
                    <button class="btn btn-primary" type="button" id="docx-run">${C.iconSvg("icon-download")}<span>Download PDF</span></button>
                </div>
            `;

            const styleContainer = document.createElement("div");
            styleContainer.hidden = true;
            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alwaysNotice, alertHost, dropHost, workspace, styleContainer);

            const fileNameEl = panel.querySelector("#docx-file-name");
            const fileMetaEl = panel.querySelector("#docx-file-meta");
            const previewWrap = panel.querySelector("#docx-preview-wrap");
            const previewStage = panel.querySelector("#docx-preview-stage");
            const qualitySelect = panel.querySelector("#docx-quality");
            const printBtn = panel.querySelector("#docx-print-btn");
            const runBtn = panel.querySelector("#docx-run");

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: ".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    multiple: false,
                    compact: Boolean(sourceFile),
                    title: sourceFile ? "Choose a different DOCX file" : "Drop a .docx file here or click to browse",
                    subtitle: sourceFile ? "Replaces the current preview" : "Legacy .doc files are not supported — save as .docx first.",
                    onFiles: (files) => handleFile(files[0])
                }));
            }

            async function handleFile(file) {
                if (!file) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                if (!isDocxFile(file)) {
                    if (/\.doc$/i.test(file.name)) {
                        showError(alertHost, "Legacy .doc files aren't supported in the browser. Open it in Word or LibreOffice and save it as .docx first.");
                    } else {
                        showError(alertHost, "Please choose a valid .docx Word document.");
                    }
                    return;
                }

                workspace.hidden = false;
                runBtn.disabled = true;
                printBtn.disabled = true;
                previewStage.innerHTML = `<div class="loading-state"><span class="spinner"></span><span>Analyzing & rendering preview locally...</span></div>`;
                styleContainer.innerHTML = "";

                try {
                    const buffer = await file.arrayBuffer();
                    sourceFile = file;
                    fileNameEl.textContent = file.name;
                    fileMetaEl.textContent = C.formatBytes(file.size);
                    renderDropzone();

                    const [{ warnings, declaredPages }, docxLib] = await Promise.all([
                        analyzeDocxLayoutRisks(buffer.slice(0)),
                        C.libs.docxPreview()
                    ]);

                    previewStage.innerHTML = "";
                    await docxLib.renderAsync(buffer.slice(0), previewStage, styleContainer, {
                        className: "docx",
                        inWrapper: true,
                        ignoreWidth: false,
                        ignoreHeight: false,
                        ignoreFonts: false,
                        breakPages: true,
                        ignoreLastRenderedPageBreak: false,
                        experimental: false,
                        trimXmlDeclaration: true,
                        useBase64URL: true,
                        renderHeaders: true,
                        renderFooters: true,
                        renderFootnotes: true,
                        renderEndnotes: true
                    });

                    await C.yieldToUI();

                    const renderedSections = Array.from(previewStage.querySelectorAll("section.docx"));
                    const renderedCount = renderedSections.length;
                    const extraWarnings = [...warnings];

                    if (declaredPages && renderedCount > 0 && declaredPages !== renderedCount) {
                        extraWarnings.unshift(
                            `Page count changed: Word saved ${declaredPages} page${declaredPages === 1 ? "" : "s"}, but the browser preview shows ${renderedCount} page${renderedCount === 1 ? "" : "s"}.`
                        );
                    }

                    let hasOverflow = false;
                    renderedSections.forEach((sec) => {
                        if (sec.scrollWidth > sec.clientWidth + 4) hasOverflow = true;
                    });
                    if (hasOverflow) {
                        extraWarnings.push("Some content overflows the page width in the preview (often caused by wide tables or images).");
                    }

                    fileMetaEl.textContent = `${C.formatBytes(file.size)} · ${renderedCount || 1} preview page${renderedCount === 1 ? "" : "s"}`;

                    if (extraWarnings.length > 0) {
                        const listItems = extraWarnings.map((w) => `<li>${C.escapeHtml(w)}</li>`).join("");
                        alertHost.appendChild(C.makeBanner(
                            "warn",
                            `Layout changes detected (${extraWarnings.length} item${extraWarnings.length === 1 ? "" : "s"})`,
                            `<p>This document uses features that may look different from Microsoft Word. Please review the preview carefully before exporting:</p><ul>${listItems}</ul>`
                        ));
                    } else {
                        alertHost.appendChild(C.makeBanner(
                            "info",
                            "Preview looks clean",
                            "<p>No high-risk layout features were detected, though minor spacing or font differences vs Microsoft Word can still occur.</p>"
                        ));
                    }

                    runBtn.disabled = false;
                    printBtn.disabled = false;
                } catch (err) {
                    previewStage.innerHTML = "";
                    workspace.hidden = true;
                    sourceFile = null;
                    renderDropzone();
                    showError(alertHost, err.message || "Could not render this DOCX file.");
                }
            }

            printBtn.addEventListener("click", () => {
                if (!sourceFile) return;
                printDocxHtml(styleContainer.innerHTML, previewStage.innerHTML, C.stripExt(sourceFile.name));
            });

            runBtn.addEventListener("click", async () => {
                const sections = Array.from(previewStage.querySelectorAll("section.docx"));
                if (!sourceFile || !sections.length) return;

                clearHost(alertHost);
                resultHost.innerHTML = "";
                resultName = `${C.sanitizeFilename(C.stripExt(sourceFile.name), "document")}.pdf`;

                activeToken = C.createCancelToken();
                const token = activeToken;
                runBtn.disabled = true;
                printBtn.disabled = true;
                progress.start("Loading PDF exporter...", token);

                previewWrap.classList.add("full-width");

                try {
                    const [html2canvas, PDFLib] = await Promise.all([
                        C.libs.html2canvas(),
                        C.libs.pdfLib()
                    ]);
                    const captureScale = Number(qualitySelect.value) || 2;
                    const outDoc = await PDFLib.PDFDocument.create();

                    for (let i = 0; i < sections.length; i += 1) {
                        token.throwIfCancelled();
                        const sec = sections[i];
                        progress.update(Math.round((i / sections.length) * 90), `Rendering page ${i + 1} of ${sections.length}...`);
                        await C.yieldToUI();

                        const rect = sec.getBoundingClientRect();
                        const widthPt = Math.max(100, (sec.offsetWidth || rect.width) * 0.75);
                        const heightPt = Math.max(100, (sec.offsetHeight || rect.height) * 0.75);

                        const canvas = await html2canvas(sec, {
                            scale: captureScale,
                            backgroundColor: "#ffffff",
                            useCORS: true,
                            logging: false
                        });
                        token.throwIfCancelled();

                        const jpegBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.90));
                        C.releaseCanvas(canvas);
                        if (!jpegBlob) throw new Error(`Failed to capture page ${i + 1}.`);

                        const jpegBytes = await jpegBlob.arrayBuffer();
                        const img = await outDoc.embedJpg(jpegBytes);
                        const page = outDoc.addPage([widthPt, heightPt]);
                        page.drawImage(img, { x: 0, y: 0, width: widthPt, height: heightPt });
                    }

                    token.throwIfCancelled();
                    progress.update(95, "Building PDF file...");
                    await C.yieldToUI();
                    const pdfBytes = await outDoc.save({ useObjectStreams: true });
                    resultBlob = new Blob([pdfBytes], { type: "application/pdf" });
                    progress.hide();

                    resultHost.appendChild(C.makeResultBox({
                        title: "PDF is ready",
                        meta: resultName,
                        stats: [`${sections.length} page${sections.length === 1 ? "" : "s"}`, C.formatBytes(resultBlob.size)],
                        downloadLabel: "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName),
                        extraButtons: [{
                            label: "Print vector PDF",
                            icon: "icon-print",
                            className: "btn-secondary",
                            onClick: () => printDocxHtml(styleContainer.innerHTML, previewStage.innerHTML, C.stripExt(sourceFile.name))
                        }]
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not export DOCX to PDF.");
                    }
                } finally {
                    previewWrap.classList.remove("full-width");
                    activeToken = null;
                    runBtn.disabled = false;
                    printBtn.disabled = false;
                }
            });

            renderDropzone();

            return () => {
                if (activeToken) activeToken.cancel();
                previewStage.innerHTML = "";
                styleContainer.innerHTML = "";
                resultBlob = null;
            };
        }
    });

    // ─────────────────────────────────────────────────────────────
    // 6. IMAGE TO PDF
    // ─────────────────────────────────────────────────────────────
    const PAGE_SIZES = {
        a4: [595.28, 841.89],
        letter: [612, 792]
    };

    C.registerTool({
        id: "image-to-pdf",
        title: "Image to PDF",
        tag: "CONVERT",
        icon: "icon-image",
        color: "icon-yellow",
        mount(container) {
            const images = []; // { id, file, name, size, url, width, height, rotation }
            let nextId = 1;
            let activeToken = null;
            let resultBlob = null;
            let resultName = "images.pdf";

            const alertHost = document.createElement("div");
            const dropHost = document.createElement("div");
            const workspace = document.createElement("div");
            workspace.hidden = true;

            const panel = document.createElement("div");
            panel.className = "tool-panel";
            panel.innerHTML = `
                <div class="tool-panel-header">
                    <h3 class="tool-panel-title">Selected images</h3>
                    <span class="tool-meta" id="img-summary"></span>
                </div>
                <div class="thumb-grid" id="img-grid"></div>
                <div class="field-grid tool-section">
                    <div class="field">
                        <label for="img-page-size">Page size</label>
                        <select class="select-input" id="img-page-size">
                            <option value="fit">Fit to image</option>
                            <option value="a4" selected>A4</option>
                            <option value="letter">Letter</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="img-orientation">Orientation</label>
                        <select class="select-input" id="img-orientation">
                            <option value="auto" selected>Auto (match image)</option>
                            <option value="portrait">Portrait</option>
                            <option value="landscape">Landscape</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="img-margin">Margin</label>
                        <select class="select-input" id="img-margin">
                            <option value="0">None</option>
                            <option value="28.35" selected>Small (10 mm)</option>
                            <option value="56.69">Normal (20 mm)</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="img-quality">Quality</label>
                        <select class="select-input" id="img-quality">
                            <option value="original" selected>Original (lossless JPG/PNG)</option>
                            <option value="0.85">Optimized JPEG (85%)</option>
                            <option value="0.68">Smaller JPEG (68%)</option>
                        </select>
                    </div>
                </div>
                <div class="tool-actions">
                    <button class="btn btn-secondary" type="button" id="img-clear">Clear all</button>
                    <button class="btn btn-primary" type="button" id="img-run">${C.iconSvg("icon-image")}<span>Create PDF</span></button>
                </div>
            `;

            const progressHost = document.createElement("div");
            const progress = C.createProgressController(progressHost);
            const resultHost = document.createElement("div");

            workspace.append(panel, progressHost, resultHost);
            container.append(alertHost, dropHost, workspace);

            const gridEl = panel.querySelector("#img-grid");
            const summaryEl = panel.querySelector("#img-summary");
            const pageSizeEl = panel.querySelector("#img-page-size");
            const orientEl = panel.querySelector("#img-orientation");
            const marginEl = panel.querySelector("#img-margin");
            const qualityEl = panel.querySelector("#img-quality");
            const clearBtn = panel.querySelector("#img-clear");
            const runBtn = panel.querySelector("#img-run");

            function renderDropzone() {
                dropHost.innerHTML = "";
                dropHost.appendChild(C.makeDropzone({
                    accept: "image/jpeg,image/png,image/webp,image/gif,image/bmp,.jpg,.jpeg,.png,.webp,.gif,.bmp",
                    multiple: true,
                    compact: images.length > 0,
                    title: images.length > 0 ? "Add more images" : "Drop images here or click to browse",
                    subtitle: images.length > 0 ? "Drag images below to reorder" : "Supports JPG, PNG, WebP, GIF, and BMP. 100% browser-based.",
                    onFiles: handleFiles
                }));
            }

            function renderGrid() {
                workspace.hidden = images.length === 0;
                renderDropzone();
                gridEl.innerHTML = "";

                images.forEach((item, index) => {
                    const card = document.createElement("div");
                    card.className = "thumb-card";
                    card.draggable = true;
                    card.innerHTML = `
                        <div class="thumb-preview">
                            <span class="thumb-badge">${index + 1}</span>
                            <img src="${item.url}" alt="${C.escapeHtml(item.name)}" style="transform:rotate(${item.rotation}deg)">
                        </div>
                        <div class="thumb-label">
                            <span class="thumb-label-name" title="${C.escapeHtml(item.name)}">${C.escapeHtml(item.name)}</span>
                        </div>
                        <div class="thumb-controls">
                            <button class="icon-btn" type="button" data-act="left" title="Move left" ${index === 0 ? "disabled" : ""}>${C.iconSvg("icon-left")}</button>
                            <button class="icon-btn" type="button" data-act="right" title="Move right" ${index === images.length - 1 ? "disabled" : ""}>${C.iconSvg("icon-right")}</button>
                            <button class="icon-btn" type="button" data-act="rotate" title="Rotate 90°">${C.iconSvg("icon-rotate")}</button>
                            <button class="icon-btn danger" type="button" data-act="remove" title="Remove">${C.iconSvg("icon-trash")}</button>
                        </div>
                    `;

                    card.querySelector('[data-act="left"]').addEventListener("click", () => {
                        if (index > 0) {
                            const [m] = images.splice(index, 1);
                            images.splice(index - 1, 0, m);
                            resultHost.innerHTML = "";
                            renderGrid();
                        }
                    });
                    card.querySelector('[data-act="right"]').addEventListener("click", () => {
                        if (index < images.length - 1) {
                            const [m] = images.splice(index, 1);
                            images.splice(index + 1, 0, m);
                            resultHost.innerHTML = "";
                            renderGrid();
                        }
                    });
                    card.querySelector('[data-act="rotate"]').addEventListener("click", () => {
                        item.rotation = (item.rotation + 90) % 360;
                        resultHost.innerHTML = "";
                        renderGrid();
                    });
                    card.querySelector('[data-act="remove"]').addEventListener("click", () => {
                        C.revokeObjectUrl(item.url);
                        images.splice(index, 1);
                        resultHost.innerHTML = "";
                        renderGrid();
                    });

                    gridEl.appendChild(card);
                });

                const totalSize = images.reduce((sum, i) => sum + i.size, 0);
                summaryEl.textContent = `${images.length} image${images.length === 1 ? "" : "s"} · ${C.formatBytes(totalSize)}`;
                runBtn.disabled = images.length === 0;
            }

            C.enableDragSort(gridEl, ".thumb-card", (from, to) => {
                const [moved] = images.splice(from, 1);
                images.splice(to, 0, moved);
                resultHost.innerHTML = "";
                renderGrid();
            });

            function loadImageDimensions(url) {
                return new Promise((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve({ img, width: img.naturalWidth, height: img.naturalHeight });
                    img.onerror = () => reject(new Error("Could not decode image"));
                    img.src = url;
                });
            }

            async function handleFiles(incoming) {
                clearHost(alertHost);
                resultHost.innerHTML = "";
                const valid = incoming.filter(isImageFile);
                const skipped = incoming.length - valid.length;
                if (skipped > 0) {
                    alertHost.appendChild(C.makeBanner("warn", "Some files skipped", `<p>Only JPG, PNG, WebP, GIF, and BMP images are supported (${skipped} skipped).</p>`));
                }
                if (!valid.length) return;

                for (const file of valid) {
                    const url = C.createObjectUrl(file);
                    try {
                        const meta = await loadImageDimensions(url);
                        images.push({
                            id: nextId++,
                            file,
                            name: file.name,
                            size: file.size,
                            url,
                            width: meta.width,
                            height: meta.height,
                            rotation: 0
                        });
                    } catch (_) {
                        C.revokeObjectUrl(url);
                    }
                }
                renderGrid();
            }

            function syncOrientationDisabled() {
                orientEl.disabled = pageSizeEl.value === "fit";
                marginEl.disabled = pageSizeEl.value === "fit";
            }
            pageSizeEl.addEventListener("change", syncOrientationDisabled);
            syncOrientationDisabled();

            clearBtn.addEventListener("click", () => {
                if (activeToken) activeToken.cancel();
                images.forEach((item) => C.revokeObjectUrl(item.url));
                images.length = 0;
                resultBlob = null;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                progress.hide();
                renderGrid();
            });

            async function embedImageEntry(outDoc, entry, qualityOpt) {
                const isJpg = /^image\/jpe?g$/i.test(entry.file.type) || /\.jpe?g$/i.test(entry.name);
                const isPng = entry.file.type === "image/png" || /\.png$/i.test(entry.name);
                const needsCanvas = entry.rotation !== 0 || qualityOpt !== "original" || (!isJpg && !isPng);

                if (!needsCanvas) {
                    const bytes = await entry.file.arrayBuffer();
                    if (isPng) {
                        const embedded = await outDoc.embedPng(bytes);
                        return { embedded, w: embedded.width, h: embedded.height };
                    }
                    const embedded = await outDoc.embedJpg(bytes);
                    return { embedded, w: embedded.width, h: embedded.height };
                }

                const { img, width, height } = await loadImageDimensions(entry.url);
                const rot = entry.rotation % 360;
                const swap = rot === 90 || rot === 270;
                const targetW = swap ? height : width;
                const targetH = swap ? width : height;

                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, targetW);
                canvas.height = Math.max(1, targetH);
                const ctx = canvas.getContext("2d", { alpha: false });
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                ctx.save();
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate((rot * Math.PI) / 180);
                ctx.drawImage(img, -width / 2, -height / 2);
                ctx.restore();

                const usePng = qualityOpt === "original" && isPng;
                const q = qualityOpt === "original" ? 0.92 : Number(qualityOpt);
                const blob = await new Promise((resolve) => canvas.toBlob(resolve, usePng ? "image/png" : "image/jpeg", q));
                C.releaseCanvas(canvas);
                if (!blob) throw new Error(`Failed to convert "${entry.name}".`);

                const bytes = await blob.arrayBuffer();
                const embedded = usePng ? await outDoc.embedPng(bytes) : await outDoc.embedJpg(bytes);
                return { embedded, w: targetW, h: targetH };
            }

            runBtn.addEventListener("click", async () => {
                if (!images.length) return;
                clearHost(alertHost);
                resultHost.innerHTML = "";
                resultName = images.length === 1
                    ? `${C.sanitizeFilename(C.stripExt(images[0].name), "image")}.pdf`
                    : "images.pdf";

                activeToken = C.createCancelToken();
                const token = activeToken;
                runBtn.disabled = true;
                clearBtn.disabled = true;
                progress.start("Creating PDF from images...", token);

                try {
                    const PDFLib = await C.libs.pdfLib();
                    const outDoc = await PDFLib.PDFDocument.create();
                    const sizeKey = pageSizeEl.value;
                    const orient = orientEl.value;
                    const margin = sizeKey === "fit" ? 0 : Number(marginEl.value) || 0;
                    const qualityOpt = qualityEl.value;

                    for (let i = 0; i < images.length; i += 1) {
                        token.throwIfCancelled();
                        const entry = images[i];
                        progress.update(Math.round((i / images.length) * 90), `Adding image ${i + 1} of ${images.length}: ${entry.name}`);
                        await C.yieldToUI();

                        const { embedded, w, h } = await embedImageEntry(outDoc, entry, qualityOpt);

                        if (sizeKey === "fit") {
                            const page = outDoc.addPage([w, h]);
                            page.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
                        } else {
                            let [pw, ph] = PAGE_SIZES[sizeKey];
                            const wantLandscape = orient === "landscape" || (orient === "auto" && w > h);
                            if (wantLandscape) [pw, ph] = [ph, pw];

                            const availW = Math.max(20, pw - margin * 2);
                            const availH = Math.max(20, ph - margin * 2);
                            const ratio = Math.min(availW / w, availH / h);
                            const drawW = w * ratio;
                            const drawH = h * ratio;
                            const x = (pw - drawW) / 2;
                            const y = (ph - drawH) / 2;

                            const page = outDoc.addPage([pw, ph]);
                            page.drawImage(embedded, { x, y, width: drawW, height: drawH });
                        }
                    }

                    token.throwIfCancelled();
                    progress.update(95, "Saving PDF...");
                    await C.yieldToUI();
                    const bytes = await outDoc.save({ useObjectStreams: true });
                    resultBlob = new Blob([bytes], { type: "application/pdf" });
                    progress.hide();

                    resultHost.appendChild(C.makeResultBox({
                        title: "PDF is ready",
                        meta: resultName,
                        stats: [`${images.length} page${images.length === 1 ? "" : "s"}`, C.formatBytes(resultBlob.size)],
                        downloadLabel: "Download PDF",
                        onDownload: () => C.triggerDownload(resultBlob, resultName)
                    }));
                } catch (err) {
                    progress.hide();
                    if (err && err.code !== "CANCELLED") {
                        showError(alertHost, err.message || "Could not create PDF from images.");
                    }
                } finally {
                    activeToken = null;
                    clearBtn.disabled = false;
                    runBtn.disabled = images.length === 0;
                }
            });

            renderGrid();

            return () => {
                if (activeToken) activeToken.cancel();
                images.forEach((item) => C.revokeObjectUrl(item.url));
                images.length = 0;
                resultBlob = null;
            };
        }
    });
})();
