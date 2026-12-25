import { cp, mkdir, rm, stat, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
const root = process.cwd();
// Exact public module graph, style and previously approved public welcome art.
const offlineAssets = [
  ['','index.html','text/html'],
  ...['app.js','model.js','recording.js','photo.js','photoCache.js','audio.js','makeimageHandoff.js',
    'motionLayers.js','storyEngineHandoff.js','offline.js'].map(file=>['assets/'+file,'assets/'+file,'javascript']),
  ['assets/styles.css','assets/styles.css','text/css'],
  ['assets/approved-welcome-reference.jpg','assets/approved-welcome-reference.jpg','image/jpeg'],
];
for (const entry of [...offlineAssets.map(([,file])=>file),'sw.js','robots.txt','sitemap.xml','llms.txt','crawlers.json']) {
  const info = await stat(path.join(root, entry));
  if (!info.isFile() || info.size === 0) throw new Error(`Required source missing or empty: ${entry}`);
}
const dest = path.join(root, 'dist');
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
await cp(path.join(root, 'index.html'), path.join(dest, 'index.html'));
await cp(path.join(root, 'assets'), path.join(dest, 'assets'), { recursive: true });
for (const entry of ['robots.txt','sitemap.xml','llms.txt','crawlers.json']) {
  await cp(path.join(root,entry),path.join(dest,entry));
}
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const contract=await Promise.all(offlineAssets.map(async ([url,file,type])=>({
  url,type,sha256:sha256(await readFile(path.join(dest,file))),
})));
const template=await readFile(path.join(root,'sw.js'),'utf8');
const marker='"__MAKEVIDEO_OFFLINE_BUILD__"';
if(template.split(marker).length!==2)throw new Error('Offline build marker missing or ambiguous');
const id=sha256(JSON.stringify({contract,template}));
await writeFile(path.join(dest,'sw.js'),template.replace(marker,JSON.stringify({id,contract})),'utf8');
console.log('MakeVideo web build ready: dist/');
