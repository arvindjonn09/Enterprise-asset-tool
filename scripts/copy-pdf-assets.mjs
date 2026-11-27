import { cp, mkdir } from 'node:fs/promises';
import path from 'node:path';

const source=path.join(process.cwd(),'node_modules','pdfjs-dist');
const destination=path.join(process.cwd(),'public','vendor','pdfjs');
await mkdir(destination,{recursive:true});
await cp(path.join(source,'build','pdf.worker.min.mjs'),path.join(destination,'pdf.worker.min.mjs'));
for(const folder of ['cmaps','standard_fonts'])await cp(path.join(source,folder),path.join(destination,folder),{recursive:true});
await cp(path.join(source,'LICENSE'),path.join(destination,'LICENSE'));
