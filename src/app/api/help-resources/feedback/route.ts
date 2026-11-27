import { helpContext,helpJson,helpFailure } from '@/lib/help-resources/api';
import { saveFeedback } from '@/lib/help-resources/core.mjs';
import { readJsonObject } from '@/lib/http/request-body';
export async function POST(request:Request){try{const {db,user}=helpContext(request);return helpJson(saveFeedback(db,user,await readJsonObject(request)),201);}catch(error){return helpFailure(request,error);}}
export async function PATCH(request:Request){try{const {db,user}=helpContext(request,true);return helpJson(saveFeedback(db,user,await readJsonObject(request),true));}catch(error){return helpFailure(request,error);}}
