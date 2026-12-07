import { parseInvoicePages, invoiceOCRLines } from './invoice-capture-model.js';

export function createInvoiceReader(onProgress = () => {}) {
  let cancelled=false,worker=null,pdfTask=null,renderTask=null;
  const check=()=>{if(cancelled)throw new Error('Invoice reading cancelled.');};
  const ocr=async canvas=>{
    if(!worker){
      onProgress('Preparing invoice reading…');
      const base=new URL('identity-ocr/v7.0.0/',document.baseURI);
      const {default:Tesseract}=await import(/* @vite-ignore */new URL('tesseract.esm.min.js',base).href);check();
      worker=await Tesseract.createWorker('eng',1,{workerPath:new URL('worker.min.js',base).href,corePath:base.href,langPath:base.href.replace(/\/$/,''),workerBlobURL:false,logger:info=>{if(!cancelled&&info.status==='recognizing text')onProgress(`Reading invoice… ${Math.round(info.progress*100)}%`);}});check();
      await worker.setParameters({tessedit_pageseg_mode:'6'});
    }
    const {data}=await worker.recognize(canvas,{}, {text:true,blocks:true});check();
    const lines=invoiceOCRLines(data.blocks,canvas.width);
    return {lines:lines.length?lines:data.text.split('\n').map(text=>({text,words:[]}))};
  };
  async function imageCanvas(file){
    const url=URL.createObjectURL(file),img=new Image();
    try{await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('This invoice image could not be opened. Choose a clear JPG or PNG.'));img.src=url;});check();
      if(img.naturalWidth*img.naturalHeight>40000000)throw new Error('Choose an invoice image under 40 megapixels.');
      const scale=Math.min(img.naturalWidth<1600?2:1,3200/Math.max(img.naturalWidth,img.naturalHeight)),canvas=document.createElement('canvas');canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);return canvas;
    }finally{URL.revokeObjectURL(url);img.src='';}
  }
  return {
    async read(file,order){
      let pdf=null;const pages=[];let source='image_ocr';
      try{
        if(file.size>10*1024*1024)throw new Error('Choose an invoice up to 10 MB.');
        if(file.type==='application/pdf'){
          onProgress('Reading PDF invoice…');
          const base=new URL('invoice-reader/6.5.438/',document.baseURI);
          const pdfjs=await import(/* @vite-ignore */new URL('pdf.min.mjs',base).href);check();
          pdfjs.GlobalWorkerOptions.workerSrc=new URL('pdf.worker.min.mjs',base).href;
          pdfTask=pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useSystemFonts:true,isOffscreenCanvasSupported:false});pdf=await pdfTask.promise;check();
          if(pdf.numPages>20)throw new Error('This invoice has more than 20 pages. Choose a shorter invoice document or enter the details manually.');
          source='pdf_text';
          for(let number=1;number<=pdf.numPages;number++){
            check();onProgress(`Reading invoice page ${number} of ${pdf.numPages}…`);
            const page=await pdf.getPage(number),viewport=page.getViewport({scale:1}),content=await page.getTextContent(),groups=[];
            for(const item of content.items){if(!item.str?.trim() || !item.transform)continue;const t=pdfjs.Util.transform(viewport.transform,item.transform),y=t[5];let line=groups.find(g=>Math.abs(g.y-y)<3);if(!line){line={y,words:[]};groups.push(line);}line.words.push({text:item.str.trim(),x:t[4]/viewport.width*1000,right:(t[4]+item.width)/viewport.width*1000});}
            const lines=groups.sort((a,b)=>a.y-b.y).map(g=>{const words=g.words.sort((a,b)=>a.x-b.x);return {words,text:words.map((w,i)=>(i&&w.x-words[i-1].right>8?'  ':i?' ':'')+w.text).join('')};});
            const textPage={lines};
            if(lines.map(l=>l.text).join('').length<40 || !parseInvoicePages([textPage],order).lines.length){
              const normal=page.getViewport({scale:1}),scale=Math.min(3.5,3000/normal.width,Math.sqrt(7000000/(normal.width*normal.height))),view=page.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
              try{renderTask=page.render({canvasContext:canvas.getContext('2d'),viewport:view});await renderTask.promise;check();pages.push(await ocr(canvas));source='pdf_ocr';}finally{canvas.width=canvas.height=1;renderTask=null;}
            }else pages.push(textPage);
            page.cleanup();
          }
        }else if(['image/jpeg','image/png'].includes(file.type)){
          const canvas=await imageCanvas(file);try{pages.push(await ocr(canvas));}finally{canvas.width=canvas.height=1;}
        }else throw new Error('Choose a PDF, JPG or PNG invoice.');
        check();return {...parseInvoicePages(pages,order),source};
      }catch(error){if(error.name==='PasswordException')throw new Error('This PDF is password protected. Choose an unlocked copy or enter the details manually.');throw error;}
      finally{if(worker){await worker.terminate().catch(()=>{});worker=null;}if(pdfTask)await pdfTask.destroy().catch(()=>{});pdfTask=null;}
    },
    cancel(){cancelled=true;renderTask?.cancel();if(pdfTask)void pdfTask.destroy();if(worker){void worker.terminate();worker=null;}},
  };
}
