import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

const base = 'http://127.0.0.1:4173/';

for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
 test('opt-in offline storyboard and animatic survive reconnect at '+viewport.width+'px',async({page,context},info)=>{
  test.setTimeout(65000);
  const errors=[],external=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(/^https?:/.test(request.url())&&!request.url().startsWith(base))external.push(request.url())});
  await page.setViewportSize(viewport);
  await page.addInitScript(()=>{
   const original=URL.createObjectURL.bind(URL);
   URL.createObjectURL=blob=>{if(blob?.type?.startsWith('video/'))window.__offlineCapturedVideo=blob;return original(blob)};
  });
  await page.goto(base);
  await page.getByRole('link',{name:'Start Creating'}).click();
  await page.locator('#project-title').fill('Offline synthetic storyboard');
  await page.locator('#shot-title').fill('Before network loss');
  await page.locator('#shot-narration').fill('Synthetic private local note');
  await page.locator('#shot-duration').fill('2');
  await page.locator('#offline-panel summary').click();
  const enable=page.getByRole('button',{name:'Enable offline editor'});
  await expect(enable).toBeEnabled();
  expect(await page.evaluate(async()=>({registration:!!await navigator.serviceWorker.getRegistration(),caches:await caches.keys()}))).toEqual({registration:false,caches:[]});
  await enable.click();
  await expect(page.locator('#offline-status')).toContainText('Offline editor ready',{timeout:20000});
  await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true);
  const staticPaths=['/','/assets/app.js','/assets/approved-welcome-reference.jpg','/assets/audio.js',
    '/assets/makeimageHandoff.js','/assets/model.js','/assets/motionLayers.js','/assets/offline.js','/assets/photo.js',
    '/assets/photoCache.js','/assets/recording.js','/assets/storyEngineHandoff.js','/assets/styles.css'].sort();
  expect(await page.evaluate(async()=>{
   const names=(await caches.keys()).filter(name=>name.startsWith('makevideo-static-'));
   const requests=await(await caches.open(names[0])).keys();
   return {count:names.length,paths:requests.map(request=>new URL(request.url).pathname).sort()};
  })).toEqual({count:1,paths:staticPaths});
  await page.evaluate(async()=>{await fetch('/?synthetic-private=fixture',{cache:'no-store'});await fetch('/api/offline-fixture',{cache:'no-store'});});
  const secondTab=await context.newPage();
  await secondTab.goto(base);
  await expect(secondTab.locator('#offline-status')).toHaveText(/Offline editor ready/);
  await page.bringToFront();
  await context.setOffline(true);
  try {
   const response=await page.reload({waitUntil:'load'});
   expect(response?.fromServiceWorker()).toBe(true);
   await expect(page).toHaveURL(/#studio$/);
   expect(await page.evaluate(()=>navigator.onLine)).toBe(false);
   if(!await page.locator('#offline-panel').evaluate(el=>el.open))await page.locator('#offline-panel summary').click();
   await expect(page.locator('#offline-status')).toContainText('Offline editor ready');
   await expect(page.locator('#project-title')).toHaveValue('Offline synthetic storyboard');
   await expect(page.locator('#shot-title')).toHaveValue('Before network loss');
   const root=await page.goto(base,{waitUntil:'load'});
   expect(root?.fromServiceWorker()).toBe(true);
   await page.getByRole('link',{name:'Start Creating'}).click();
   await expect(page).toHaveURL(/#studio$/);
   await expect(page.locator('#project-title')).toHaveValue('Offline synthetic storyboard');
   await page.locator('#shot-title').fill('Edited without network');
   await page.locator('#shot-caption').fill('Local animatic');
   // This small original synthetic image comes from the existing local
   // handoff regression, not from a provider or private user file.
   const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGMMN1jFwMDAxMDAwMDAAAAOIwE1OiEMugAAAABJRU5ErkJggg==','base64');
   await page.locator('#shot-image').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
   await expect(page.locator('#shot-image-status')).toContainText('Image attached');
   const [json]=await Promise.all([page.waitForEvent('download'),page.locator('#export-json').click()]);
   const jsonPath=info.outputPath('offline-storyboard.json');await json.saveAs(jsonPath);
   const storyboard=JSON.parse(await readFile(jsonPath,'utf8'));
   expect(storyboard.title).toBe('Offline synthetic storyboard');
   expect(storyboard.shots[0].title).toBe('Edited without network');
   expect(storyboard.shots[0].narration).toBe('Synthetic private local note');
   expect(storyboard.shots[0].imageData).toMatch(/^data:image\/jpeg;base64,/);
   // An actual silent local animatic is rendered and decoded without network.
   await page.locator('#export-webm').click();
   await expect.poll(()=>page.evaluate(()=>window.__offlineCapturedVideo?.size??0),{timeout:20000}).toBeGreaterThan(1024);
   const video=await page.evaluate(async()=>{
    const blob=window.__offlineCapturedVideo,video=document.createElement('video'),url=URL.createObjectURL(blob);
    video.src=url;video.muted=true;video.playsInline=true;
    try{await new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(Error('offline video decode timeout')),8000);video.onloadedmetadata=()=>{clearTimeout(t);resolve()};video.onerror=()=>{clearTimeout(t);reject(Error('offline video decode failed'))}});return {duration:video.duration,type:blob.type,size:blob.size};}
    finally{URL.revokeObjectURL(url)}
   });
   expect(Number.isFinite(video.duration)).toBe(true);
   expect(video.duration).toBeGreaterThan(0);
   expect(video.type).toMatch(/^video\//);
   expect(await page.evaluate(async()=>{
    const name=(await caches.keys()).find(k=>k.startsWith('makevideo-static-')),cache=await caches.open(name),requests=await cache.keys();
    const texts=await Promise.all(requests.map(async request=>(await cache.match(request)).text()));
    const unavailable=await Promise.all(['/api/offline-fixture','/?synthetic-private=fixture','/assets/app.js?fixture=private'].map(p=>fetch(p,{cache:'no-store'}).then(()=>false,()=>true)));
    return {paths:requests.map(request=>new URL(request.url).pathname).sort(),privateCached:texts.some(t=>t.includes('Synthetic private local note')||t.includes('Edited without network')),unavailable};
   })).toEqual({paths:staticPaths,privateCached:false,unavailable:[true,true,true]});
   await context.setOffline(false);
   await page.reload({waitUntil:'load'});
   await expect(page.locator('#shot-title')).toHaveValue('Edited without network');
   await expect(page.locator('#shot-image-status')).toContainText('Image attached');
   if(!await page.locator('#offline-panel').evaluate(el=>el.open))await page.locator('#offline-panel summary').click();
   await page.evaluate(async()=>{await (await caches.open('unrelated-fixture-cache')).put('/other-app-fixture',new Response('synthetic other cache'));});
   const before=await page.evaluate(()=>localStorage.getItem('juss-makevideo-storyboard-v1'));
   await page.getByRole('button',{name:'Remove offline copy'}).click();
   await expect(page.locator('#offline-status')).toContainText('Offline copy removed');
   expect(await secondTab.evaluate(async()=>{
    const worker=navigator.serviceWorker.controller;if(!worker)return false;
    return new Promise(resolve=>{const channel=new MessageChannel();const timer=setTimeout(()=>{channel.port1.close();resolve(false)},3000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data?.ready===true)};worker.postMessage('makevideo-offline-prepare',[channel.port2]);});
   })).toBe(false);
   expect(await page.evaluate(async()=>({registration:!!await navigator.serviceWorker.getRegistration(),caches:await caches.keys(),project:localStorage.getItem('juss-makevideo-storyboard-v1')}))).toEqual({registration:false,caches:['unrelated-fixture-cache'],project:before});
   await page.reload({waitUntil:'load'});
   await expect(page.locator('#project-title')).toHaveValue('Offline synthetic storyboard');
   await expect(page.locator('#shot-title')).toHaveValue('Edited without network');
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   expect(errors).toEqual([]);
   expect(external).toEqual([]);
  }finally{await context.setOffline(false); await secondTab.close();}
 });
}

