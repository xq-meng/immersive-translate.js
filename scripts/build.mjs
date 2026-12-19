import {build} from 'esbuild';
import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = new URL('../immersive-translate.user.js', import.meta.url);

async function bundle(entry, define = {}) {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [entry],
    format: 'iife',
    banner: {js:"'use strict';"},
    bundle: true,
    write: false,
    charset: 'utf8',
    target: 'es2022',
    loader: {'.css':'text'},
    define,
  });
  return result.outputFiles[0].text;
}

// A settings tab runs in a different JavaScript realm. Bundle its imports
// independently, then embed the result as data in the userscript.
const settings = await bundle('src/settings/view.js');
if (/<\/script|\bGM[_\.]/i.test(settings)) {
  throw new Error('The settings view must be safe to embed and independent of GM APIs');
}
const script = await bundle('src/main.js', {SETTINGS_JS:JSON.stringify(settings)});
const metadata = await readFile(new URL('../src/userscript.meta', import.meta.url), 'utf8');
const text = metadata.trimEnd() + '\n\n// Generated from src/ with npm run build.\n' + script;
new Script(text, {filename:'immersive-translate.user.js'});

if (process.argv.includes('--check')) {
  if (text !== await readFile(output, 'utf8')) {
    throw new Error('The userscript is out of date. Run npm run build.');
  }
} else {
  await writeFile(output, text);
}
