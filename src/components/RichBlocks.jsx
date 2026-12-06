import { Timeline, Callout, Choices } from './chat/ResponseBlocks.jsx';
import { flowConnections, flowCurve } from '../lib/flowConnections.mjs';
import Tooltip from "./Tooltip.jsx";
import React, { useState, useRef, useLayoutEffect, useId } from "react";
import { jsonrepair } from "jsonrepair";
import { mediaSource, isVideoSource } from "../lib/markdownMedia.mjs";
import MediaLightbox from "./chat/MediaLightbox.jsx";

export const RICH_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const clip = (s, n = 400) => String(s ?? "").slice(0, n);

export function parseRichBlock(raw, streaming = false) {
	try {
		return JSON.parse(raw);
	} catch {
		if (streaming) return null;
		try {
			return JSON.parse(jsonrepair(String(raw ?? "")));
		} catch {
			return null;
		}
	}
}

function Swatches({ colors }) {
	const safe = (Array.isArray(colors) ? colors : []).filter((c) => RICH_HEX.test(c)).slice(0, 4);
	if (!safe.length) return null;
	return (
		<div className="rich-swatches" aria-hidden="true">
			{safe.map((c, i) => (
				<span key={i} style={{ backgroundColor: c }} />
			))}
		</div>
	);
}

function Cards({ data }) {
	const items = (data.items ?? []).slice(0, 8);
	const [lightboxIndex, setLightboxIndex] = useState(null);
	const cards = items.map((item) => {
		const mediaSrc = item.media ? mediaSource(item.media) : "";
		return { item, mediaSrc, isVideo: Boolean(mediaSrc) && isVideoSource(mediaSrc) };
	});
	const mediaItems = [];
	for (const card of cards) {
		if (!card.mediaSrc) continue;
		card.mediaIndex = mediaItems.length;
		mediaItems.push({
			src: card.mediaSrc,
			video: card.isVideo,
			title: clip(card.item.title, 100),
		});
	}
	return (
		<div className="rich-block">
			{data.title && <div className="rich-title">{clip(data.title, 120)}</div>}
			<div className="rich-cards" data-cols={data.columns === 1 ? 1 : 2}>
				{cards.map(({ item, mediaSrc, isVideo, mediaIndex }, i) => {
					const label = clip(item.title, 100) || (isVideo ? "Video" : "Image");
					return (
						<div className="rich-card" key={i}>
							{!mediaSrc && <Swatches colors={item.swatches} />}
							{mediaSrc && (
								<Tooltip content={`Open ${isVideo ? "video" : "image"}`}>
									<button
										type="button"
										className="rich-card-media-button"
										aria-label={`Open ${isVideo ? "video" : "image"}: ${label}`}
										onClick={() => setLightboxIndex(mediaIndex)}
									>
										{isVideo ? (
											<video
												className="rich-card-media"
												src={mediaSrc}
												muted
												playsInline
												preload="metadata"
											/>
										) : (
											<img
												className="rich-card-media"
												src={mediaSrc}
												alt={label}
												loading="lazy"
											/>
										)}
									</button>
								</Tooltip>
							)}
							<div className="rich-card-main">
								<div className="rich-card-title">{clip(item.title, 100)}</div>
								{item.badge && <span className="rich-badge">{clip(item.badge, 40)}</span>}
								{item.body && <p className="rich-card-body">{clip(item.body)}</p>}
								{item.note && <p className="rich-card-note">{clip(item.note, 200)}</p>}
							</div>
						</div>
					);
				})}
			</div>
			{lightboxIndex != null && (
				<MediaLightbox
					items={mediaItems}
					index={lightboxIndex}
					onIndexChange={setLightboxIndex}
					onClose={() => setLightboxIndex(null)}
				/>
			)}
		</div>
	);
}

function laneOf(entry) {
	if (typeof entry === "string") return { title: entry };
	if (!entry || typeof entry !== "object") return null;
	const title = pickLabel(entry, "title");
	if (!title) return null;
	return { id: entry.id, title, body: typeof entry.body === "string" ? entry.body : undefined };
}