for (const width of [1280,390,320]) {
 test('approved welcome enters the existing local storyboard at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:width===1280?900:844});
  const errors=[],external=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(base))external.push(r.url())});
  await page.goto(base);
  await expect(page.getByRole('heading',{name:'Your Stories Come to Life.'})).toBeVisible();
  const art=await page.locator('.welcome-image').evaluate(e=>({viewBox:e.getAttribute('viewBox'),overflow:getComputedStyle(e).overflow,rect:e.getBoundingClientRect().width}));
  expect(art.viewBox).toBe('520 80 650 444');expect(art.overflow).toBe('hidden');expect(art.rect).toBeGreaterThan(0);
  const cta=page.getByRole('link',{name:'Start Creating'});await expect(cta).toBeVisible();
  await cta.focus();await cta.press('Enter');
  await expect(page).toHaveURL(/#studio$/);
  await expect(page.locator('#project-title')).toBeVisible();
  await page.locator('#project-title').fill('Synthetic welcome journey');
  await page.locator('#add-shot').click();await expect(page.locator('#shot-count')).toHaveText('2 SHOTS');
  await expect(page.locator('#export-webm')).toBeEnabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  expect(external).toEqual([]);expect(errors).toEqual([]);
 });
}


test('mobile storyboard edits and restores shots without overflowing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base);
  await expect(page.locator('#shot-count')).toHaveText('1 SHOT');
  await page.locator('#add-shot').click();
  await expect(page.locator('#shot-count')).toHaveText('2 SHOTS');
  await page.locator('#shot-title').fill('Playwright shot');
  await expect(page.locator('.shot-card')).toHaveCount(2);
  const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.viewport);
  await page.reload();
  await expect(page.locator('#shot-count')).toHaveText('2 SHOTS');
  await page.locator('[data-select="1"]').click();
  await expect(page.locator('#shot-title')).toHaveValue('Playwright shot');
});

