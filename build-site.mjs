import { copyFile, cp, mkdir } from 'node:fs/promises';

// The deployment must not publish functions, tests, source archives or node_modules.
await mkdir('dist', { recursive: true });
for (const file of [
  'index.html', 'manifest.json', 'sw.js', 'icon.svg', 'icon-192.png',
  'icon-512.png', 'icon-1024.png', 'quiz-extra.js', 'duels.js', 'duels.css', 'academy.js', 'academy.css',
  'admin-tools.js', 'admin-tools.css', 'standings.js'
]) {
  await copyFile(file, 'dist/' + file);
}
await cp('assets', 'dist/assets', {recursive: true});
