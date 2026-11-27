import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { helpContext,helpFailure } from '@/lib/help-resources/api';
import { getItem,visible,HelpError } from '@/lib/help-resources/core.mjs';
import { storageDirectory,parseRange } from '@/lib/help-resources/files.mjs';
export const runtime='nodejs';
export async function GET(request:Request,context:{params:Promise<{id:string}>}) {
  try {
    const {db,user}=helpContext(request),{id}=await context.params;
    if(!/^[0-9a-f-]{36}$/i.test(id))throw new HelpError('File not found.',404);
    const row=getItem(db,user,id);if(row.kind!=='file'||!visible(db,user,row)||!/^[0-9a-f-]{36}$/i.test(row.storage_name))throw new HelpError('File not found.',404);
    const filename=path.join(storageDirectory(db),row.storage_name);let size:number;
    try{size=(await stat(filename)).size;}catch{throw new HelpError('File unavailable.',404);}
    const range=parseRange(request.headers.get('range'),size),preview=/^(image\/|video\/|application\/pdf$)/.test(row.mime)&&new URL(request.url).searchParams.get('download')!=='1';
    const headers:Record<string,string>={'Content-Type':row.mime,'Content-Length':String(range?range.end-range.start+1:size),'Content-Disposition':`${preview?'inline':'attachment'}; filename="download"; filename*=UTF-8''${encodeURIComponent(row.original_name).replace(/'/g,'%27')}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes','Content-Security-Policy':"sandbox allow-scripts allow-same-origin; script-src 'none'; default-src 'none'; frame-ancestors 'self'",'X-Frame-Options':'SAMEORIGIN'};
    if(range)headers['Content-Range']=`bytes ${range.start}-${range.end}/${size}`;
    const stream=createReadStream(filename,range?{start:range.start,end:range.end}:{});
    return new Response(Readable.toWeb(stream) as ReadableStream,{status:range?206:200,headers});
  }catch(error){const response=helpFailure(request,error);if(error instanceof HelpError&&error.status===416)response.headers.set('Accept-Ranges','bytes');return response;}
}