test('actual exported WebM has a finite duration and can seek', async ({ page }) => {
  test.setTimeout(40000);
  await page.addInitScript(() => {
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      if (blob?.type?.startsWith('video/')) window.__makevideoCaptured = blob;
      return original(blob);
    };
  });
  await page.goto(base);
  await page.locator('#shot-duration').fill('2');
  await page.locator('#export-webm').click();
  await expect.poll(() => page.evaluate(() => window.__makevideoCaptured?.size ?? 0), { timeout: 20000 }).toBeGreaterThan(1024);
  const metadata = await page.evaluate(async () => {
    const blob = window.__makevideoCaptured;
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.src = url;
    document.body.appendChild(video);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Video metadata or seeking timed out')), 8000);
      video.onerror = () => { clearTimeout(timeout); reject(new Error('Video decoding failed')); };
      video.onloadedmetadata = () => {
        if (!Number.isFinite(video.duration)) {
          clearTimeout(timeout);
          reject(new Error('Export lacks finite duration metadata'));
          return;
        }
        video.onseeked = () => {
          clearTimeout(timeout);
          resolve({ type: blob.type, duration: video.duration, width: video.videoWidth, height: video.videoHeight, position: video.currentTime, error: video.error?.code ?? 0 });
          video.remove(); URL.revokeObjectURL(url);
        };
        video.currentTime = 1;
      };
    });
  });
  expect(metadata.type).toContain('video/webm');
  expect(metadata.duration).toBeGreaterThanOrEqual(1.9);
  expect(metadata.duration).toBeLessThanOrEqual(2.1);
  expect(metadata.position).toBeGreaterThan(0.8);
  expect(metadata.width).toBe(960);
  expect(metadata.height).toBe(540);
  expect(metadata.error).toBe(0);
});

