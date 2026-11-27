import { helpContext,helpJson,helpFailure } from '@/lib/help-resources/api';
import { listHelp,saveItem } from '@/lib/help-resources/core.mjs';
import { readJsonObject } from '@/lib/http/request-body';

export async function GET(request:Request){try{const {db,user}=helpContext(request);return helpJson(listHelp(db,user));}catch(error){return helpFailure(request,error);}}
export async function POST(request:Request){try{const {db,user}=helpContext(request,true);const input=await readJsonObject(request,1024*1024);if(input.id)return helpJson({error:'Use PATCH to update.'},400);return helpJson({item:saveItem(db,user,input)},201);}catch(error){return helpFailure(request,error);}}
export async function PATCH(request:Request){try{const {db,user}=helpContext(request,true);const input=await readJsonObject(request,1024*1024);if(!input.id)return helpJson({error:'Resource ID required.'},400);return helpJson({item:saveItem(db,user,input)});}catch(error){return helpFailure(request,error);}}
