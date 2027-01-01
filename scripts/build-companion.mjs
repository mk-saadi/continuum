import { build } from 'esbuild';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FiCopy } from 'react-icons/fi';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

// The isolated file:// renderer has no Node resolution or dev server access.
export async function buildCompanion(directory) {
  const source = 'src/main/companion';
  await mkdir(directory, {recursive:true});
  for (const name of ['panel.html','panel.css']) await copyFile(path.join(source,name),path.join(directory,name));
  // Use the chat icons without loading React in the compact mascot renderer.
  const icons = {FiCopy};
  const html = await readFile(path.join(source,'window.html'),'utf8');
  await writeFile(path.join(directory,'window.html'), html.replace(/<!-- icon:(\w+) -->/g,
    (_, name) => renderToStaticMarkup(createElement(icons[name], {'aria-hidden':true}))));
  await build({entryPoints:[source+'/window.css'],outdir:directory,bundle:true,loader:{'.png':'dataurl'},minify:true});
  return build({entryPoints:[source+'/window.js',source+'/panel.js'],outdir:directory,loader:{'.css':'empty'},bundle:true,format:'esm',splitting:true,
    minify:true,define:{'process.env.NODE_ENV':'"production"'}});
}

export function companionPlugin() {
  let directory;
  return {
    name:'continuum-companion',
    configResolved(config) { directory = path.resolve(config.root,config.build.outDir,'companion'); },
    async configureServer(server) {
      await buildCompanion(directory);
      server.watcher.on('change',file => {
        if (/[/\\]companion[/\\]|chat-surfaces.css|scrollbars.css|ChatMarkdown|ComposerModelSelect|FormControls|particleMascot|mascotStatus|mascotHud|mascotGreeting|mascotSphere/.test(file) && !file.startsWith(directory))
          buildCompanion(directory).catch(error => server.config.logger.error(error.message));
      });
    },
    async writeBundle() { await buildCompanion(directory); },
  };
}
