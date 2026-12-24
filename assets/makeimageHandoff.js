// Local MakeImage -> MakeVideo handoff. SHA-256 binds bytes to an untrusted
// local receipt. It does not authenticate the producer, grant rights or publish.
import { photoToShotData } from './photo.js';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const SHA_256 = /^[0-9a-f]{64}$/;
const MAX_PNG = 8 * 1024 * 1024;
const MAX_RECEIPT = 64 * 1024;

function requireObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

const CRC_TABLE = Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++) c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;});
function chunkCRC(bytes,start,end){let c=0xffffffff;for(let i=start;i<end;i++)c=CRC_TABLE[(c^bytes[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function validateStillPng(bytes,header){
  let offset=8,seenHeader=false,seenPalette=false,seenData=false,dataClosed=false,seenEnd=false,seenTransparency=false;
  let depth=0,color=0,paletteEntries=0;
  const allowedDepths={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
  while(offset+12<=bytes.length){
    const length=header.getUint32(offset), type=String.fromCharCode(...bytes.subarray(offset+4,offset+8)),end=offset+length+12;
    if(end>bytes.length||!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type))throw new Error('Malformed PNG chunk.');
    if(chunkCRC(bytes,offset+4,end-4)!==header.getUint32(end-4))throw new Error('PNG chunk CRC mismatch.');
    if(['acTL','fcTL','fdAT'].includes(type))throw new Error('Expected a single still PNG, not animated PNG.');
    if(!seenHeader&&type!=='IHDR')throw new Error('IHDR must be the first PNG chunk.');
    if(type==='IHDR'){
      if(seenHeader||length!==13)throw new Error('Duplicate or malformed PNG IHDR.');
      const width=header.getUint32(offset+8),height=header.getUint32(offset+12);
      depth=bytes[offset+16];color=bytes[offset+17];
      if(!width||!height||width>8192||height>8192||width*height>20_000_000||!allowedDepths[color]?.includes(depth)||bytes[offset+18]!==0||bytes[offset+19]!==0||![0,1].includes(bytes[offset+20]))throw new Error('Unsupported PNG IHDR.');
      seenHeader=true;
    }else if(type==='PLTE'){
      if(seenPalette||seenData||seenTransparency||[0,4].includes(color)||length===0||length>768||length%3||(color===3&&length/3>2**depth))throw new Error('Invalid PNG PLTE ordering or size.');
      seenPalette=true;paletteEntries=length/3;
    }else if(type==='tRNS'){
      if(seenTransparency||seenData||[4,6].includes(color)||(color===0&&length!==2)||(color===2&&length!==6)||(color===3&&(!seenPalette||length===0||length>paletteEntries)))throw new Error('Invalid PNG transparency chunk.');
      seenTransparency=true;
    }else if(type==='IDAT'){
      if(dataClosed||(color===3&&!seenPalette))throw new Error('Invalid PNG IDAT ordering.');
      seenData=true;
    }else if(type==='IEND'){
      if(length!==0||!seenData||end!==bytes.length)throw new Error('Invalid PNG end or trailing bytes.');
      seenEnd=true;break;
    }else if(/^[A-Z]/.test(type))throw new Error('Unknown critical PNG chunk.');
    if(seenData&&type!=='IDAT')dataClosed=true;
    offset=end;
  }
  if(!seenHeader||!seenData||!seenEnd)throw new Error('Incomplete PNG chunk structure.');
}

export async function verifyMakeImageReceipt(pngBytes, receipt) {
  if (!(pngBytes instanceof ArrayBuffer) || pngBytes.byteLength < 24 ||
      pngBytes.byteLength > MAX_PNG) {
    throw new Error('MakeImage PNG must be 1–8 MB or smaller and readable.');
  }
  const bytes = new Uint8Array(pngBytes);
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value) ||
      String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR') {
    throw new Error('Selected image is not a valid PNG header.');
  }
  const header = new DataView(pngBytes);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (!width || !height || width > 8192 || height > 8192 || width * height > 20_000_000) {
    throw new Error('MakeImage PNG dimensions are outside safe limits.');
  }
  if (!requireObject(receipt) ||
      receipt.schema !== 'makeimage/local-composite/v1' ||
      receipt.state !== 'VERIFIED_LOCAL_RENDER' ||
      !requireObject(receipt.output) ||
      receipt.output.format !== 'PNG' ||
      (typeof receipt.output.sha256 !== "string" || !SHA_256.test(receipt.output.sha256)) ||
      (typeof receipt.continuity_fingerprint !== "string" || !SHA_256.test(receipt.continuity_fingerprint)) ||
      !requireObject(receipt.continuity_cookie) ||
      receipt.continuity_cookie.publish_authority !== false ||
      (receipt.continuity_cookie.release_authority !== undefined && receipt.continuity_cookie.release_authority !== false) ||
      (receipt.output.ai_inference_verified !== undefined && receipt.output.ai_inference_verified !== false) ||
      (receipt.output.full_decode !== undefined && receipt.output.full_decode !== true) ||
      (receipt.continuity_cookie.parent !== undefined && receipt.continuity_cookie.parent !== receipt.continuity_fingerprint.slice(0,16))) {
    throw new Error('MakeImage receipt does not match the supported local-composite proof format.');
  }
  if (receipt.output.bytes !== undefined && (!Number.isSafeInteger(receipt.output.bytes) || receipt.output.bytes !== pngBytes.byteLength)) {
    throw new Error('PNG byte count differs from the receipt.');
  }
  if (receipt.output.pixel_sha256 !== undefined && (typeof receipt.output.pixel_sha256 !== "string" || !SHA_256.test(receipt.output.pixel_sha256) || receipt.output.full_decode !== true)) {
    throw new Error('Unsupported decoded pixel proof.');
  }
  if (width !== receipt.output.width || height !== receipt.output.height) {
    throw new Error('PNG dimensions differ from the MakeImage receipt.');
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error('Secure browser crypto is required to verify the PNG digest.');
  }
  const hash = await globalThis.crypto.subtle.digest('SHA-256', pngBytes);
  const digest = [...new Uint8Array(hash)]
    .map(value => value.toString(16).padStart(2, '0')).join('');
  if (digest !== receipt.output.sha256) {
    throw new Error('PNG bytes do not match the MakeImage receipt SHA-256.');
  }
  validateStillPng(bytes, header);
  return {
    digest,
    publication_authorized: false,
    release_authorized: false,
    producer_authenticated: false,
    continuity: 'Source: MakeImage local PNG composite; original SHA-256 ' + digest +
      '; continuity ' + receipt.continuity_fingerprint +
      '. File bytes matched receipt; producer authenticity, AI inference, rights, and publication are not verified.'
  };
}

async function decodeRgbDigest(bytes, width, height) {
  const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/png'}), {colorSpaceConversion:'none',premultiplyAlpha:'none'});
  try {
    if (bitmap.width !== width || bitmap.height !== height) throw new Error('Decoded pixels have incorrect dimensions.');
    const canvas = document.createElement('canvas');
    canvas.width=width; canvas.height=height;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    if(!ctx) throw new Error('Decoded pixels unavailable.');
    ctx.drawImage(bitmap,0,0);
    const rgba=ctx.getImageData(0,0,width,height).data;
    const rgb=new Uint8Array(width*height*3);
    for(let i=0,j=0;i<rgba.length;i+=4,j+=3){
      if(rgba[i+3]!==255) throw new Error('Decoded pixels must be opaque.');
      rgb.set(rgba.subarray(i,i+3),j);
    }
    const digest=await crypto.subtle.digest('SHA-256',rgb);
    return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  } finally { bitmap.close(); }
}

export async function importMakeImageFiles(imageFile, receiptFile, format = '16:9',
                                           convertImage = photoToShotData, inspectPixels = decodeRgbDigest) {
  if (!imageFile || imageFile.type !== 'image/png' || !imageFile.size ||
      imageFile.size > MAX_PNG) {
    throw new Error('Select a local PNG image up to 8 MB.');
  }
  if (!receiptFile || !receiptFile.size || receiptFile.size > MAX_RECEIPT) {
    throw new Error('Select a matching JSON receipt up to 64 KB.');
  }
  let receipt;
  try {
    receipt = JSON.parse(await receiptFile.text());
  } catch {
    throw new Error('MakeImage receipt is not valid JSON.');
  }
  const bytes = await imageFile.arrayBuffer();
  const result = await verifyMakeImageReceipt(bytes, receipt);
  let pixel_digest_matched = false;
  // Every import, including legacy byte-only receipts, must decode as opaque still pixels.
  const actual=await inspectPixels(bytes,receipt.output.width,receipt.output.height);
  if(typeof actual!=='string'||!SHA_256.test(actual))throw new Error('Decoded pixels unavailable.');
  if(receipt.output.pixel_sha256 !== undefined){
    if(actual!==receipt.output.pixel_sha256) throw new Error('Decoded pixels do not match the MakeImage receipt.');
    pixel_digest_matched=true;
  }
  // Convert the identical verified bytes, not a second read of the original input.
  const imageData = await convertImage(new Blob([bytes],{type:'image/png'}), format);
  return { ...result, continuity: result.continuity + (pixel_digest_matched ? ' Decoded pixel digest matched.' : ' Legacy byte-only receipt; decoded pixels not pinned.'), pixel_digest_matched, imageData };
}
