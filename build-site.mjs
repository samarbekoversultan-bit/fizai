import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';

// The deployment must not publish functions, tests, source archives or node_modules.
await mkdir('dist', { recursive: true });
for (const file of [
  'index.html', 'manifest.json', 'sw.js', 'icon.svg', 'icon-192.png',
  'icon-512.png', 'icon-1024.png', 'quiz-extra.js', 'duels.js', 'duels.css', 'academy.js', 'academy.css',
  'admin-tools.js', 'admin-tools.css', 'standings.js',
  'google3e84a7946d20f26e.html'
]) {
  await copyFile(file, 'dist/' + file);
}
await cp('assets', 'dist/assets', {recursive: true});

// Supply /favicon.ico for clients that skip the icon links in the page.
// The ICO directory points to the original PNG without re-encoding it.
const png = await readFile('dist/icon-192.png');
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2); // icon
header.writeUInt16LE(1, 4); // one image
header[6] = png.readUInt32BE(16);
header[7] = png.readUInt32BE(20);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(png[25] === 6 ? 32 : 24, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(header.length, 18);
await writeFile('dist/favicon.ico', Buffer.concat([header, png]));
