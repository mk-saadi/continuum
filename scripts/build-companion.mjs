import { build } from 'esbuild';
import { mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

// The isolated file:// renderer has no Node resolution or dev server access.
export async function buildCompanion(directory) {
  const source = 'src/main/companion';
  await mkdir(directory, {recursive:true});
  await Promise.all(['window.css','window.html'].map(name => copyFile(path.join(source,name),path.join(directory,name))));
  return build({entryPoints:[source+'/window.js'],outdir:directory,loader:{'.css':'empty'},bundle:true,format:'esm',splitting:true,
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
        if (/[/\\]companion[/\\]|ChatMarkdown|ComposerModelSelect|FormControls|particleMascot|mascotSphere/.test(file) && !file.startsWith(directory))
          buildCompanion(directory).catch(error => server.config.logger.error(error.message));
      });
    },
    async writeBundle() { await buildCompanion(directory); },
  };
}