test('creator-owned local photo persists and becomes visible in shot preview and exported WebM', async ({ page }) => {
  test.setTimeout(45000);
  await page.addInitScript(() => {
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob?.type?.startsWith('video/')) window.__mediaExport = blob;
      return original(blob);
    };
  });
  await page.goto(base);
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width=600;canvas.height=400;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ff2222';
    ctx.fillRect(0,0,600,400);
    const blob=await new Promise(resolve => canvas.toBlob(resolve,'image/png'));
    const file=new File([blob],'red-scene.png',{type:'image/png'});
    const transfer=new DataTransfer();transfer.items.add(file);
    const input=document.getElementById('shot-image');
    input.files=transfer.files;
    input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await expect(page.locator('#shot-image-status')).toContainText('Image attached');
  await expect.poll(() => page.evaluate(()=>{
    const c=document.getElementById('preview'),v=c.getContext('2d').getImageData(20,220,1,1).data;
    return v[0] > v[1]*1.8 && v[0] > v[2]*1.5;
  }),{timeout:7000}).toBe(true);
  await page.reload();
  await expect(page.locator('#shot-image-status')).toContainText('Image attached');
  await expect.poll(()=>page.evaluate(()=>{
    const shot=JSON.parse(localStorage.getItem('juss-makevideo-storyboard-v1')).shots[0];
    return shot.imageData.startsWith('data:image/jpeg;base64,') && shot.imageData.length <= 105000;
  })).toBe(true);
  await page.locator('#shot-duration').fill('2');
  await page.locator('#export-webm').click();
  await expect.poll(()=>page.evaluate(()=>window.__mediaExport?.size||0),{timeout:15000}).toBeGreaterThan(1024);
  const bytes=await page.evaluate(async()=>new Uint8Array((await window.__mediaExport.arrayBuffer()).slice(0,4)).join(','));
  expect(bytes).toBe('26,69,223,163');
  await page.locator('#remove-shot-image').click();
  await expect(page.locator('#shot-image-status')).toContainText('No image added');
  await page.reload();
  await expect(page.locator('#shot-image-status')).toContainText('No image added');
});

test('clear saved storyboard requires confirmation and removes private project data', async ({ page }) => {
  await page.goto(base);
  await page.locator('#project-title').fill('PRIVATE TEST PROJECT');
  await page.locator('#shot-visual').fill('Confidential shot note for erase test');
  await page.locator('details.brief summary').click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#clear-local-project').click();
  await expect(page.locator('#project-title')).toHaveValue('PRIVATE TEST PROJECT');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#clear-local-project').click();
  await expect(page.locator('#project-title')).toHaveValue('Untitled film');
  await expect(page.locator('#shot-count')).toHaveText('1 SHOT');
  expect(await page.evaluate(() => localStorage.getItem('juss-makevideo-storyboard-v1'))).not.toContain('PRIVATE TEST PROJECT');
  expect(await page.evaluate(() => localStorage.getItem('juss-makevideo-storyboard-v1'))).not.toContain('Confidential shot note');
  await page.reload();
  await expect(page.locator('#project-title')).toHaveValue('Untitled film');
});

function originalToneWav(seconds=2) {
  const sampleRate=48000, samples=sampleRate*seconds;
  const pcmBytes=samples*2, wav=Buffer.alloc(44+pcmBytes);
  wav.write('RIFF',0);wav.writeUInt32LE(36+pcmBytes,4);wav.write('WAVE',8);
  wav.write('fmt ',12);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);
  wav.writeUInt16LE(1,22);wav.writeUInt32LE(sampleRate,24);
  wav.writeUInt32LE(sampleRate*2,28);wav.writeUInt16LE(2,32);
  wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(pcmBytes,40);
  for(let i=0;i<samples;i++) {
    const value=Math.round(13000*Math.sin(2*Math.PI*440*i/sampleRate));
    wav.writeInt16LE(value,44+i*2);
  }
  return wav;
}

