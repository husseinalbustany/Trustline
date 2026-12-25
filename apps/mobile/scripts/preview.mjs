// Exports the preview (the app on invented data) as a folder that works from any address: `pnpm --filter mobile preview`.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = join(import.meta.dirname, '..');
const raw = join(root, 'dist-preview');
const out = join(raw, 'site');
rmSync(raw, { recursive: true, force: true });
execFileSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', 'dist-preview'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, EXPO_PUBLIC_PREVIEW: '1' } });

mkdirSync(join(out, 'fonts'), { recursive: true });
const scripts = readdirSync(join(raw, '_expo/static/js/web'));
// The larger file is the app; the other reads QR codes in a browser, which the preview does not do.
let code = scripts.map((f) => readFileSync(join(raw, '_expo/static/js/web', f), 'utf8')).sort((a, b) => b.length - a.length)[0];
for (const [, path] of new Map([...code.matchAll(/"(\/?assets\/[^"]+?\.(?:ttf|png))"/g)].map((m) => [m[1], m[1]]))) {
  const file = basename(path);
  if (file.endsWith('.ttf')) cpSync(join(raw, path), join(out, 'fonts', file));
  code = code.replaceAll(`"${path}"`, `"./fonts/${file}"`);
}
writeFileSync(join(out, 'app.js'), code);
writeFileSync(
  join(out, 'index.html'),
  `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trustline mobile app preview</title>
<meta name="claude:search" content="A clickable phone preview of the Trustline mobile app for hospitals, on invented data. Tap through the day's work, report an incident in four steps, follow it to its close, read and sign documents, take training and see figures and a risk map. Options switch the person, language, hospital look and dark mode. Also known as an app prototype or mockup.">
<style>
html,body{height:100%}
body{margin:0;overflow:hidden;background:#0c3336}
#root{display:flex;height:100%;flex:1}
#wait{position:fixed;inset:0;display:grid;place-items:center;color:#cfe6e4;font:600 17px/1.5 system-ui,sans-serif}
</style>
</head>
<body>
<div id="wait" role="status">Opening Trustline…</div>
<div id="root"></div>
<script src="./app.js"></script>
<script>{const root=document.getElementById('root'),wait=document.getElementById('wait');const done=()=>root.childElementCount&&(wait.remove(),true);if(!done()){const o=new MutationObserver(()=>done()&&o.disconnect());o.observe(root,{childList:true})}}</script>
</body>
</html>
`,
);
console.log(`Preview ready in ${out}`);
