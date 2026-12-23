import { drawMotionLayer } from './motionLayers.js';
// A browser-only image cache. Sources are bounded embedded JPEGs, never network URLs.
const photos = new Map();
const verifiedAlpha=new Set();
function getPhoto(data, ready) {
  if (!data) return null;
  if (!photos.has(data)) {
    const image = new Image();
    const promise = new Promise((resolve,reject)=>{
      image.onload=()=>resolve(image);
      image.onerror=()=>reject(new Error('A stored shot image could not be decoded.'));
    });
    photos.set(data,{ image,promise });
    image.src=data;
    promise.catch(()=>{});
    if (ready) promise.then(ready).catch(()=>{});
  }
  return photos.get(data);
}

export async function preloadProjectPhotos(shots,width,height){
 await Promise.all([...new Set(shots.flatMap(s=>[s.imageData,...(s.motion_scene?.layers.map(l=>l.imageData)||[])]).filter(Boolean))].map(data=>getPhoto(data).promise));
 for(const shot of shots.filter(s=>s.motion_scene)){verifyMotionAssets(shot);const background=getPhoto(shot.imageData).image;if(width&&height&&background.naturalWidth*height!==background.naturalHeight*width)throw new Error('Motion scene aspect must match the project.');}
}
function verifyMotionAssets(shot){
 const background=getPhoto(shot.imageData).image;
 for(const layer of shot.motion_scene.layers){
  const image=getPhoto(layer.imageData).image;
  if(image.naturalWidth!==layer.dimensions.width||image.naturalHeight!==layer.dimensions.height||image.naturalWidth*background.naturalHeight!==image.naturalHeight*background.naturalWidth)throw new Error('Motion cutout and clean background must share the same full-frame aspect.');
  if(verifiedAlpha.has(layer.imageData))continue;
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  let transparent=false,visible=false;for(let i=3;i<data.length;i+=4){transparent ||= data[i]===0;visible ||= data[i]>0;if(transparent&&visible)break;}
  if(!transparent||!visible)throw new Error('Motion cutout must have both transparent and visible pixels.');verifiedAlpha.add(layer.imageData);
 }
}
export function drawAuthoredMotionScene(ctx,shot,W,H,elapsed,onReady){
 const background=getPhoto(shot.imageData,onReady)?.image;const layers=shot.motion_scene.layers.map(layer=>({layer,image:getPhoto(layer.imageData,onReady)?.image}));
 if(!background?.complete||!background.naturalWidth||layers.some(({image})=>!image?.complete||!image.naturalWidth))return false;
 verifyMotionAssets(shot);if(background.naturalWidth*H!==background.naturalHeight*W)throw new Error('Motion scene aspect must match the project.');
 ctx.drawImage(background,0,0,W,H);for(const {layer,image} of layers)drawMotionLayer(ctx,image,layer,W,H,elapsed/shot.duration);return true;
}

export function drawShotPhoto(ctx, data, W, H, elapsed, shotDuration, onReady) {
  const photo=getPhoto(data,onReady);
  if (!photo || !photo.image.complete || !photo.image.naturalWidth) return false;
  const image=photo.image, progress=Math.max(0,Math.min(1,elapsed / (shotDuration||1)));
  const zoom=1.04+progress*.07;
  const scale=Math.max(W/image.naturalWidth,H/image.naturalHeight)*zoom;
  const srcW=W/scale,srcH=H/scale;
  const slackX=image.naturalWidth-srcW,slackY=image.naturalHeight-srcH;
  const srcX=slackX*(.46+progress*.07), srcY=slackY*(.51-progress*.04);
  ctx.drawImage(image,srcX,srcY,srcW,srcH,0,0,W,H);
  ctx.fillStyle='rgba(10,6,26,.32)';
  ctx.fillRect(0,0,W,H);
  return true;
}

export function clearPhotoCache() { photos.clear(); verifiedAlpha.clear(); }