test('local original soundtrack is really muxed and audible in exported WebM', async ({ page }) => {
  test.setTimeout(50000);
  await page.addInitScript(()=>{
    const original=URL.createObjectURL.bind(URL);
    URL.createObjectURL=(blob)=>{
      if(blob?.type?.startsWith('video/'))window.__exportedAudioVideo=blob;
      return original(blob);
    };
  });
  await page.goto(base);
  await page.locator('#soundtrack-file').setInputFiles({
    name:'original-440hz.wav',mimeType:'audio/wav',buffer:originalToneWav()
  });
  await expect(page.locator('#soundtrack-status')).toContainText('Selected for this export session');
  await page.locator('#soundtrack-volume').fill('100');
  await page.locator('#shot-duration').fill('2');
  await page.locator('#export-webm').click();
  await expect.poll(()=>page.evaluate(()=>window.__exportedAudioVideo?.size??0),{timeout:20000}).toBeGreaterThan(1024);
  const bytes=await page.evaluate(async()=>{
    const data=new Uint8Array(await window.__exportedAudioVideo.arrayBuffer());
    let binary='';
    for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192));
    return btoa(binary);
  });
  mkdirSync('test-results',{recursive:true});
  const filename='test-results/local-soundtrack.webm';
  writeFileSync(filename,Buffer.from(bytes,'base64'));
  const raw=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name','-of','json',filename]);
  const info=JSON.parse(raw.toString('utf8'));
  expect(info.streams.some(s=>s.codec_type==='video')).toBe(true);
  expect(info.streams.some(s=>s.codec_type==='audio' && s.codec_name==='opus')).toBe(true);
  const pcm=execFileSync('ffmpeg',['-v','error','-i',filename,'-vn','-f','s16le','-ac','1','-ar','16000','pipe:1']);
  let peak=0;
  for(let i=0;i+1<pcm.length;i+=2)peak=Math.max(peak,Math.abs(pcm.readInt16LE(i)));
  expect(pcm.length).toBeGreaterThan(1000);
  expect(peak).toBeGreaterThan(500);
  await page.locator('#remove-soundtrack').click();
  await expect(page.locator('#soundtrack-status')).toContainText('No soundtrack selected');
  await page.reload();
  await expect(page.locator('#soundtrack-status')).toContainText('No soundtrack selected');
});

test('selected soundtrack is cleared with the private project', async ({page}) => {
  await page.goto(base);
  await page.locator('#soundtrack-file').setInputFiles({
    name:'original-440hz.wav',mimeType:'audio/wav',buffer:originalToneWav(1)
  });
  await expect(page.locator('#soundtrack-status')).toContainText('Selected for this export session');
  await page.locator('details.brief summary').click();
  page.once('dialog',d=>d.accept());
  await page.locator('#clear-local-project').click();
  await expect(page.locator('#soundtrack-status')).toContainText('No soundtrack selected');
});

test('canonical domain declares portable local JSON migration without cross-origin data access', async ({ page }) => {
  await page.goto(base);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href','https://makevideo.jussco.company/');
  await expect(page.locator('#domain-migration')).toBeHidden();
  await page.evaluate(() => {
    // The canonical presentation is host-scoped, not an attempt to read another origin.
    document.getElementById('domain-migration').hidden=false;
  });
  await expect(page.locator('#domain-migration a')).toHaveAttribute('href','https://make-video.mcgill-raylene.workers.dev/');
  await expect(page.locator('#domain-migration')).toContainText('Storyboard JSON');
  await expect(page.locator('#domain-migration')).toContainText('private notes');
});

