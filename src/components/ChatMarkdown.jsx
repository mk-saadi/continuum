import React, { useMemo } from "react";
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

export default function ChatMarkdown({ text, components }) {
	// Bare paths are swapped for markers before markdown parses the message, so
	// brackets and underscores inside a path are not eaten as link/emphasis
	// syntax. remarkLocalPaths then turns each marker back into a real link.
	const { text: source, paths } = useMemo(
		() => protectLocalPaths(normalizeLatexArrows(text)),
		[text],
	);
	return (
		<ReactMarkdown
				remarkPlugins={[remarkGfm, [remarkLocalPaths, { paths }]]}
				rehypePlugins={[rehypeRaw, rehypeMediaSources, [rehypeSanitize, mediaSchema], rehypeLinkedImages]}
				urlTransform={mediaUrlTransform}
				components={components}
			>
				{source}
			</ReactMarkdown>
	);
}
