// Renders the real ChatMessage component and asserts a relative markdown
// destination comes out as a clickable local link instead of a dead
// target="_blank" anchor (the bug: Electron denies that navigation silently).
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const directory = mkdtempSync(join(tmpdir(), 'chat-message-links-'));
const outfile = join(directory, 'ChatMessage.mjs');
symlinkSync(new URL('../node_modules', import.meta.url).pathname, join(directory, 'node_modules'), 'dir');

await esbuild.build({
	entryPoints: [new URL('../src/components/ChatMessage.jsx', import.meta.url).pathname],
	bundle: true, loader: { '.png': 'dataurl' },
	outfile,
	format: 'esm',
	banner: { js: "import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);" },
	platform: 'node',
	jsx: 'automatic',
	external: ['react', 'react/jsx-runtime', 'react-dom'],
	define: { 'process.env.NODE_ENV': '"test"' },
});

const { default: ChatMessage } = await import(pathToFileURL(outfile).href);
const React = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');

const message = content => ({ id: 'm1', role: 'assistant', content, created_at: '2026-11-11T00:00:00Z' });

const render = content =>
	renderToStaticMarkup(React.createElement(ChatMessage, { message: message(content), interactive: false }));

test.after(() => rmSync(directory, { recursive: true, force: true }));

test('a relative destination renders as a clickable local link', () => {
	const html = render('Two stages, in [thing.mjs](src/lib/thing.mjs):');
	assert.match(html, /<a href="src\/lib\/thing\.mjs"/, 'relative href must survive rendering');
	assert.doesNotMatch(html, /target="_blank"/, 'a relative file link must not be a dead external link');
	assert.match(html, /cursor-pointer/, 'the link must advertise that it is clickable');
});

test('absolute paths still open directly and web URLs still use the popover', () => {
	const absolute = render('See [thing.mjs](/home/user/src/thing.mjs).');
	assert.match(absolute, /<a href="\/home\/user\/src\/thing\.mjs"/);
	assert.doesNotMatch(absolute, /target="_blank"/);

	const web = render('See [docs](https://example.com/docs).');
	assert.match(web, /example\.com/);
});

test('anchors and scheme links are not treated as local files', () => {
	const anchors = render('Jump to [part](#section) and [mail](mailto:a@b.c).');
	assert.match(anchors, /href="#section"/);
	assert.match(anchors, /href="mailto:a@b\.c"/);
});

test('only explicitly labelled HTML code blocks offer Run beside Copy', () => {
	for (const language of ['html', 'HTML', 'htm']) {
		const html = render('```' + language + '\n<button>Hello</button>\n```');
		assert.match(html, /aria-label="Run HTML"/);
		assert.match(html, /aria-label="Copy code"/);
	}
	for (const language of ['javascript', 'jsx', 'text', '']) {
		assert.doesNotMatch(render('```' + language + '\n<button>Hello</button>\n```'), /aria-label="Run HTML"/);
	}
});

 test('local markdown media uses paragraph-safe wrappers and retains its folder link', () => {
  for (const content of ['![Photo](/tmp/photo.png)', 'Before ![Photo](/tmp/photo.png) after']) {
    const html = render(content);
    assert.match(html, /<span class="markdown-media-wrapper">/);
    assert.match(html, /<span class="markdown-media-folder"><a href="\/tmp"/);
    for (const paragraph of html.matchAll(/<p(?:\s[^>]*)?>[\s\S]*?<\/p>/g)) {
      assert.doesNotMatch(paragraph[0], /<div(?:\s|>)/);
    }
    assert.match(html, /src="media:\/\/files\/tmp\/photo.png"/);
  }
});


test('generated video Markdown renders the inline video player', () => {
  const html = render('![Generated video](/tmp/generated_media/result.mp4)');
  assert.match(html, /<video/);
  assert.match(html, /media:\/\/files\/tmp\/generated_media\/result.mp4/);
  assert.doesNotMatch(html, /<img/);
});
