import { aadhaarInputProps } from './aadhaar-input.js';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileImage, ScanLine, ShieldCheck } from 'lucide-react';
import { ApiClient } from './api.js';
import { Button, Field, Notice } from './components.jsx';
import { RecordDialog } from './record-dialog.jsx';
import { createAadhaarPhotoReader } from './aadhaar-photo-reader.js';
import './clinical-capture.css';

const captureApi = new ApiClient('organisation');
const labels = { name: 'Name', dob: 'Date of birth', gender: 'Gender', fathers_name: 'Father’s Name', residence: 'Residence', aadhar_no: 'Aadhaar No' };
let decoderPromise;
async function readQR(canvas) {
  if (!decoderPromise) decoderPromise = import('./vendor/jsqr.js').then(module => module.default);
  const decoder = await decoderPromise;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const data = context.getImageData(0, 0, canvas.width, canvas.height);
  return decoder(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' })?.data || '';
}

function CaptureDialog({ api, currentValues, onApply, onClose }) {
  const [consent, setConsent] = useState(false), [camera, setCamera] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [status, setStatus] = useState(''), [preview, setPreview] = useState(null);
  const [values, setValues] = useState({}), [selected, setSelected] = useState({}), [checkedOriginal, setCheckedOriginal] = useState(false);
  const [scanner, setScanner] = useState(false), [scanText, setScanText] = useState('');
  const video = useRef(null), upload = useRef(null), stream = useRef(null), timer = useRef(null), alive = useRef(true), generation = useRef(0);
  const photoReader = useRef(null);
  const fileId = useId();
  const stopCamera = () => { generation.current += 1; clearTimeout(timer.current); stream.current?.getTracks().forEach(track => track.stop()); stream.current = null; if (video.current) video.current.srcObject = null; setCamera(false); };
  useEffect(() => { alive.current = true; return () => { alive.current = false; generation.current += 1; clearTimeout(timer.current); stream.current?.getTracks().forEach(track => track.stop()); photoReader.current?.cancel(); }; }, []);
  const decode = async text => {
    if (!alive.current || !consent) return;
    stopCamera(); setBusy(true); setError(''); setStatus('Reading the QR details…');
    try {
      const result = await api.post('/workers/identity-preview', { qr_data: text, consent: true });
      if (!alive.current) return;
      const next = Object.fromEntries(Object.entries(result.fields || {}).filter(([key, value]) => labels[key] && value));
      setValues(next); setSelected(Object.fromEntries(Object.keys(next).map(key => [key, !currentValues[key]]))); setPreview(result); setCheckedOriginal(false); setStatus('');
    } catch (failure) { if (alive.current) { setError(failure.message); setStatus(''); } }
    finally { if (alive.current) setBusy(false); }
  };
  const startCamera = async () => {
    if (!consent || busy) return;
    stopCamera(); const request = ++generation.current; setError(''); setStatus('Point the camera at the Aadhaar QR code. Move closer until it fills the frame.');
    if (!navigator.mediaDevices?.getUserMedia) { setError('Camera access is unavailable. Upload a clear QR image or enter the details manually.'); return; }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (!alive.current || request !== generation.current) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media; setCamera(true); video.current.srcObject = media; await video.current.play();
      const canvas = document.createElement('canvas');
      const scan = async () => {
        if (!alive.current || request !== generation.current) return;
        if (video.current?.readyState >= 2) {
          const ratio = Math.min(1, 1600 / video.current.videoWidth); canvas.width = Math.round(video.current.videoWidth * ratio); canvas.height = Math.round(video.current.videoHeight * ratio);
          canvas.getContext('2d').drawImage(video.current, 0, 0, canvas.width, canvas.height);
          try { const text = await readQR(canvas); if (text && alive.current && request === generation.current) { await decode(text); return; } }
          catch { if (alive.current) { stopCamera(); setError('The QR reader could not start. Try uploading the QR image.'); } return; }
        }
        timer.current = setTimeout(scan, 450);
      };
      scan();
    } catch (failure) { if (alive.current && request === generation.current) { stopCamera(); setStatus(''); setError(failure.name === 'NotAllowedError' ? 'Camera permission was not granted. You can upload a QR image instead.' : 'The camera could not start. Try uploading a QR image instead.'); } }
  };
  const readFiles = async fileList => {
    const files = Array.from(fileList || []);
    if (!files.length || !consent || busy) return;
    if (files.length > 2 || files.some(file => !['image/png', 'image/jpeg', 'image/webp', 'image/bmp'].includes(file.type) || file.size > 10 * 1024 * 1024)) { setError('Choose the front and back as one or two JPG, PNG, WebP or BMP photos, each under 10 MB.'); return; }
    stopCamera(); setBusy(true); setError(''); setStatus('Looking for the Aadhaar QR code…');
    const reader = createAadhaarPhotoReader({ readQR, readVerifiedQR: text => api.post('/workers/identity-preview', {qr_data: text, consent: true}), onProgress: message => { if (alive.current) setStatus(message); } });
    photoReader.current = reader;
    try {
      const result = await reader.read(files);
      if (!alive.current) return;
      const next = Object.fromEntries(Object.entries(result.fields || {}).filter(([key, value]) => labels[key] && value));
      setValues(next); setSelected(Object.fromEntries(Object.keys(next).map(key => [key, !currentValues[key]]))); setPreview(result); setCheckedOriginal(false);
    } catch (failure) { if (alive.current) setError(failure.message || 'These photos could not be read. Try clearer images or enter the details manually.'); }
    finally { photoReader.current = null; if (alive.current) { setBusy(false); setStatus(''); } }
  };
  const capturePhoto = () => {
    if (!video.current?.videoWidth) return;
    const canvas = document.createElement('canvas'); canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight;
    canvas.getContext('2d').drawImage(video.current, 0, 0);
    canvas.toBlob(blob => { if (blob && alive.current) void readFiles([new File([blob], 'aadhaar-camera.png', {type: 'image/png'})]); }, 'image/png');
  };
  const close = () => { stopCamera(); photoReader.current?.cancel(); onClose(); };
  return <div onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter' && ['INPUT', 'TEXTAREA'].includes(event.target.tagName)) event.preventDefault(); }}><RecordDialog title="Read Aadhaar details" description="Review the captured details before adding them to this form." className="aadhaar-capture-dialog clinical-compact" trapFocus onClose={close}>
    {!preview ? <><label className="capture-confirm"><input type="checkbox" checked={consent} disabled={busy} onChange={event => { setConsent(event.target.checked); if (!event.target.checked) stopCamera(); }} /><span>The worker agrees to share Aadhaar details for this registration.</span></label>
      <div className="worker-actions"><Button disabled={!consent || busy} onClick={startCamera}><Camera size={16} aria-hidden="true" />Open camera</Button><Button variant="secondary" disabled={!consent || busy} onClick={() => upload.current?.click()}><FileImage size={16} aria-hidden="true" />Upload front &amp; back</Button></div>
      <div className="capture-camera" hidden={!camera}><video ref={video} muted playsInline autoPlay aria-label="Aadhaar QR camera preview" /><div className="capture-camera-frame" /></div>{camera && <div className="worker-actions"><Button onClick={capturePhoto}>Read this photo</Button><Button variant="secondary" onClick={stopCamera}>Stop camera</Button></div>}
      <p className="section-note">Choose front and back together, or one side. QR is read first; printed English details are read if needed. Photos stay on this device and are not stored.</p>
      <details onToggle={event => setScanner(event.currentTarget.open)}><summary>Use a handheld QR scanner</summary>{scanner && <><Field label="QR scanner output" multiline rows={2} value={scanText} onChange={event => setScanText(event.target.value)} maxLength={20000} hint="Focus here and scan with your USB or Bluetooth QR reader." /><Button variant="secondary" disabled={!consent || busy || !scanText.trim()} onClick={() => decode(scanText.trim())}>Read scanned QR</Button></>}</details>
    </> : <><p className="capture-scan-status"><ShieldCheck size={16} aria-hidden="true" />{preview.signature_verified ? 'QR signature checked. Confirm the document belongs to this worker.' : 'Document review required before using these details.'}</p>{preview.notes?.map(note => <p className="capture-review-warning" key={note}>{note}</p>)}<div className="capture-field-review">{Object.entries(values).map(([key, value]) => <div className="capture-review-row" key={key}><input type="checkbox" aria-label={`Use captured ${labels[key].toLowerCase()}`} checked={!!selected[key]} onChange={event => setSelected(old => ({ ...old, [key]: event.target.checked }))} /><div>{key === 'gender' ? <Field label={labels[key]} value={value} onChange={event => setValues(old => ({ ...old, [key]: event.target.value }))}><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option></Field> : <Field label={labels[key]} type={key === 'dob' ? 'date' : 'text'} value={value} multiline={key === 'residence'} rows={2} onChange={event => setValues(old => ({ ...old, [key]: key === 'aadhar_no' ? event.target.value.replace(/[^0-9]/g, '').slice(0, 12) : event.target.value }))} {...(key === 'aadhar_no' ? aadhaarInputProps : {})} maxLength={key === 'residence' ? 500 : key === 'name' ? 120 : key === 'aadhar_no' ? 12 : undefined} />}{currentValues[key] && <p className="capture-existing">Current value: {currentValues[key]} · select the checkbox to replace it.</p>}</div></div>)}</div>
      {!preview.signature_verified && <label className="capture-confirm"><input type="checkbox" checked={checkedOriginal} onChange={event => setCheckedOriginal(event.target.checked)} /><span>I checked these details against the original document.</span></label>}<Button variant="ghost" onClick={() => { setPreview(null); setError(''); setValues({}); setSelected({}); setCheckedOriginal(false); }}>Choose different photos</Button>
    </>}
    <input ref={upload} id={fileId} type="file" accept="image/png,image/jpeg,image/webp,image/bmp" multiple hidden onChange={event => { void readFiles(event.target.files); event.target.value = ''; }} />
    <p className="capture-scan-status" role="status">{status}</p><Notice>{error}</Notice><div className="worker-actions"><Button variant="secondary" onClick={close}>Keep entering manually</Button>{preview && <Button disabled={!Object.values(selected).some(Boolean) || (!preview.signature_verified && !checkedOriginal)} onClick={() => { onApply(Object.fromEntries(Object.entries(values).filter(([key]) => selected[key]))); close(); }}>Use reviewed details</Button>}</div>
  </RecordDialog></div>;
}

