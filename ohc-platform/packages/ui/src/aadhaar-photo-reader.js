import {parseAadhaarText, mergeIdentityPreviews} from './aadhaar-text.js';

export function createAadhaarPhotoReader({readQR, readVerifiedQR, onProgress = () => {}}) {
  let stopped = false, worker = null;
  const check = () => { if (stopped) throw new Error('Reading cancelled.'); };
  const getWorker = async () => {
    if (worker) return worker;
    onProgress('Preparing private text reading…');
    const base = new URL('identity-ocr/v7.0.0/', document.baseURI);
    try {
      const {default: Tesseract} = await import(/* @vite-ignore */ new URL('tesseract.esm.min.js', base).href);
      worker = await Tesseract.createWorker('eng', 1, {
      workerPath: new URL('worker.min.js', base).href, corePath: base.href,
      langPath: base.href.replace(/\/$/, ''), workerBlobURL: false,
      logger: info => { if (!stopped && info.status === 'recognizing text') onProgress(`Reading printed details… ${Math.round(info.progress * 100)}%`); },
      });
    } catch { throw new Error('Text reading could not start. Check your connection and try the photos again, or enter the details manually.'); }
    if (stopped) { await worker.terminate(); worker = null; check(); }
    await worker.setParameters({tessedit_pageseg_mode: '3', user_defined_dpi: '300'});
    return worker;
  };
  const load = async file => {
    const url = URL.createObjectURL(file), image = new Image();
    try {
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('This photo could not be opened. Choose another JPG or PNG.')); image.src = url; });
      check();
      if (image.naturalWidth * image.naturalHeight > 40000000) throw new Error('This photo is too large. Choose an image under 40 megapixels.');
      const ratio = Math.min(2, 2200 / Math.max(image.naturalWidth, image.naturalHeight)), canvas = document.createElement('canvas');
      canvas.width = Math.round(image.naturalWidth * ratio); canvas.height = Math.round(image.naturalHeight * ratio);
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally { URL.revokeObjectURL(url); image.src = ''; }
  };
  return {
    async read(files) {
      const results = [];
      try {
        for (let index = 0; index < files.length; index++) {
          check(); onProgress(`Reading photo ${index + 1} of ${files.length}…`);
          const canvas = await load(files[index]);
          let result = null, qrError = '';
          let qr = '';
          try { qr = await readQR(canvas); } catch { qrError = 'The QR reader was unavailable; check these photo-text details against the card.'; }
          check();
          if (qr) {
            try { result = await readVerifiedQR(qr); }
            catch { qrError = 'The QR could not be checked. These are unverified details read from the photo.'; }
          }
          if (!result || ['aadhar_no', 'fathers_name', 'dob', 'residence'].some(key => !result.fields?.[key])) {
            const qrResult = result;
            try {
              const ocr = await getWorker(); check();
              const {data} = await ocr.recognize(canvas); check();
              const textResult = parseAadhaarText(data.text);
              result = qrResult ? mergeIdentityPreviews([qrResult, textResult]) : textResult;
              if (qrResult?.signature_verified) result.notes.unshift('The QR signature was checked. Additional printed details still need document review.');
              if (qrError) result.notes.unshift(qrError);
            } catch (failure) {
              check();
              if (failure.name === 'IdentityConflictError') throw failure;
              if (!qrResult) throw failure;
              result = {...qrResult, notes: [...(qrResult.notes || []), 'Some printed details could not be read. The available QR details are shown; enter missing details manually.']};
            }
          }
          canvas.width = canvas.height = 1; results.push(result);
        }
        check();
        const result = mergeIdentityPreviews(results);
        if (!Object.keys(result.fields).length) throw new Error('No usable details were read. Try a clearer photo of the English details, or enter them manually.');
        result.notes.push('Only details printed on the card are filled. Employment, contact and medical details remain unchanged.');
        return result;
      } finally { if (worker) { await worker.terminate(); worker = null; } }
    },
    cancel() { stopped = true; if (worker) { void worker.terminate(); worker = null; } },
  };
}
