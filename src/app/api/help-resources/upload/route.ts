import { helpContext,helpJson,helpFailure } from '@/lib/help-resources/api';
import { uploadFile } from '@/lib/help-resources/files.mjs';
export const runtime='nodejs';
export async function POST(request:Request){try{const {db,user}=helpContext(request,true);return helpJson({item:await uploadFile(db,user,request)},201);}catch(error){return helpFailure(request,error);}}
