import Tooltip from "../Tooltip.jsx";
import React, { useState, useEffect } from "react";
import { FiCode, FiFile, FiFileText, FiFilm, FiImage, FiFileMinus } from "react-icons/fi";
import { MediaGalleryProvider, useRegisterMedia } from "./MediaGallery.jsx";

function displayName(filePath) {
	return String(filePath ?? "")
		.split(/[\\/]/)
		.pop()
		.replace(/^\d+-[0-9a-f-]{36}-/i, "");
}

export function isImageAttachment(attachment) {
	return String(attachment?.mime_type ?? attachment?.type ?? "").toLowerCase().startsWith("image/") || /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i.test(attachment?.file_path || attachment?.name || "");
}

function kindOf(attachment) {
	const mime = String(attachment?.mime_type ?? "").toLowerCase();
	const path = String(attachment?.file_path ?? "").toLowerCase();
	if (isImageAttachment(attachment)) return "image";
	if (mime.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi|m2ts|mts|mpeg|mpg|m4v|ogv|3gp|3g2|wmv|flv|vob)$/.test(path)) return "video";
	if (mime === "application/pdf" || path.endsWith(".pdf")) return "pdf";
	if (/text\/|json|csv|tab-separated|markdown|html|css|xml|javascript/.test(mime)) return "doc";
	if (/\.(txt|md|csv|tsv|json|js|mjs|cjs|jsx|ts|tsx|py|html|css|xml|yaml|yml|toml|ini|sh|sql|log|c|h|cpp|java|go|rs|rb|php)$/.test(path))
		return "code";
	return "file";
}

const KIND_ICON = {
	pdf: FiFileText,
	doc: FiFileText,
	code: FiCode,
	file: FiFile,
};