export function AadhaarCapture({ fieldRoot, api = captureApi, onApplied, compact = false, triggerTarget, disabled = false }) {
  const [open, setOpen] = useState(false), [applied, setApplied] = useState(false), [current, setCurrent] = useState({});
  const fields = () => fieldRoot.current?.closest('form')?.elements;
  const trigger = <Button variant="secondary" disabled={disabled} onClick={() => { const elements = fields(); setCurrent(Object.fromEntries(Object.keys(labels).map(key => [key, elements?.namedItem(key)?.value || '']))); setOpen(true); }}><ScanLine size={16} aria-hidden="true" />Read Aadhaar</Button>;
  return <div className={compact ? 'worker-registration-capture' : 'aadhaar-capture-bar'}>{compact ? <><span className="sr-only" role="status">{applied ? 'Captured details added to this form. Review and save when ready.' : ''}</span>{triggerTarget ? createPortal(trigger, triggerTarget) : trigger}</> : <><div><p>{applied ? 'Captured details added to this form' : 'Save time with Aadhaar capture'}</p><small>{applied ? 'Review the worker details and save when ready.' : 'Scan the QR code, review once, and fill matching identity fields.'}</small></div>{trigger}</>}
    {open && <CaptureDialog api={api} currentValues={current} onClose={() => setOpen(false)} onApply={values => {
      const elements = fields();
      for (const [key, value] of Object.entries(values)) {
        const node = elements?.namedItem(key); if (!node || typeof node.value !== 'string') continue;
        const prototype = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : node.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true }));
        node.closest('details')?.setAttribute('open', '');
      }
      if (values.dob && elements?.namedItem('age')) elements.namedItem('age').value = '';
      setApplied(true); onApplied?.(values);
    }} />}
  </div>;
}
