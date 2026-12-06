const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const esbuild=require('esbuild');
test('callout bodies allow inline formatting and safe links without HTML or rich nesting',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'callout-markdown-'));
 try {
 esbuild.buildSync({stdin:{contents:`import React from 'react';import{renderToStaticMarkup}from'react-dom/server';import{Callout}from'./src/components/chat/ResponseBlocks.jsx';export const render=body=>renderToStaticMarkup(<Callout data={{title:'Plain **title**',body}}/>);`,loader:'jsx',resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',outfile:path.join(dir,'render.cjs')});
 const {render}=require(path.join(dir,'render.cjs'));
 const html=render('**Bold** *italic* ~~old~~ `code` [Docs](https://example.com)');
 for(const expected of ['<strong>Bold</strong>','<em>italic</em>','<del>old</del>','<code>code</code>','href="https://example.com"'])assert.ok(html.includes(expected),expected);
 assert.ok(html.includes('Plain **title**'));
 const unsafe=render('<script>alert(1)</script>\n\n![image](https://example.com/x.png) [bad](javascript:alert%281%29)');
 assert.doesNotMatch(unsafe,/<script|<img|href="javascript:/i);
 const blocks=render('# Heading\n\n- One\n- Two');
 assert.doesNotMatch(blocks,/<h1|<ul|<li/);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
