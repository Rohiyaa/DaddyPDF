"use strict";

(function () {
    const VENDOR_BASE = new URL("assets/vendor/", window.location.href).href;
    const WORKER_URL = new URL("assets/js/pdf-worker.js", window.location.href).href;
    const IS_FILE_PROTOCOL = window.location.protocol === "file:";

    const scriptPromises = new Map();
    const activeObjectUrls = new Set();
    let workerInstance = null;
    let workerDisabled = IS_FILE_PROTOCOL;
    let jobCounter = 0;

    function resolveVendorUrl(filename) {
        return new URL(filename, VENDOR_BASE).href;
    }

    function loadScript(url) {
        if (scriptPromises.has(url)) return scriptPromises.get(url);
        const promise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = url;
            script.async = true;
            script.addEventListener("load", () => resolve(), { once: true });
            script.addEventListener("error", () => {
                scriptPromises.delete(url);
                reject(new Error(`Failed to load ${url.split("/").pop()}`));
            }, { once: true });
            document.head.appendChild(script);
        });
        scriptPromises.set(url, promise);
        return promise;
    }

    const libs = {
        pdfLib() {
            if (window.PDFLib) return Promise.resolve(window.PDFLib);
            return loadScript(resolveVendorUrl("pdf-lib.min.js")).then(() => window.PDFLib);
        },
        jsZip() {
            if (window.JSZip) return Promise.resolve(window.JSZip);
            return loadScript(resolveVendorUrl("jszip.min.js")).then(() => window.JSZip);
        },
        pdfJs() {
            if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
            return loadScript(resolveVendorUrl("pdf.min.js")).then(() => {
                const lib = window.pdfjsLib;
                if (!IS_FILE_PROTOCOL) {
                    lib.GlobalWorkerOptions.workerSrc = resolveVendorUrl("pdf.worker.min.js");
                }
                return lib;
            });
        },
        docxPreview() {
            return libs.jsZip().then(() => {
                if (window.docx && typeof window.docx.renderAsync === "function") return window.docx;
                return loadScript(resolveVendorUrl("docx-preview.min.js")).then(() => window.docx);
            });
        },
        html2canvas() {
            if (window.html2canvas) return Promise.resolve(window.html2canvas);
            return loadScript(resolveVendorUrl("html2canvas.min.js")).then(() => window.html2canvas);
        }
    };

    function yieldToUI() {
        return new Promise((resolve) => {
            if (typeof window.requestAnimationFrame === "function") {
                window.requestAnimationFrame(() => setTimeout(resolve, 0));
            } else {
                setTimeout(resolve, 0);
            }
        });
    }

    function escapeHtml(value) {
        return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;"
        }[ch]));
    }

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
        const units = ["B", "KB", "MB", "GB"];
        let idx = 0;
        let value = bytes;
        while (value >= 1024 && idx < units.length - 1) {
            value /= 1024;
            idx += 1;
        }
        return `${value < 10 && idx > 0 ? value.toFixed(1) : Math.round(value)} ${units[idx]}`;
    }

    function stripExt(filename) {
        return String(filename || "document").replace(/\.[^.]+$/, "") || "document";
    }

    function sanitizeFilename(name, fallback) {
        const cleaned = String(name || "").trim().replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "-");
        return cleaned || fallback;
    }

    function createObjectUrl(blob) {
        const url = URL.createObjectURL(blob);
        activeObjectUrls.add(url);
        return url;
    }

    function revokeObjectUrl(url) {
        if (!url) return;
        URL.revokeObjectURL(url);
        activeObjectUrls.delete(url);
    }

    function revokeAllObjectUrls() {
        activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
        activeObjectUrls.clear();
    }

    function triggerDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
    }

    function releaseCanvas(canvas) {
        if (!canvas) return;
        canvas.width = 0;
        canvas.height = 0;
    }

    function createCancelToken() {
        let cancelled = false;
        const listeners = new Set();
        return {
            get cancelled() { return cancelled; },
            cancel() {
                if (cancelled) return;
                cancelled = true;
                listeners.forEach((fn) => {
                    try { fn(); } catch (_) { /* ignore */ }
                });
                listeners.clear();
            },
            onCancel(fn) {
                if (cancelled) {
                    fn();
                    return () => {};
                }
                listeners.add(fn);
                return () => listeners.delete(fn);
            },
            throwIfCancelled() {
                if (cancelled) {
                    const err = new Error("Cancelled by user");
                    err.code = "CANCELLED";
                    throw err;
                }
            }
        };
    }

    function iconSvg(id) {
        return `<svg aria-hidden="true"><use href="#${id}"></use></svg>`;
    }

    function makeBanner(type, title, bodyHtml) {
        const iconMap = {
            warn: "icon-warning",
            error: "icon-warning",
            success: "icon-check",
            info: "icon-shield"
        };
        const el = document.createElement("div");
        el.className = `banner banner-${type}`;
        el.setAttribute("role", type === "error" || type === "warn" ? "alert" : "status");
        el.innerHTML = `${iconSvg(iconMap[type] || "icon-shield")}<div>${title ? `<p class="banner-title">${escapeHtml(title)}</p>` : ""}${bodyHtml}</div>`;
        return el;
    }

    function makeDropzone({ accept, multiple, title, subtitle, onFiles, compact = false }) {
        const label = document.createElement("label");
        label.className = `dropzone${compact ? " compact" : ""}`;
        label.tabIndex = 0;

        if (compact) {
            label.innerHTML = `
                <div class="dropzone-compact-info">
                    <span class="dropzone-icon">${iconSvg("icon-plus")}</span>
                    <div>
                        <p class="dropzone-title">${escapeHtml(title)}</p>
                        <p class="dropzone-sub">${escapeHtml(subtitle)}</p>
                    </div>
                </div>
                <span class="btn btn-soft btn-sm">Choose file${multiple ? "s" : ""}</span>
                <input class="dropzone-input" type="file" accept="${escapeHtml(accept)}" ${multiple ? "multiple" : ""}>
            `;
        } else {
            label.innerHTML = `
                <span class="dropzone-icon">${iconSvg("icon-upload")}</span>
                <p class="dropzone-title">${escapeHtml(title)}</p>
                <p class="dropzone-sub">${escapeHtml(subtitle)}</p>
                <input class="dropzone-input" type="file" accept="${escapeHtml(accept)}" ${multiple ? "multiple" : ""}>
            `;
        }

        const input = label.querySelector(".dropzone-input");
        input.addEventListener("change", () => {
            if (input.files && input.files.length > 0) {
                onFiles(Array.from(input.files));
            }
            input.value = "";
        });

        label.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                input.click();
            }
        });

        ["dragenter", "dragover"].forEach((evtName) => {
            label.addEventListener(evtName, (event) => {
                event.preventDefault();
                event.stopPropagation();
                label.classList.add("drag-over");
            });
        });

        ["dragleave", "drop"].forEach((evtName) => {
            label.addEventListener(evtName, (event) => {
                event.preventDefault();
                event.stopPropagation();
                label.classList.remove("drag-over");
            });
        });

        label.addEventListener("drop", (event) => {
            const files = event.dataTransfer ? Array.from(event.dataTransfer.files) : [];
            if (files.length > 0) onFiles(files);
        });

        return label;
    }

    function createProgressController(container) {
        const box = document.createElement("div");
        box.className = "progress-box";
        box.hidden = true;
        box.innerHTML = `
            <div class="progress-top">
                <span class="progress-label">Preparing...</span>
                <span class="progress-pct">0%</span>
            </div>
            <div class="progress-track"><div class="progress-fill"></div></div>
            <div class="tool-actions" style="margin-top:10px;justify-content:flex-end;">
                <button class="btn btn-secondary btn-sm progress-cancel" type="button">Cancel</button>
            </div>
        `;
        container.appendChild(box);

        const labelEl = box.querySelector(".progress-label");
        const pctEl = box.querySelector(".progress-pct");
        const fillEl = box.querySelector(".progress-fill");
        const cancelBtn = box.querySelector(".progress-cancel");
        let currentToken = null;

        cancelBtn.addEventListener("click", () => {
            if (currentToken) currentToken.cancel();
            cancelBtn.disabled = true;
            labelEl.textContent = "Cancelling...";
        });

        return {
            start(label, token) {
                currentToken = token || null;
                cancelBtn.hidden = !token;
                cancelBtn.disabled = false;
                box.hidden = false;
                this.update(0, label, false);
            },
            update(percent, label, indeterminate = false) {
                if (label) labelEl.textContent = label;
                if (indeterminate) {
                    pctEl.textContent = "";
                    fillEl.classList.add("indeterminate");
                    fillEl.style.width = "";
                } else {
                    const clamped = Math.max(0, Math.min(100, Math.round(percent || 0)));
                    pctEl.textContent = `${clamped}%`;
                    fillEl.classList.remove("indeterminate");
                    fillEl.style.width = `${clamped}%`;
                }
            },
            hide() {
                box.hidden = true;
                currentToken = null;
            }
        };
    }

    function makeResultBox({ title, meta, stats = [], downloadLabel, onDownload, extraButtons = [] }) {
        const box = document.createElement("div");
        box.className = "result-box";

        const statsHtml = stats.length
            ? `<div class="result-stats">${stats.map((s) => `<span class="stat-chip">${escapeHtml(s)}</span>`).join("")}</div>`
            : "";

        box.innerHTML = `
            <div class="result-info">
                <span class="result-check">${iconSvg("icon-check")}</span>
                <div>
                    <p class="result-title">${escapeHtml(title)}</p>
                    ${meta ? `<p class="result-meta">${escapeHtml(meta)}</p>` : ""}
                    ${statsHtml}
                </div>
            </div>
            <div class="tool-actions-group"></div>
        `;

        const actions = box.querySelector(".tool-actions-group");
        extraButtons.forEach((btnConfig) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `btn ${btnConfig.className || "btn-secondary"}`;
            btn.innerHTML = `${btnConfig.icon ? iconSvg(btnConfig.icon) : ""}<span>${escapeHtml(btnConfig.label)}</span>`;
            btn.addEventListener("click", btnConfig.onClick);
            actions.appendChild(btn);
        });

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "btn btn-primary";
        dlBtn.innerHTML = `${iconSvg("icon-download")}<span>${escapeHtml(downloadLabel || "Download")}</span>`;
        dlBtn.addEventListener("click", onDownload);
        actions.appendChild(dlBtn);

        return box;
    }

    function enableDragSort(container, itemSelector, onReorder) {
        let dragIndex = -1;

        function getItems() {
            return Array.from(container.querySelectorAll(itemSelector));
        }

        container.addEventListener("dragstart", (event) => {
            const target = event.target instanceof Element ? event.target.closest(itemSelector) : null;
            if (!target || !container.contains(target)) return;
            dragIndex = getItems().indexOf(target);
            if (dragIndex < 0) return;
            target.classList.add("dragging");
            if (event.dataTransfer) {
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(dragIndex));
            }
        });

        container.addEventListener("dragover", (event) => {
            if (dragIndex < 0) return;
            const target = event.target instanceof Element ? event.target.closest(itemSelector) : null;
            if (!target || !container.contains(target)) return;
            event.preventDefault();
            getItems().forEach((el) => el.classList.toggle("drag-target", el === target && getItems().indexOf(el) !== dragIndex));
        });

        container.addEventListener("dragleave", (event) => {
            const target = event.target instanceof Element ? event.target.closest(itemSelector) : null;
            if (target) target.classList.remove("drag-target");
        });

        container.addEventListener("drop", (event) => {
            if (dragIndex < 0) return;
            const target = event.target instanceof Element ? event.target.closest(itemSelector) : null;
            event.preventDefault();
            const items = getItems();
            const dropIndex = target ? items.indexOf(target) : -1;
            items.forEach((el) => el.classList.remove("dragging", "drag-target"));
            const from = dragIndex;
            dragIndex = -1;
            if (dropIndex >= 0 && dropIndex !== from) {
                onReorder(from, dropIndex);
            }
        });

        container.addEventListener("dragend", () => {
            getItems().forEach((el) => el.classList.remove("dragging", "drag-target"));
            dragIndex = -1;
        });
    }

    function parsePageRanges(input, maxPages) {
        const cleaned = String(input || "").trim();
        if (!cleaned) return { groups: [], error: "Enter at least one page or range (for example: 1-3, 5)." };
        const parts = cleaned.split(",").map((s) => s.trim()).filter(Boolean);
        if (!parts.length) return { groups: [], error: "Enter at least one page or range." };

        const groups = [];
        for (const part of parts) {
            const singleMatch = part.match(/^(\d+)$/);
            const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
            if (singleMatch) {
                const page = Number(singleMatch[1]);
                if (page < 1 || page > maxPages) {
                    return { groups: [], error: `Page ${page} is out of range (1-${maxPages}).` };
                }
                groups.push({ pages: [page], label: `page ${page}`, fileSuffix: `p${page}` });
            } else if (rangeMatch) {
                const start = Number(rangeMatch[1]);
                const end = Number(rangeMatch[2]);
                if (start < 1 || end < 1 || start > maxPages || end > maxPages) {
                    return { groups: [], error: `Range "${part}" is out of bounds (1-${maxPages}).` };
                }
                if (start > end) {
                    return { groups: [], error: `Range "${part}" must go from lower to higher page.` };
                }
                const pages = [];
                for (let p = start; p <= end; p += 1) pages.push(p);
                groups.push({
                    pages,
                    label: start === end ? `page ${start}` : `pages ${start}-${end}`,
                    fileSuffix: start === end ? `p${start}` : `p${start}-${end}`
                });
            } else {
                return { groups: [], error: `Could not understand "${part}". Use numbers and dashes like 1-3, 5.` };
            }
        }
        return { groups, error: null };
    }

    function buildEveryNGroups(maxPages, n) {
        const step = Math.max(1, Math.floor(Number(n) || 1));
        const groups = [];
        for (let start = 1; start <= maxPages; start += step) {
            const end = Math.min(maxPages, start + step - 1);
            const pages = [];
            for (let p = start; p <= end; p += 1) pages.push(p);
            groups.push({
                pages,
                label: start === end ? `page ${start}` : `pages ${start}-${end}`,
                fileSuffix: start === end ? `p${start}` : `p${start}-${end}`
            });
        }
        return groups;
    }

    // PDF.js helper (uses local worker over HTTP/HTTPS, safe fallback on file://)
    async function openPdfJsDocument(arrayBuffer) {
        const pdfjsLib = await libs.pdfJs();
        const data = new Uint8Array(arrayBuffer.slice(0));
        const options = {
            data,
            disableWorker: IS_FILE_PROTOCOL,
            isEvalSupported: false,
            useSystemFonts: true
        };
        try {
            return await pdfjsLib.getDocument(options).promise;
        } catch (err) {
            if (!options.disableWorker) {
                return await pdfjsLib.getDocument({ ...options, disableWorker: true }).promise;
            }
            throw err;
        }
    }

    // Worker client with automatic chunked main-thread fallback
    function getWorker() {
        if (workerDisabled || typeof Worker !== "function") return null;
        if (workerInstance) return workerInstance;
        try {
            workerInstance = new Worker(WORKER_URL);
            workerInstance.addEventListener("error", () => {
                workerDisabled = true;
                try { workerInstance.terminate(); } catch (_) { /* ignore */ }
                workerInstance = null;
            });
            return workerInstance;
        } catch (_) {
            workerDisabled = true;
            return null;
        }
    }

    async function runMainThreadFallback(action, payload, onProgress, token) {
        const PDFLib = await libs.pdfLib();
        const check = () => { if (token) token.throwIfCancelled(); };
        const progress = (pct, label) => { if (onProgress) onProgress(pct, label); };

        if (action === "inspect") {
            const doc = await PDFLib.PDFDocument.load(payload.buffer, { ignoreEncryption: false });
            return { pageCount: doc.getPageCount() };
        }

        if (action === "merge") {
            const merged = await PDFLib.PDFDocument.create();
            let totalPages = 0;
            for (let i = 0; i < payload.files.length; i += 1) {
                check();
                const item = payload.files[i];
                progress(Math.round((i / payload.files.length) * 85), `Reading file ${i + 1} of ${payload.files.length}: ${item.name}`);
                await yieldToUI();
                let srcDoc;
                try {
                    srcDoc = await PDFLib.PDFDocument.load(item.buffer, { ignoreEncryption: false });
                } catch (err) {
                    if (err && /encrypt/i.test(String(err.message))) {
                        throw new Error(`"${item.name}" is password-protected or encrypted. Remove the password first.`);
                    }
                    throw new Error(`Could not read "${item.name}": ${err.message || "invalid PDF"}`);
                }
                const indices = srcDoc.getPageIndices();
                const copied = await merged.copyPages(srcDoc, indices);
                for (let p = 0; p < copied.length; p += 1) {
                    check();
                    merged.addPage(copied[p]);
                    totalPages += 1;
                    if (p % 6 === 0) {
                        progress(Math.round(((i + (p + 1) / Math.max(1, copied.length)) / payload.files.length) * 85), `Adding page ${p + 1} of ${copied.length} from ${item.name}`);
                        await yieldToUI();
                    }
                }
            }
            check();
            progress(92, "Building merged PDF...");
            await yieldToUI();
            const bytes = await merged.save({ useObjectStreams: true });
            return { bytes: bytes.buffer, pageCount: totalPages, mime: "application/pdf" };
        }

        if (action === "split") {
            const { buffer, groups, outputMode, baseName } = payload;
            let srcDoc;
            try {
                srcDoc = await PDFLib.PDFDocument.load(buffer, { ignoreEncryption: false });
            } catch (err) {
                if (err && /encrypt/i.test(String(err.message))) {
                    throw new Error("This PDF is password-protected or encrypted. Remove the password first.");
                }
                throw new Error(`Could not read PDF: ${err.message || "invalid PDF"}`);
            }

            if (outputMode === "combined") {
                const outDoc = await PDFLib.PDFDocument.create();
                const allIndices = [];
                groups.forEach((g) => g.pages.forEach((p) => allIndices.push(p - 1)));
                progress(25, `Extracting ${allIndices.length} pages...`);
                await yieldToUI();
                const copied = await outDoc.copyPages(srcDoc, allIndices);
                for (let i = 0; i < copied.length; i += 1) {
                    check();
                    outDoc.addPage(copied[i]);
                    if (i % 10 === 0) await yieldToUI();
                }
                progress(90, "Saving PDF...");
                await yieldToUI();
                const bytes = await outDoc.save({ useObjectStreams: true });
                return { bytes: bytes.buffer, fileCount: 1, pageCount: allIndices.length, mime: "application/pdf", filename: `${baseName}-extracted.pdf` };
            }

            if (groups.length === 1) {
                const g = groups[0];
                const outDoc = await PDFLib.PDFDocument.create();
                progress(30, `Extracting ${g.label}...`);
                await yieldToUI();
                const copied = await outDoc.copyPages(srcDoc, g.pages.map((p) => p - 1));
                copied.forEach((p) => outDoc.addPage(p));
                progress(90, "Saving PDF...");
                await yieldToUI();
                const bytes = await outDoc.save({ useObjectStreams: true });
                return { bytes: bytes.buffer, fileCount: 1, pageCount: g.pages.length, mime: "application/pdf", filename: `${baseName}-${g.fileSuffix}.pdf` };
            }

            const JSZip = await libs.jsZip();
            const zip = new JSZip();
            let totalPages = 0;
            for (let i = 0; i < groups.length; i += 1) {
                check();
                const g = groups[i];
                progress(Math.round((i / groups.length) * 80), `Creating part ${i + 1} of ${groups.length} (${g.label})`);
                await yieldToUI();
                const partDoc = await PDFLib.PDFDocument.create();
                const copied = await partDoc.copyPages(srcDoc, g.pages.map((p) => p - 1));
                copied.forEach((p) => partDoc.addPage(p));
                const partBytes = await partDoc.save({ useObjectStreams: true });
                zip.file(`${baseName}-${g.fileSuffix}.pdf`, partBytes);
                totalPages += g.pages.length;
            }
            check();
            progress(90, "Packaging ZIP archive...");
            await yieldToUI();
            const zipBytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
            return { bytes: zipBytes.buffer, fileCount: groups.length, pageCount: totalPages, mime: "application/zip", filename: `${baseName}-split.zip` };
        }

        if (action === "reorder") {
            const { buffer, items } = payload;
            let srcDoc;
            try {
                srcDoc = await PDFLib.PDFDocument.load(buffer, { ignoreEncryption: false });
            } catch (err) {
                if (err && /encrypt/i.test(String(err.message))) {
                    throw new Error("This PDF is password-protected or encrypted. Remove the password first.");
                }
                throw new Error(`Could not read PDF: ${err.message || "invalid PDF"}`);
            }
            const outDoc = await PDFLib.PDFDocument.create();
            progress(25, `Copying ${items.length} pages...`);
            await yieldToUI();
            const copied = await outDoc.copyPages(srcDoc, items.map((item) => item.pageNumber - 1));
            for (let i = 0; i < copied.length; i += 1) {
                check();
                const page = copied[i];
                const rot = items[i].rotation || 0;
                if (rot !== 0) {
                    const current = page.getRotation().angle || 0;
                    page.setRotation(PDFLib.degrees((current + rot) % 360));
                }
                outDoc.addPage(page);
                if (i % 8 === 0) {
                    progress(25 + Math.round(((i + 1) / copied.length) * 60), `Arranging page ${i + 1} of ${copied.length}`);
                    await yieldToUI();
                }
            }
            check();
            progress(92, "Saving reordered PDF...");
            await yieldToUI();
            const bytes = await outDoc.save({ useObjectStreams: true });
            return { bytes: bytes.buffer, pageCount: copied.length, mime: "application/pdf" };
        }

        if (action === "compressLossless") {
            progress(20, "Reading PDF structure...");
            await yieldToUI();
            let srcDoc;
            try {
                srcDoc = await PDFLib.PDFDocument.load(payload.buffer, { ignoreEncryption: false });
            } catch (err) {
                if (err && /encrypt/i.test(String(err.message))) {
                    throw new Error("This PDF is password-protected or encrypted. Remove the password first.");
                }
                throw new Error(`Could not read PDF: ${err.message || "invalid PDF"}`);
            }
            check();
            progress(50, "Rebuilding optimized streams...");
            await yieldToUI();
            const outDoc = await PDFLib.PDFDocument.create();
            const copied = await outDoc.copyPages(srcDoc, srcDoc.getPageIndices());
            copied.forEach((p) => outDoc.addPage(p));
            if (payload.stripMetadata) {
                outDoc.setTitle("");
                outDoc.setAuthor("");
                outDoc.setSubject("");
                outDoc.setKeywords([]);
                outDoc.setCreator("Daddy PDF");
                outDoc.setProducer("Daddy PDF");
            }
            check();
            progress(85, "Compressing object streams...");
            await yieldToUI();
            const bytes = await outDoc.save({ useObjectStreams: true, addDefaultPage: false });
            return { bytes: bytes.buffer, pageCount: copied.length, mime: "application/pdf" };
        }

        throw new Error(`Unsupported action: ${action}`);
    }

    function runPdfTask(action, payload, { onProgress, token } = {}) {
        const worker = getWorker();
        if (!worker) {
            return runMainThreadFallback(action, payload, onProgress, token);
        }

        const jobId = `job-${++jobCounter}`;
        const workerPayload = {
            ...payload,
            pdfLibUrl: resolveVendorUrl("pdf-lib.min.js"),
            jsZipUrl: resolveVendorUrl("jszip.min.js")
        };

        const transferList = [];
        if (workerPayload.buffer instanceof ArrayBuffer) {
            workerPayload.buffer = workerPayload.buffer.slice(0);
            transferList.push(workerPayload.buffer);
        }
        if (Array.isArray(workerPayload.files)) {
            workerPayload.files = workerPayload.files.map((item) => {
                const copy = item.buffer.slice(0);
                transferList.push(copy);
                return { name: item.name, buffer: copy };
            });
        }

        return new Promise((resolve, reject) => {
            let settled = false;
            const unsubCancel = token ? token.onCancel(() => {
                if (worker) {
                    try { worker.postMessage({ type: "cancel", jobId }); } catch (_) { /* ignore */ }
                }
            }) : () => {};

            function cleanup() {
                settled = true;
                unsubCancel();
                worker.removeEventListener("message", onMessage);
                worker.removeEventListener("error", onError);
            }

            function onMessage(event) {
                const data = event.data || {};
                if (data.jobId !== jobId || settled) return;
                if (data.type === "progress") {
                    if (onProgress) onProgress(data.percent, data.label);
                } else if (data.type === "done") {
                    cleanup();
                    resolve(data.result);
                } else if (data.type === "error") {
                    cleanup();
                    const err = new Error(data.message || "PDF processing failed");
                    if (data.code) err.code = data.code;
                    reject(err);
                }
            }

            function onError() {
                if (settled) return;
                cleanup();
                workerDisabled = true;
                runMainThreadFallback(action, payload, onProgress, token).then(resolve, reject);
            }

            worker.addEventListener("message", onMessage);
            worker.addEventListener("error", onError);
            worker.postMessage({ type: "run", jobId, action, payload: workerPayload }, transferList);
        });
    }

    // Modal Controller & Tool Registry
    const registry = new Map();
    const modalEl = document.querySelector("#tool-modal");
    const modalTitle = document.querySelector("#tool-modal-title");
    const modalTag = document.querySelector("#tool-modal-tag");
    const modalIcon = document.querySelector("#tool-modal-icon");
    const modalBody = document.querySelector("#tool-modal-body");

    let activeCleanup = null;
    let lastTriggerEl = null;

    function registerTool(config) {
        registry.set(config.id, config);
    }

    function closeModal() {
        if (typeof activeCleanup === "function") {
            try { activeCleanup(); } catch (_) { /* ignore */ }
            activeCleanup = null;
        }
        revokeAllObjectUrls();
        if (modalEl) modalEl.hidden = true;
        if (modalBody) modalBody.innerHTML = "";
        document.body.classList.remove("modal-open");
        if (lastTriggerEl && typeof lastTriggerEl.focus === "function") {
            lastTriggerEl.focus();
            lastTriggerEl = null;
        }
    }

    function openModal(toolId, triggerEl) {
        const tool = registry.get(toolId);
        if (!tool || !modalEl || !modalBody) return;

        if (typeof activeCleanup === "function") {
            try { activeCleanup(); } catch (_) { /* ignore */ }
            activeCleanup = null;
        }
        revokeAllObjectUrls();

        lastTriggerEl = triggerEl || document.activeElement;
        modalTag.textContent = tool.tag;
        modalTitle.textContent = tool.title;
        modalIcon.className = `tool-icon ${tool.color}`;
        modalIcon.innerHTML = iconSvg(tool.icon);
        modalBody.innerHTML = "";
        modalBody.scrollTop = 0;

        modalEl.hidden = false;
        document.body.classList.add("modal-open");

        const cleanup = tool.mount(modalBody);
        if (typeof cleanup === "function") activeCleanup = cleanup;

        const closeBtn = modalEl.querySelector(".modal-close");
        if (closeBtn) closeBtn.focus();
    }

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && modalEl && !modalEl.hidden) {
            event.preventDefault();
            closeModal();
        }
    });

    window.DaddyPDFCore = {
        libs,
        yieldToUI,
        escapeHtml,
        formatBytes,
        stripExt,
        sanitizeFilename,
        createObjectUrl,
        revokeObjectUrl,
        triggerDownload,
        releaseCanvas,
        createCancelToken,
        iconSvg,
        makeBanner,
        makeDropzone,
        createProgressController,
        makeResultBox,
        enableDragSort,
        parsePageRanges,
        buildEveryNGroups,
        openPdfJsDocument,
        runPdfTask,
        registerTool
    };

    window.DaddyPDFTools = {
        open: openModal,
        close: closeModal
    };
})();
