"use strict";

/* global importScripts, PDFLib, JSZip */

let pdfLibLoaded = false;
let jsZipLoaded = false;
const cancelledJobs = new Set();

function ensurePdfLib(url) {
    if (!pdfLibLoaded) {
        importScripts(url);
        pdfLibLoaded = true;
    }
}

function ensureJsZip(url) {
    if (!jsZipLoaded) {
        importScripts(url);
        jsZipLoaded = true;
    }
}

function throwIfCancelled(jobId) {
    if (cancelledJobs.has(jobId)) {
        const err = new Error("Cancelled by user");
        err.code = "CANCELLED";
        throw err;
    }
}

function postProgress(jobId, percent, label) {
    self.postMessage({ type: "progress", jobId, percent, label });
}

async function handleInspect(jobId, payload) {
    ensurePdfLib(payload.pdfLibUrl);
    const doc = await PDFLib.PDFDocument.load(payload.buffer, { ignoreEncryption: false });
    return { pageCount: doc.getPageCount() };
}

async function handleMerge(jobId, payload) {
    ensurePdfLib(payload.pdfLibUrl);
    const merged = await PDFLib.PDFDocument.create();
    const files = payload.files;
    let totalPages = 0;

    for (let i = 0; i < files.length; i += 1) {
        throwIfCancelled(jobId);
        const item = files[i];
        postProgress(jobId, Math.round((i / files.length) * 85), `Reading file ${i + 1} of ${files.length}: ${item.name}`);

        let srcDoc;
        try {
            srcDoc = await PDFLib.PDFDocument.load(item.buffer, { ignoreEncryption: false });
        } catch (err) {
            if (err && /encrypt/i.test(String(err.message))) {
                throw new Error(`"${item.name}" is password-protected or encrypted. Remove the password first.`);
            }
            throw new Error(`Could not read "${item.name}": ${err.message || "invalid PDF"}`);
        }

        const pageCount = srcDoc.getPageCount();
        const indices = Array.from({ length: pageCount }, (_, idx) => idx);
        const copied = await merged.copyPages(srcDoc, indices);

        for (let p = 0; p < copied.length; p += 1) {
            throwIfCancelled(jobId);
            merged.addPage(copied[p]);
            totalPages += 1;
            if (p % 10 === 0) {
                const pct = Math.round(((i + (p + 1) / Math.max(1, copied.length)) / files.length) * 85);
                postProgress(jobId, pct, `Adding page ${p + 1} of ${copied.length} from ${item.name}`);
            }
        }
    }

    throwIfCancelled(jobId);
    postProgress(jobId, 92, "Building merged PDF...");
    const bytes = await merged.save({ useObjectStreams: true });
    return {
        bytes: bytes.buffer,
        pageCount: totalPages,
        mime: "application/pdf",
        transfer: [bytes.buffer]
    };
}

async function handleSplit(jobId, payload) {
    ensurePdfLib(payload.pdfLibUrl);
    const { buffer, groups, outputMode, baseName, jsZipUrl } = payload;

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
        postProgress(jobId, 20, `Extracting ${allIndices.length} pages...`);
        const copied = await outDoc.copyPages(srcDoc, allIndices);
        copied.forEach((page) => outDoc.addPage(page));
        throwIfCancelled(jobId);
        postProgress(jobId, 88, "Saving extracted PDF...");
        const bytes = await outDoc.save({ useObjectStreams: true });
        return {
            bytes: bytes.buffer,
            fileCount: 1,
            pageCount: allIndices.length,
            mime: "application/pdf",
            filename: `${baseName}-extracted.pdf`,
            transfer: [bytes.buffer]
        };
    }

    if (groups.length === 1) {
        const group = groups[0];
        const outDoc = await PDFLib.PDFDocument.create();
        const indices = group.pages.map((p) => p - 1);
        postProgress(jobId, 30, `Extracting pages ${group.label}...`);
        const copied = await outDoc.copyPages(srcDoc, indices);
        copied.forEach((page) => outDoc.addPage(page));
        throwIfCancelled(jobId);
        postProgress(jobId, 90, "Saving PDF...");
        const bytes = await outDoc.save({ useObjectStreams: true });
        return {
            bytes: bytes.buffer,
            fileCount: 1,
            pageCount: group.pages.length,
            mime: "application/pdf",
            filename: `${baseName}-${group.fileSuffix}.pdf`,
            transfer: [bytes.buffer]
        };
    }

    ensureJsZip(jsZipUrl);
    const zip = new JSZip();
    let totalPages = 0;

    for (let i = 0; i < groups.length; i += 1) {
        throwIfCancelled(jobId);
        const group = groups[i];
        postProgress(jobId, Math.round((i / groups.length) * 80), `Creating part ${i + 1} of ${groups.length} (${group.label})`);
        const partDoc = await PDFLib.PDFDocument.create();
        const indices = group.pages.map((p) => p - 1);
        const copied = await partDoc.copyPages(srcDoc, indices);
        copied.forEach((page) => partDoc.addPage(page));
        const partBytes = await partDoc.save({ useObjectStreams: true });
        zip.file(`${baseName}-${group.fileSuffix}.pdf`, partBytes);
        totalPages += group.pages.length;
    }

    throwIfCancelled(jobId);
    postProgress(jobId, 90, "Packaging ZIP archive...");
    const zipBytes = await zip.generateAsync({ type: "uint8array", compression: "STORE" });
    return {
        bytes: zipBytes.buffer,
        fileCount: groups.length,
        pageCount: totalPages,
        mime: "application/zip",
        filename: `${baseName}-split.zip`,
        transfer: [zipBytes.buffer]
    };
}

