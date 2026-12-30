import React, { useLayoutEffect, useMemo, useRef } from "react";
import { mediaUrlTransform, rehypeMediaSources, mediaSchema } from "../lib/markdownMedia.mjs";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { normalizeLatexArrows } from "../lib/latexArrows.mjs";
import { protectLocalPaths, remarkLocalPaths } from "../lib/remarkLocalPaths.mjs";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";

function rehypeLinkedImages() {
  return tree => {
    const visit = (node, linked = false) => {
      if (node.tagName === 'img' && linked) node.properties = { ...node.properties, dataLinkedImage: 'true' };
      for (const child of node.children || []) visit(child, linked || node.tagName === 'a');
    };
    visit(tree);
  };
}

const revealDuration = 180;

// Keep the parser input intact. Only decorate newly appended prose after
// sanitization, leaving code strings and the existing Markdown tree intact.
function rehypeReveal(batches) {
  return tree => {
    const visit = parent => {
      if (!parent.children || ['code', 'pre', 'kbd', 'textarea'].includes(parent.tagName)) return;
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const node = parent.children[i];
        const end = node.position?.end.offset;
        if (end != null && end <= batches[0].start) continue;
        if (node.type !== 'text') { visit(node); continue; }
        if (end == null || !node.value.trim()) continue;
        const parts = [];
        let right = node.value.length;
        for (let j = batches.length - 1; j >= 0 && right; j--) {
          const {start, time} = batches[j];
          if (start >= end) continue;
          // Markdown entities and escapes can make source and rendered lengths differ.
          const left = Math.max(0, node.value.length - (end - start));
          parts.unshift({type:'element', tagName:'stream-reveal', properties:{time},
            children:[{type:'text', value:node.value.slice(left, right)}]});
          right = left;
        }
        if (right) parts.unshift({type:'text', value:node.value.slice(0, right)});
        parent.children.splice(i, 1, ...parts);
      }
    };
    visit(tree);
  };
}

function Reveal({time, children}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const elapsed = performance.now() - time;
    if (elapsed >= revealDuration) return;
    const animation = ref.current.animate([{opacity:0.55}, {opacity:1}],
      {duration:revealDuration, easing:'ease-out', delay:-elapsed});
    return () => animation.cancel();
  }, [time]);
  return <span ref={ref} className="stream-reveal">{children}</span>;
}

export default function ChatMarkdown({ text, components, streaming = false }) {
	// Bare paths are swapped for markers before markdown parses the message, so
	// brackets and underscores inside a path are not eaten as link/emphasis
	// syntax. remarkLocalPaths then turns each marker back into a real link.
	const { text: source, paths } = useMemo(
		() => protectLocalPaths(normalizeLatexArrows(text)),
		[text],
	);
  const previous = useRef(null);
  const batches = useMemo(() => {
    if (!streaming || !source || typeof window === 'undefined' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return [];
    const last = previous.current;
    // Mounting a background chat can restore an entire response at once.
    if (!last || !source.startsWith(last.source)) return [];
    const time = performance.now();
    const recent = last.batches.filter(batch => time - batch.time < revealDuration);
    if (source.length > last.source.length) recent.push({start:last.source.length, time});
    return recent;
  }, [source, streaming]);
  useLayoutEffect(() => { previous.current = {source, batches}; }, [source, batches]);
  const plugins = [rehypeRaw, rehypeMediaSources, [rehypeSanitize, mediaSchema], rehypeLinkedImages];
  if (batches.length) plugins.push([rehypeReveal, batches]);
	return (
		<ReactMarkdown
				remarkPlugins={[remarkGfm, [remarkLocalPaths, { paths }]]}
				rehypePlugins={plugins}
				urlTransform={mediaUrlTransform}
				components={streaming ? {...components, 'stream-reveal': Reveal} : components}
			>
				{source}
			</ReactMarkdown>
	);
}