test('real MakeImage renderer output imports and decodes in MakeVideo', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  const source = process.env.MAKEIMAGE_PROOF_DIR;
  test.skip(!source, 'Requires a pinned MakeImage renderer fixture from CI');
  const png = readFileSync(source + '/scene.png');
  const receipt = readFileSync(source + '/scene.receipt.json');
  await page.goto(base);
  await page.locator('#makeimage-png').setInputFiles({name:'scene.png',mimeType:'image/png',buffer:png});
  await page.locator('#makeimage-receipt').setInputFiles({name:'scene.receipt.json',mimeType:'application/json',buffer:receipt});
  await page.locator('#makeimage-attach').click();
  await expect(page.locator('#makeimage-status')).toContainText('PNG digest matched');
  await expect.poll(() => page.evaluate(async () => {
    const shot = JSON.parse(localStorage.getItem('juss-makevideo-storyboard-v1'))?.shots?.[0];
    if (!shot?.imageData?.startsWith('data:image/jpeg;base64,')) return false;
    const image = new Image();
    image.src = shot.imageData;
    try { await image.decode(); } catch { return false; }
    return image.naturalWidth > 0 && image.naturalHeight > 0;
  })).toBe(true);
  await page.reload();
  await expect(page.locator('#shot-image-status')).toContainText('Image attached');
});

test('local MakeImage receipt handoff validates PNG before changing a shot', async ({ page }) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGMMN1jFwMDAxMDAwMDAAAAOIwE1OiEMugAAAABJRU5ErkJggg==', 'base64');
  const sha = createHash('sha256').update(png).digest('hex');
  const receipt = {
    schema: 'makeimage/local-composite/v1',
    state: 'VERIFIED_LOCAL_RENDER',
    continuity_fingerprint: 'b'.repeat(64),
    continuity_cookie: { publish_authority: false },
    output: {format: 'PNG',sha256: sha,width: 2,height: 2}
  };
  await page.goto(base);
  await page.locator('#makeimage-png').setInputFiles({name: 'scene.png',mimeType:'image/png',buffer:png});
  await page.locator('#makeimage-receipt').setInputFiles({
    name: 'scene.receipt.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify(receipt))
  });
  await page.locator('#makeimage-attach').click();
  await expect(page.locator('#makeimage-status')).toContainText('PNG digest matched');
  await expect(page.locator('#shot-continuity')).toHaveValue(new RegExp(sha));
  await expect(page.locator('#shot-image-status')).toContainText('Image attached');
  // Verify the accepted image is actually decodable and persisted, not just a status message.
  await expect.poll(() => page.evaluate(async () => {
    const saved = JSON.parse(localStorage.getItem('juss-makevideo-storyboard-v1'));
    const src = saved?.shots?.[0]?.imageData;
    if (!src?.startsWith('data:image/jpeg;base64,')) return false;
    const image = new Image();
    image.src = src;
    try { await image.decode(); } catch { return false; }
    return image.naturalWidth > 0 && image.naturalHeight > 0;
  })).toBe(true);
  await page.reload();
  await expect(page.locator('#shot-continuity')).toHaveValue(new RegExp(sha));
  // Deliberately change one source byte. The project must survive untouched.
  const tampered = Buffer.from(png);
  tampered[tampered.length - 1] ^= 1;
  await page.locator('#makeimage-png').setInputFiles({name: 'tampered.png',mimeType:'image/png',buffer:tampered});
  await page.locator('#makeimage-receipt').setInputFiles({
    name:'scene.receipt.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(receipt))
  });
  await page.locator('#makeimage-attach').click();
  await expect(page.locator('#makeimage-status')).toContainText('Import blocked');
  await expect(page.locator('#shot-continuity')).toHaveValue(new RegExp(sha));
  await expect(page.locator('#shot-image-status')).toContainText('Image attached');
});

