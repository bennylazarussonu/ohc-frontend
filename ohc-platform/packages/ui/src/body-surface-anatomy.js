import { bodyJoints } from './body-surface-landmarks.js';
import { fineHeadLocation } from './body-fine-anatomy.js';
// Coordinates refer only to the fixed, licensed HM08 male location guide.
// Labels never describe an estimated distance or a measurement of the worker.
const cap = value => value.charAt(0).toUpperCase() + value.slice(1);
const vec = p => Array.isArray(p) ? p : [p.x,p.y,p.z];
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const dot = (a,b) => a.reduce((n,v,i)=>n+v*b[i],0);
const length = a => Math.sqrt(dot(a,a));
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => a.map(v=>v/(length(a)||1));
function segment(p,a,b) { const d=sub(b,a),t=Math.max(0,Math.min(1,dot(sub(p,a),d)/(dot(d,d)||1)));return {t,distance:length(sub(p,a.map((v,i)=>v+t*d[i])))}; }
const third = t => t < 1/3 ? 'proximal third' : t > 2/3 ? 'distal third' : 'middle third';
export function locateBodySurface(point, normal = {x:0,y:0,z:1}) {
 const p=vec(point),n=unit(vec(normal));if(![...p,...n].every(Number.isFinite)||p[1]<-.02||p[1]>1.83||Math.abs(p[0])>.72||p[2]<-.35||p[2]>.4)return null;
 const [x,y,z]=p,ax=Math.abs(x),side=x>=0?'left':'right',Side=cap(side),key=side==='left'?'l':'r';
 const back=n[2]<-.15,view=back?'back':'front';
 const result=(label,part,focusDistance)=>({label,region:`${view}-${part}`,...(focusDistance?{focusDistance}:{})});
 const head=label=>({label,region:(z<-.105?'back':'front')+'-head'});
 if(y>1.578&&ax<.115){
  const fine=fineHeadLocation(p,n);if(fine)return {...head(fine.label),focusDistance:fine.focusDistance};
  if(y>1.788)return head('Vertex of scalp');
  if(z<-.12)return head(y>1.75?(ax<.012?'Midline parietal scalp':`${Side} parietal scalp`):ax<.012?'Occipital scalp':`${Side} occipital scalp`);
  if(ax>.066&&y<1.705)return head(z<-.095?`${Side} retroauricular region`:`${Side} auricular region`);
  if(y>1.752||z<-.05&&y>1.725)return head(ax<.012?'Midline parietal scalp':`${Side} parietal scalp`);
  if(ax>.052&&y>1.682)return head(`${Side} temporal region`);
  if(y>1.703)return head(ax<.008?'Midline frontal region':`${Side} frontal region`);
  if(z>-.005){
   if(ax<.009&&y>=1.640&&y<=1.660&&z>.030)return head('Nasal tip');
   if(ax<.015&&y>1.658&&y<1.699)return head('Nasal dorsum');
   if(ax>=.008&&ax<.023&&y>=1.634&&y<=1.657&&z>.017)return head(`${Side} nasal ala`);
   if(ax>=.023&&ax<.036&&y>=1.635&&y<1.661)return head(`${Side} nasolabial region, lateral to the nose`);
   if(ax<.010&&y>=1.632&&y<1.644)return head('Philtrum');
   if(ax>.015&&ax<.054&&y>1.669&&y<1.700)return head(`${Side} ${y>1.686?'upper':'lower'} eyelid region`);
   if(ax>.015&&ax<.054&&y>=1.700)return head(`${Side} supraorbital region`);
   if(ax<.030&&y>=1.620&&y<1.635)return head(ax<.008?'Midline upper lip':`${Side} upper lip`);
   if(ax<.030&&y>=1.609&&y<1.620)return head(ax<.008?'Midline lower lip':`${Side} lower lip`);
   if(y<1.610&&ax<.040)return head('Mental region');
   return head(`${Side} buccal region`);
  }
  return head(`${Side} lateral scalp`);
 }
 if(y>1.49&&ax<.10){
  const aspect=z<-.135?'posterior':ax>.052?'lateral':'anterior';
  return {label:`${ax<.012?'Midline':Side} ${aspect} cervical region`,region:(aspect==='posterior'?'back':'front')+'-chest'};
 }
 const shoulder=bodyJoints[key+'-shoulder'],elbow=bodyJoints[key+'-elbow'],wrist=bodyJoints[key+'-hand'];
 const arm=segment(p,shoulder,elbow),forearm=segment(p,elbow,wrist);
 if(ax>.19&&y>.95&&(Math.min(arm.distance,forearm.distance)<.11||ax>.43)){
  const handDistance=length(sub(p,wrist));
  if((forearm.t>.94&&handDistance<.16)||ax>.49&&y<1.14){
   let digit;
   for(let f=1;f<=5;f++)for(let joint=f===1?2:1;joint<4;joint++){
    const a=bodyJoints[`${key}-finger-${f}-${joint}`],b=bodyJoints[`${key}-finger-${f}-${joint+1}`];if(!a||!b)continue;
    const hit=segment(p,a,b);
    if(hit.distance<.019&&(f===1&&joint===2?hit.t>.02:joint>1||hit.t>.2)&&(!digit||hit.distance<digit.distance))digit={...hit,f,joint};
   }
   const axis=sub(wrist,elbow),radial=sub(bodyJoints[key+'-finger-1-1'],wrist),palm=unit(cross(axis,radial).map(v=>v*(side==='left'?1:-1)));
   if(digit){
    const name=['thumb','index finger','middle finger','ring finger','little finger'][digit.f-1];
    if(digit.joint===3&&digit.t>=.85)return result(`${Side} ${name==='thumb'?'thumb tip':name.replace(' finger','')+' fingertip'}`,side+'-hand',.18);
    const part=digit.f===1?(digit.joint===2?'proximal':'distal'):['','proximal','middle','distal'][digit.joint],facing=dot(n,palm),aspect=facing>.35?' (volar)':facing<-.35?' (dorsal)':'';
    return result(`${Side} ${name}, ${part} phalangeal region${aspect}`,side+'-hand',.18);
   }
   const palmFacing=dot(n,palm)>0;
   if(handDistance<.025)return result(`${Side} ${palmFacing?'volar':'dorsal'} wrist`,side+'-hand');
   return result(`${Side} ${palmFacing?'palm':'dorsum of hand'}`,side+'-hand');
  }
  const upper=arm.distance<forearm.distance,hit=upper?arm:forearm;
  if(length(sub(p,shoulder))<.066)return result(`${Side} ${back?'posterior':'anterior'} deltoid region`,side+'-upper-arm');
  if(length(sub(p,elbow))<.038)return result(`${Side} ${back?'olecranon region':'antecubital fossa'}`,side+'-forearm');
  const aspect=Math.abs(n[0])>Math.abs(n[2])*1.4?(n[0]*Math.sign(x)>0?'lateral':'medial'):(back?'posterior':'anterior');
  return result(`${Side} ${aspect} ${upper?'arm':'forearm'}, ${third(hit.t)}`,side+(upper?'-upper-arm':'-forearm'));
 }
 if(y<.12){
  const ankle=bodyJoints[key+'-ankle'];let toe;
  for(let f=1;f<=5;f++)for(let joint=1;joint<4;joint++){
   const a=bodyJoints[`${key}-toe-${f}-${joint}`],b=bodyJoints[`${key}-toe-${f}-${joint+1}`];if(!a||!b)continue;
   const hit=segment([p[0],0,p[2]],[a[0],0,a[2]],[b[0],0,b[2]]);if(hit.distance<.014&&(joint>1||hit.t>.3)&&(!toe||hit.distance<toe.distance))toe={...hit,f,joint};
  }
  if(toe){
   const name=['great toe','second toe','third toe','fourth toe','little toe'][toe.f-1],last=toe.f===1?2:3;
   if(toe.joint===last&&toe.t>=.85)return result(`${Side} ${name} tip`,side+'-foot',.16);
   const part=toe.f===1?(toe.joint===1?'proximal':'distal'):['','proximal','middle','distal'][toe.joint],aspect=n[1]>.35?' (dorsal)':n[1]<-.35?' (plantar)':'';
   return result(`${Side} ${name}, ${part} phalangeal region${aspect}`,side+'-foot',.16);
  }
  if(y>.055&&length(sub(p,ankle))<.065)return result(`${Side} ${x* Math.sign(x)>Math.abs(ankle[0])?'lateral':'medial'} malleolar region`,side+'-foot');
  if(z<ankle[2]-.012)return result(`${Side} calcaneal region`,side+'-foot');
  return result(`${Side} ${n[1]<-.35?'plantar surface of foot':'dorsum of foot'}`,side+'-foot');
 }
 if(y<1.025){
  // The covered area has no selectable skin; the renderer also blocks clothing hits.
  if(y>.765&&ax<.34)return null;
  const hip=bodyJoints[key+'-upper-leg'],knee=bodyJoints[key+'-knee'],ankle=bodyJoints[key+'-ankle'];
  const thigh=segment(p,hip,knee),leg=segment(p,knee,ankle),upper=thigh.distance<leg.distance;
  if(Math.abs(y-knee[1])<.035)return result(`${Side} ${back?'popliteal fossa':'patellar region'}`,side+(upper?'-thigh':'-shin'));
  const aspect=Math.abs(n[0])>Math.abs(n[2])*1.4?(n[0]*Math.sign(x)>0?'lateral':'medial'):(back?'posterior':'anterior');
  return result(`${Side} ${aspect} ${upper?'thigh':'leg'}, ${third((upper?thigh:leg).t)}`,side+(upper?'-thigh':'-shin'));
 }
 const lateral=Math.abs(n[0])>Math.abs(n[2])*1.3&&ax>.12;
 if(y>1.255){
  if(lateral)return result(`${Side} lateral chest wall`,'chest');
  if(back){
   if(ax<.035)return result(y>1.355?'Interscapular region':ax<.012?'Midline thoracic region':`${Side} thoracic paraspinal region`,'chest');
   return result(`${Side} ${y>1.35?'scapular':'infrascapular'} region`,'chest');
  }
  if(ax<.025)return result('Sternal region','chest');
  return result(`${Side} ${y>1.41?'infraclavicular region':'anterior chest wall'}`,'chest');
 }
 if(back)return result(ax<.025?'Midline lumbar region':`${Side} lumbar paraspinal region`,'abdomen');
 if(lateral)return result(`${Side} flank`,'abdomen');
 if(ax<.035&&y>1.17)return result('Epigastric region','abdomen');
 return result(`${ax<.012?'Midline':Side} ${y>1.13?'upper':'lower'} abdominal region`,'abdomen');
}