async function handleReorder(jobId, payload) {
    ensurePdfLib(payload.pdfLibUrl);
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
    const indices = items.map((item) => item.pageNumber - 1);
    postProgress(jobId, 25, `Copying ${items.length} pages in new order...`);
    const copied = await outDoc.copyPages(srcDoc, indices);

    for (let i = 0; i < copied.length; i += 1) {
        throwIfCancelled(jobId);
        const page = copied[i];
        const extraRotation = items[i].rotation || 0;
        if (extraRotation !== 0) {
            const current = page.getRotation().angle || 0;
            page.setRotation(PDFLib.degrees((current + extraRotation) % 360));
        }
        outDoc.addPage(page);
        if (i % 10 === 0) {
            postProgress(jobId, 25 + Math.round(((i + 1) / copied.length) * 60), `Arranging page ${i + 1} of ${copied.length}`);
        }
    }

    throwIfCancelled(jobId);
    postProgress(jobId, 92, "Saving reordered PDF...");
    const bytes = await outDoc.save({ useObjectStreams: true });
    return {
        bytes: bytes.buffer,
        pageCount: copied.length,
        mime: "application/pdf",
        transfer: [bytes.buffer]
    };
}

async function handleCompressLossless(jobId, payload) {
    ensurePdfLib(payload.pdfLibUrl);
    postProgress(jobId, 20, "Reading PDF structure...");

    let srcDoc;
    try {
        srcDoc = await PDFLib.PDFDocument.load(payload.buffer, { ignoreEncryption: false });
    } catch (err) {
        if (err && /encrypt/i.test(String(err.message))) {
            throw new Error("This PDF is password-protected or encrypted. Remove the password first.");
        }
        throw new Error(`Could not read PDF: ${err.message || "invalid PDF"}`);
    }

    throwIfCancelled(jobId);
    postProgress(jobId, 45, "Copying pages into optimized stream...");
    const outDoc = await PDFLib.PDFDocument.create();
    const indices = srcDoc.getPageIndices();
    const copied = await outDoc.copyPages(srcDoc, indices);
    copied.forEach((p) => outDoc.addPage(p));

    if (payload.stripMetadata) {
        outDoc.setTitle("");
        outDoc.setAuthor("");
        outDoc.setSubject("");
        outDoc.setKeywords([]);
        outDoc.setCreator("Daddy PDF");
        outDoc.setProducer("Daddy PDF");
    }

    throwIfCancelled(jobId);
    postProgress(jobId, 82, "Compressing object streams...");
    const bytes = await outDoc.save({
        useObjectStreams: true,
        addDefaultPage: false
    });

    return {
        bytes: bytes.buffer,
        pageCount: copied.length,
        mime: "application/pdf",
        transfer: [bytes.buffer]
    };
}

self.addEventListener("message", async (event) => {
    const data = event.data || {};
    if (data.type === "cancel") {
        cancelledJobs.add(data.jobId);
        return;
    }

    const { jobId, action, payload } = data;
    try {
        let result;
        if (action === "inspect") result = await handleInspect(jobId, payload);
        else if (action === "merge") result = await handleMerge(jobId, payload);
        else if (action === "split") result = await handleSplit(jobId, payload);
        else if (action === "reorder") result = await handleReorder(jobId, payload);
        else if (action === "compressLossless") result = await handleCompressLossless(jobId, payload);
        else throw new Error(`Unknown worker action: ${action}`);

        const transfer = Array.isArray(result.transfer) ? result.transfer : [];
        delete result.transfer;
        self.postMessage({ type: "done", jobId, result }, transfer);
    } catch (err) {
        self.postMessage({
            type: "error",
            jobId,
            code: err && err.code ? err.code : "ERROR",
            message: err && err.message ? err.message : String(err)
        });
    } finally {
        cancelledJobs.delete(jobId);
    }
});