// Decode only one visible video at a time and retain just a small still.
let posterQueue = Promise.resolve();
function videoPoster(load, current) {
    const job = posterQueue.then(async () => {
        if (!current()) return null;
        const src = await load();
        if (!src || !current()) return null;
        const video = document.createElement("video");
        try {
            video.muted = true;
            await new Promise((resolve, reject) => {
                const timer = setTimeout(reject, 5000);
                video.onloadeddata = () => { clearTimeout(timer); resolve(); };
                video.onerror = () => { clearTimeout(timer); reject(); };
                video.src = src;
            });
            const canvas = document.createElement("canvas");
            const ratio = Math.min(1, 360 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.max(1, Math.round(video.videoWidth * ratio));
            canvas.height = Math.max(1, Math.round(video.videoHeight * ratio));
            canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
            return canvas.toDataURL("image/jpeg", 0.8);
        } finally {
            video.removeAttribute("src");
            video.load();
        }
    });
    posterQueue = job.then(() => {}, () => {});
    return job;
}

function AttachmentCard({ attachment, onOpenFile }) {
	const [failed, setFailed] = useState(false);
	const kind = kindOf(attachment);
	const media = kind === "image" || kind === "video";
	const name = attachment.name || displayName(attachment?.file_path) || "Attachment";
	const [src, setSrc] = useState(null);
    const [problem, setProblem] = useState("");
    const button = React.useRef(null);
    const { session_id: sessionId, id, version_id: versionId, omitted } = attachment;
    const request = React.useCallback(async (thumbnail = false) =>
        window.api.previewAttachment({sessionId, attachment:{id}, thumbnail}),
        [sessionId, id]);
    const load = React.useCallback(async () => {
        const result = await request();
        return result.dataUrl || null;
    }, [request]);
    const registration = useRegisterMedia(media && !omitted && !failed ? {load, video:kind === "video", title:name} : null);

    const poster = kind === "video" && !!onOpenFile;
    useEffect(() => {
        if ((!poster && kind !== "image") || !versionId || omitted || !button.current) return;
        let active = true, visible = false, generation = 0;
        const refresh = async event => {
            if (!visible || (event?.detail?.sessionId && event.detail.sessionId !== sessionId)) return;
            const current = ++generation;
            if (poster) {
                const valid = () => active && current === generation;
                const still = await videoPoster(load, valid).catch(() => null);
                if (valid()) setSrc(still);
                return;
            }
            try {
                const result = await request(true);
                if (!active || current !== generation) return;
                setSrc(result.dataUrl || "");
                setFailed(!!result.unavailable);
                setProblem("");
            } catch (error) {
                if (active && current === generation) { setProblem(error.message); setFailed(true); }
            }
        };
        const observer = new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            if (visible) refresh();
            else { generation++; setSrc(null); }
        }, {rootMargin:"160px"});
        observer.observe(button.current);
        window.addEventListener("attachments-changed", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            active = false;
            observer.disconnect();
            window.removeEventListener("attachments-changed", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [kind, versionId, omitted, request, sessionId, load, poster]);
    const open = async () => {
        if (media) {
            if (registration) registration.gallery.open(registration.id);
            return;
        }
        if (onOpenFile) return onOpenFile(attachment, name);
        try { await window.api?.openAttachment?.({sessionId:attachment.session_id,attachment:{id:attachment.id}}); }
        catch(error) { setProblem(error.message); setFailed(true); }
    };

    if ((failed && kind !== "image") || attachment.omitted) return (
        <div role="status" className="flex w-36 min-w-0 flex-col items-center gap-1 py-3 text-xs text-[var(--text-muted)]" title={attachment.file_path || name}>
            <FiFileMinus aria-hidden="true" size={24} className="shrink-0"/>
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            <span className="text-[10px]">{attachment.omitted ? "File omitted" : problem ? "File unavailable" : "File was deleted"}</span>
        </div>
    );

    if (kind === "image" && !onOpenFile) return (
        <button ref={button} type="button" aria-label={`View image ${name}`} onClick={open}
            className="block h-24 w-36 shrink-0 cursor-zoom-in overflow-hidden ui-radius-control">
            {src && !failed ? <img src={src} decoding="async" alt={name} loading="lazy" className="h-24 w-full object-cover" onError={() => setFailed(true)} />
                : <span role="status" className="flex h-24 items-center justify-center text-xs text-[var(--text-muted)]">{failed ? (problem ? "File unavailable" : "File was deleted") : src === null ? "Loading image…" : <FiImage size={24} />}</span>}
        </button>
    );

	return (
		<div className="w-44 shrink-0">
        <Tooltip content={`${name}\n${attachment?.file_path ?? ""}\n${media ? "Click to view" : "Click to open"}`}>
          <button
			type="button"
			ref={button}
            aria-label={`${media ? "View" : "Open"} attachment ${name}`}
			onClick={open}
			className={onOpenFile ? "work-file-card sk-surface-panel" : "w-36 shrink-0 cursor-pointer overflow-hidden ui-radius-control border border-[var(--attachment-border)] bg-[var(--surface-raised)] text-left transition-colors hover:border-[var(--edit-border)]"}
		>
			<span className="flex h-24 w-full items-center justify-center overflow-hidden bg-black/25">
				{kind === "video" && src ? (
                    <img src={src} alt="" className="h-full w-full object-cover" />
                ) : kind === "image" ? (
                    src && !failed ? <img src={src} alt={name} className="h-full w-full object-cover" onError={() => setFailed(true)} />
                      : <span role="status" className="text-xs">{failed ? "File unavailable" : "Loading image…"}</span>
                ) : React.createElement(kind === "video" ? FiFilm : KIND_ICON[kind] ?? FiFile, {
                    size: 26,
                    "aria-hidden": true,
                    className: kind === "pdf" ? "text-[var(--error)]" : "text-[var(--text-muted)]",
                })}
			</span>
			<span className="block truncate px-2 pb-1 pt-1.5 text-[11px] font-medium text-[var(--text-primary)]">
				{name}
			</span>
			<span className="block px-2 pb-1.5 text-[10px] uppercase tracking-wide text-[var(--text-muted)]">
				{kind === "image" ? "Image" : kind === "video" ? "Video" : kind === "pdf" ? "PDF" : "File"}
			</span>
		</button>
        </Tooltip>

        {problem && <p role="status" className="text-[11px] text-[var(--error)]">{problem}</p>}
        </div>
	);
}

export default function AttachmentPreview({ attachments, onOpenFile }) {
	if (!attachments?.length) return null;
	return (
		<MediaGalleryProvider>
			<ul
				aria-label="Message attachments"
				className="flex flex-wrap gap-2 whitespace-normal"
			>
				{attachments.map((attachment) => (
					<li key={attachment.id || attachment.file_path}>
						<AttachmentCard key={attachment.version_id + ":" + Boolean(attachment.omitted)} attachment={attachment} onOpenFile={onOpenFile} />
					</li>
				))}
			</ul>
		</MediaGalleryProvider>
	);
}
