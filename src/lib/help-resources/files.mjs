import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { X509Certificate } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { HelpError, claimBatch, addUploadedFile } from './core.mjs';

const formats={pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',txt:'text/plain',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',crt:'application/pkix-cert',cer:'application/pkix-cert'};
export const storageDirectory=db=>path.join(path.dirname(db.name),'help-resources');
function safeName(name) {if(typeof name!=='string'||!name||name.length>180||/[\\/\x00-\x1f:]/.test(name)||name==='.'||name==='..')throw new HelpError('Invalid filename.');return name;}
function validOffice(bytes,ext) {
  let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
  if(end<0) return false;
  const count=bytes.readUInt16LE(end+10),start=bytes.readUInt32LE(end+16);if(count>10000||count===0||start>=end)return false;
  const expected={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'}[ext];let found=false,types='';let offset=start;
  try { for(let n=0;n<count;n++) {
    if(bytes.readUInt32LE(offset)!==0x02014b50)return false;
    const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10),compressed=bytes.readUInt32LE(offset+20),size=bytes.readUInt32LE(offset+24),nameLength=bytes.readUInt16LE(offset+28),extra=bytes.readUInt16LE(offset+30),comment=bytes.readUInt16LE(offset+32),local=bytes.readUInt32LE(offset+42);
    const name=bytes.subarray(offset+46,offset+46+nameLength).toString('utf8');
    if(flags&1||size>100*1024*1024||name.startsWith('/')||name.includes('\\')||name.split('/').includes('..')||/vbaProject|\.exe$|\.html?$/i.test(name))return false;
    if(name===expected)found=true;
    if(name==='[Content_Types].xml') {if(size>1024*1024||bytes.readUInt32LE(local)!==0x04034b50)return false;const begin=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);const content=bytes.subarray(begin,begin+compressed);types=(method===0?content:method===8?inflateRawSync(content,{maxOutputLength:1024*1024}):Buffer.alloc(0)).toString('utf8');}
    offset+=46+nameLength+extra+comment;
  }}catch{return false;}
  const main={docx:'wordprocessingml.document.main+xml',xlsx:'spreadsheetml.sheet.main+xml',pptx:'presentationml.presentation.main+xml'}[ext];
  const overrides=types.match(/<Override\b[^>]*>/g)||[];
  return found&&overrides.some(tag=>tag.includes(`PartName="/${expected}"`)&&tag.includes(`ContentType="application/vnd.openxmlformats-officedocument.${main}"`))&&!/macroenabled|vbaProject|<!DOCTYPE|<!ENTITY/i.test(types);
}
export function validateFormat(bytes,ext) {
  const hex=bytes.subarray(0,16).toString('hex'); let valid=false;
  if(ext==='pdf')valid=bytes.subarray(0,5).toString()==='%PDF-';
  if(ext==='png')valid=hex.startsWith('89504e470d0a1a0a');
  if(['jpg','jpeg'].includes(ext))valid=hex.startsWith('ffd8ff');
  if(ext==='webp')valid=bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP';
  if(ext==='mp4')valid=bytes.subarray(4,8).toString()==='ftyp'&&['isom','iso2','mp41','mp42','avc1','M4V ','qt  '].includes(bytes.subarray(8,12).toString());
  if(ext==='webm')valid=hex.startsWith('1a45dfa3')&&bytes.subarray(0,4096).includes(Buffer.from('webm'));
  if(ext==='txt') {try {const decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes);valid=!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(decoded)&&!/<(?:!doctype|html|script|svg)\b/i.test(decoded);}catch{valid=false;}}
  if(['crt','cer'].includes(ext)) {try {const pem=bytes.toString('ascii').match(/^\s*-----BEGIN CERTIFICATE-----\s*([A-Za-z0-9+/=\r\n]+)\s*-----END CERTIFICATE-----\s*$/);const der=pem?Buffer.from(pem[1].replace(/\s/g,''),'base64'):bytes;valid=(!pem||der.toString('base64')===pem[1].replace(/\s/g,''))&&new X509Certificate(der).raw.equals(der);}catch{valid=false;}}
  if(['docx','xlsx','pptx'].includes(ext))valid=validOffice(bytes,ext);
  if(!valid)throw new HelpError('The file content does not match its supported format.',415);
  return formats[ext];
}
export async function uploadFile(db,user,request) {
  const params=new URL(request.url).searchParams,name=safeName(params.get('name')),ext=path.extname(name).slice(1).toLowerCase();
  if(!formats[ext])throw new HelpError('Unsupported file type.',415);
  const limit=(['mp4','webm'].includes(ext)?250:['crt','cer'].includes(ext)?1:25)*1024*1024;
  if(Number(request.headers.get('content-length'))>limit)throw new HelpError('File exceeds the size limit.',413);
  claimBatch(db,user,params.get('batchId')||'',Number(params.get('batchCount')));
  if(!request.body)throw new HelpError('A file is required.');
  const folder=storageDirectory(db);await fs.mkdir(folder,{recursive:true,mode:0o700});
  const storageName=crypto.randomUUID(),target=path.join(folder,storageName),handle=await fs.open(target,'wx',0o600);let size=0,head=Buffer.alloc(0);const reader=request.body.getReader();
  try {
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw new HelpError('File exceeds the size limit.',413);}const chunk=Buffer.from(value);if(head.length<4096)head=Buffer.concat([head,chunk.subarray(0,4096-head.length)]);await handle.writeFile(chunk);}
    await handle.close();if(!size)throw new HelpError('Empty files are not supported.');
    const bytes=['docx','xlsx','pptx','txt','crt','cer'].includes(ext)?await fs.readFile(target):head;
    const mime=validateFormat(bytes,ext);
    return addUploadedFile(db,user,{name,mime,size,storageName,parentId:params.get('parentId'),relativePath:params.get('relativePath')||''});
  }catch(error){await handle.close().catch(()=>{});await fs.unlink(target).catch(()=>{});throw error;}finally{reader.releaseLock();}
}
export function parseRange(value,size) {
  if(!value)return null;
  const match=/^bytes=(\d*)-(\d*)$/.exec(value);if(!match||(!match[1]&&!match[2]))throw new HelpError('Invalid byte range.',416);
  let start,end;
  if(!match[1]){const suffix=Number(match[2]);if(!Number.isSafeInteger(suffix)||suffix<1)throw new HelpError('Invalid byte range.',416);start=Math.max(0,size-suffix);end=size-1;}
  else{start=Number(match[1]);end=match[2]?Number(match[2]):size-1;if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start> end||start>=size)throw new HelpError('Invalid byte range.',416);end=Math.min(end,size-1);}
  return {start,end};
}