test('authored motion imports real cutouts and preserves the prior project if invalid', async ({ page }) => {
  test.setTimeout(40000);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(base);
  const plan = await page.evaluate(() => {
    const canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#080a0e';ctx.fillRect(0,0,960,540);
    ctx.fillStyle='#326496';ctx.fillRect(15,15,100,100);const imageData=canvas.toDataURL('image/jpeg');
    ctx.clearRect(0,0,960,540);ctx.fillStyle='#f0141e';ctx.fillRect(250,100,60,50);const red=canvas.toDataURL('image/png');
    ctx.clearRect(0,0,960,540);ctx.fillStyle='#0fdc50';ctx.fillRect(400,260,40,40);const green=canvas.toDataURL('image/png');
    return {schema:'makevideo/storyboard/v1',title:'Authored motion fixture',format:'16:9',shots:[{id:'fixture',title:'Local source layers',duration:3,imageData,motion_scene:{schema:'makevideo/authored-layers/v1',background_is_clean:true,layers:[
      {id:'hand',imageData:red,pivotX:.3,pivotY:.25,keyframes:[{event:'rest',t:0,x:0,y:0,angle:0},{event:'tap',t:.4,x:0,y:.3,angle:0},{event:'return',t:1,x:0,y:0,angle:0}]},
      {id:'ink',imageData:green,pivotX:.43,pivotY:.52,keyframes:[{event:'hidden',t:0,x:0,y:0,angle:0,opacity:0},{event:'contact',after:'tap',t:.65,x:0,y:0,angle:0,opacity:1},{event:'settle',t:1,x:0,y:0,angle:0,opacity:0,scale:1.5}]}
    ]}}]};
  });
  const load = value => page.locator('#import-file').setInputFiles({name:'authored.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
  await load(plan);
  await expect(page.locator('#shot-image-status')).toContainText('Authored motion layers');
  const seek = t => page.locator('#seek').evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event('input'));},t);
  const pixel = (x,y) => page.locator('#preview').evaluate((el,[x,y])=>Array.from(el.getContext('2d').getImageData(x,y,1,1).data),[x,y]);
  await seek(0);expect((await pixel(280,125))[0]).toBeGreaterThan(200);const anchor=await pixel(45,45);
  await seek(1.2);expect((await pixel(280,125))[0]).toBeLessThan(60);expect((await pixel(280,287))[0]).toBeGreaterThan(200);
  await seek(1.95);expect((await pixel(420,280))[1]).toBeGreaterThan(180);expect(await pixel(45,45)).toEqual(anchor);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const invalid=structuredClone(plan);invalid.shots[0].motion_scene.layers[1].keyframes[1].after='return';
  await load(invalid);await expect(page.locator('#toast')).toContainText('Import rejected');
  await expect(page.locator('#project-title')).toHaveValue(plan.title);
});

test('legacy image receipt cannot attach real transparent PNG even with exact matching SHA', async ({page}) => {
  await page.goto(base);
  const transparent = Buffer.from(await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
    const ctx=canvas.getContext('2d');ctx.clearRect(0,0,2,2);ctx.fillStyle='#ff0000';ctx.fillRect(0,0,1,1);
    const b=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  }));
  const receipt={schema:'makeimage/local-composite/v1',state:'VERIFIED_LOCAL_RENDER',
    continuity_fingerprint:'b'.repeat(64),continuity_cookie:{publish_authority:false},
    output:{format:'PNG',sha256:createHash('sha256').update(transparent).digest('hex'),width:2,height:2}};
  const before=await page.locator('#shot-continuity').inputValue();
  const imageBefore=await page.locator('#shot-image-status').textContent();
  await page.locator('#makeimage-png').setInputFiles({name:'transparent.png',mimeType:'image/png',buffer:transparent});
  await page.locator('#makeimage-receipt').setInputFiles({name:'transparent.receipt.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(receipt))});
  await page.locator('#makeimage-attach').click();
  await expect(page.locator('#makeimage-status')).toContainText('opaque');
  await expect(page.locator('#shot-continuity')).toHaveValue(before);
  expect(await page.locator('#shot-image-status').textContent()).toBe(imageBefore);
});