function Flow({ data }) {
	const steps = (data.steps ?? []).slice(0, 8);
	const cardsByRow = steps.map(step => {
		const lanes = Array.isArray(step?.parallel) ? step.parallel.slice(0,4).map(laneOf).filter(Boolean) : null;
		return lanes?.length ? lanes : [step];
	});
	const root = useRef(null);
	const markerId = `flow-arrow-${useId().replace(/:/g, '')}`;
	const [geometry, setGeometry] = useState({ width: 0, height: 0, paths: [] });
	useLayoutEffect(() => {
		const element = root.current;
		if (!element) return;
		const measure = () => {
			const bounds = element.getBoundingClientRect();
			const rows = [...element.querySelectorAll(':scope > .rich-flow-row')];
			const paths = [];
			for (const edge of flowConnections(cardsByRow, data.edges)) {
				const source = rows[edge.from[0]]?.children[edge.from[1]]?.getBoundingClientRect();
				const target = rows[edge.to[0]]?.children[edge.to[1]]?.getBoundingClientRect();
				if (!source || !target) continue;
				paths.push({ d: flowCurve(
					{ x: source.left + source.width/2 - bounds.left, y: source.bottom - bounds.top },
					{ x: target.left + target.width/2 - bounds.left, y: target.top - bounds.top }
				), arrow: true });
			}

			const next = { width: bounds.width, height: bounds.height, paths };
			setGeometry(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		element.querySelectorAll('.rich-flow-row, .rich-card').forEach(card => observer.observe(card));
		return () => observer.disconnect();
	}, [data]);
	return (
		<div className="rich-block">
			{data.title && <div className="rich-title">{clip(data.title, 120)}</div>}
			<div className="rich-flow" ref={root}>
				<svg className="rich-flow-connectors" width={geometry.width} height={geometry.height} aria-hidden="true" focusable="false">
					<defs><marker id={markerId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto" markerUnits="strokeWidth"><path d="M 0 0 L 10 5 L 0 10 Z" fill="currentColor" /></marker></defs>
					{geometry.paths.map((path, i) => <path key={i} d={path.d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" markerEnd={path.arrow ? `url(#${markerId})` : undefined} />)}
				</svg>
				{steps.map((step, i) => {
					const lanes = Array.isArray(step?.parallel) ? step.parallel.slice(0, 4).map(laneOf).filter(Boolean) : null;
					const cards = lanes?.length ? lanes : [step];
					return <div className="rich-flow-row" key={i}>
						{cards.map((card, j) => <div className="rich-card" key={j}><div className="rich-card-main">
							<div className="rich-card-title">{clip(card?.title ?? '', 100)}</div>
							{card?.body && <p className="rich-card-body">{clip(card.body, 240)}</p>}
						</div></div>)}
					</div>;
				})}
			</div>
		</div>
	);
}

const RENDERERS = { cards: Cards, flow: Flow, timeline: Timeline, callout: Callout, choices: Choices, choice: Choices };

// Models improvise shapes (taught {"items":[...]} but emit [...] or plain
// strings). Normalize liberally; unshaped or empty payloads fall back to a
// code block instead of rendering empty chrome.
const LABEL_KEYS = ["title", "text", "label", "task", "name", "content", "body"];

function pickLabel(entry, textKey) {
	if (typeof entry === "string") return entry;
	const it = entry ?? {};
	for (const key of [textKey, ...LABEL_KEYS]) {
		const value = it[key];
		if (typeof value === "string" && value.trim()) return value;
		if (typeof value === "number") return String(value);
	}
	return "";
}

function normalizeData(kind, parsed) {
	if (kind === 'timeline') return Array.isArray(parsed?.events) && parsed.events.length && parsed.events.every(event => event && typeof event.title === 'string') ? parsed : null;
	if (kind === 'callout') return typeof parsed?.title === 'string' && typeof parsed?.body === 'string' ? parsed : null;
	if (kind === 'choices' || kind === 'choice') return typeof parsed?.question === 'string' && Array.isArray(parsed.options) && parsed.options.length ? parsed : null;
	const key = kind === "flow" ? "steps" : "items";
	const list = Array.isArray(parsed) ? parsed : parsed?.[key];
	if (!Array.isArray(list) || !list.length) return null;
	const shape = (entry, textKey) =>
		typeof entry === "string" ? { [textKey]: entry } : { ...(entry ?? {}), [textKey]: pickLabel(entry, textKey) };
	if (kind === "flow") return { title: parsed?.title, edges: parsed?.edges, steps: list.map((s) => shape(s, "title")) };
	return { ...parsed, [key]: list.map((it) => shape(it, "title")) };
}

export function RichBlock({ kind, raw, streaming, fallback }) {
	const parsed = parseRichBlock(raw, streaming);
	const Renderer = RENDERERS[kind];
	const data = parsed && Renderer ? normalizeData(kind, parsed) : null;
	if (!data) {
		return streaming ? <div className="rich-block rich-skeleton" /> : fallback;
	}
	return <Renderer key={raw} data={data} />;
}
