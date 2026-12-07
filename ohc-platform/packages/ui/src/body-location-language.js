// Presentation glossary only. Anatomical keys, coordinates and worker laterality
// remain unchanged. Unknown/custom descriptions are never guessed or rewritten.
const sites = {
 'frontal region':'{side} side of the forehead', 'temporal region':'{side} temple',
 'supraorbital region':'above the {side} eye', 'infraorbital region':'below the {side} eye',
 'upper eyelid':'{side} upper eyelid', 'upper eyelid region':'{side} upper eyelid',
 'lower eyelid':'{side} lower eyelid', 'lower eyelid region':'{side} lower eyelid',
 'medial canthal region':'inner corner of the {side} eye', 'lateral canthal region':'outer corner of the {side} eye',
 'orbital region':'{side} eye socket area', 'periorbital region':'around the {side} eye',
 'nasal dorsum':'bridge of the nose', 'nasal tip':'tip of the nose', 'nasal ala':'{side} side of the nose',
 'nasolabial region, lateral to the nose':'{side} crease beside the nose',
 'buccal region':'{side} cheek', 'philtrum':'groove between the nose and upper lip',
 'upper lip':'{side} upper lip', 'lower lip':'{side} lower lip', 'mental region':'chin',
 'auricular region':'{side} outer ear', 'auricular helix':'outer rim of the {side} ear',
 'auricular antihelix':'inner ridge of the {side} ear', 'antihelical region':'inner ridge of the {side} ear',
 'auricular concha':'bowl of the {side} outer ear', 'conchal region':'bowl of the {side} outer ear',
 'auricular lobule':'{side} earlobe', 'tragal region':'small flap in front of the {side} ear opening',
 'preauricular region':'in front of the {side} ear', 'retroauricular region':'behind the {side} ear',
 'vertex of scalp':'top of the head', 'temporal scalp':'{side} scalp above the ear',
 'parietal scalp':'{side} upper scalp', 'occipital scalp':'{side} back of the head', 'lateral scalp':'{side} side of the scalp',
 'anterior head':'front of the head', 'posterior head':'back of the head',
 'anterior cervical region':'front of the {side} neck', 'posterior cervical region':'back of the {side} neck',
 'lateral cervical region':'{side} side of the neck', 'supraclavicular region':'above the {side} collarbone',
 'infraclavicular region':'below the {side} collarbone', 'sternal region':'middle of the chest over the breastbone',
 'anterior thorax':'front of the chest', 'posterior thorax':'upper back',
 'anterior chest wall':'front of the {side} chest', 'lateral chest wall':'{side} side of the chest',
 'axillary region':'{side} armpit', 'costal margin':'lower edge of the {side} ribs',
 'interscapular region':'between the shoulder blades', 'scapular region':'{side} shoulder blade area',
 'supraspinous scapular region':'upper part of the {side} shoulder blade',
 'infraspinous scapular region':'lower part of the {side} shoulder blade',
 'infrascapular region':'below the {side} shoulder blade', 'thoracic paraspinal region':'{side} side of the spine on the upper back',
 'thoracic region':'upper back', 'anterior deltoid region':'front of the {side} shoulder',
 'posterior deltoid region':'back of the {side} shoulder',
 'anterior abdomen':'front of the belly', 'lumbar and sacral regions':'lower back and base of the spine',
 'epigastric region':'upper middle of the belly', 'supraumbilical region':'above the belly button',
 'infraumbilical region':'below the belly button', 'periumbilical region':'{side} side of the belly button',
 'upper abdominal region':'{side} upper belly', 'lower abdominal region':'{side} lower belly',
 'flank':'{side} side of the waist', 'lateral abdominal region':'{side} side of the belly',
 'iliac region':'{side} lower belly near the hip', 'lumbar paraspinal region':'{side} side of the spine on the lower back',
 'lumbar region':'lower back', 'iliac crest region':'top edge of the {side} hip bone', 'sacral region':'base of the spine',
 'antecubital fossa':'front crease of the {side} elbow', 'olecranon region':'bony point at the back of the {side} elbow',
 'radial forearm':'thumb side of the {side} forearm', 'ulnar forearm':'little-finger side of the {side} forearm',
 'volar wrist':'palm side of the {side} wrist', 'dorsal wrist':'back of the {side} wrist',
 'radial wrist':'thumb side of the {side} wrist', 'ulnar wrist':'little-finger side of the {side} wrist',
 'palm':'{side} palm', 'dorsum of hand':'back of the {side} hand',
 'popliteal fossa':'crease behind the {side} knee', 'patellar region':'front of the {side} knee over the kneecap',
 'tibial tuberosity':'front of the {side} lower leg just below the knee',
 'medial malleolar region':'bony bump on the inner side of the {side} ankle',
 'lateral malleolar region':'bony bump on the outer side of the {side} ankle',
 'achilles tendon region':'back of the {side} ankle just above the heel',
 'dorsum of foot':'top of the {side} foot', 'plantar surface of foot':'sole of the {side} foot',
 'medial border of foot':'inner edge of the {side} foot', 'lateral border of foot':'outer edge of the {side} foot',
 'calcaneal region':'{side} heel',
};
const limbs = { arm:['upper arm','shoulder','elbow'], forearm:['forearm','elbow','wrist'], thigh:['thigh','hip','knee'], leg:['lower leg','knee','ankle'], hand:['hand','wrist','fingers'], foot:['foot','ankle','toes'] };
const aspects = {anterior:'front',posterior:'back',medial:'inner side',lateral:'outer side'};
const digits = 'thumb|index finger|middle finger|ring finger|little finger|great toe|second toe|third toe|fourth toe|little toe';
const digitPattern = new RegExp(`^(${digits})(?:, (proximal|middle|distal) phalangeal region(?: \\((volar|dorsal|plantar)\\))?)?$`);

export function plainBodyLocation(label = '') {
 const text=label.trim().toLowerCase();
 const views={anterior:'front',posterior:'back','left lateral':'left side','right lateral':'right side'};
 if(views[text])return views[text];
 const prefix=text.match(/^(left|right|midline) /),side=prefix && prefix[1]!=='midline'?prefix[1]:'',middle=prefix?.[1]==='midline';
 const part=prefix?text.slice(prefix[0].length):text;
 const clean=value=>value.replaceAll('{side}',side).replace(/\s+/g,' ').trim();
 if(sites[part]){
  let simple=clean(sites[part]);
  if(middle){
   if(part==='frontal region')simple='middle of the forehead';
   else if(part==='upper abdominal region')simple='upper middle of the belly';
   else if(part==='lower abdominal region')simple='lower middle of the belly';
   else simple=`middle of the ${simple}`;
  }
  return simple;
 }
 const limb=part.match(/^(anterior|posterior|medial|lateral) (arm|forearm|thigh|leg|hand|foot)(?:, (proximal|middle|distal) third)?$/);
 if(limb){
  const [,aspect,key,third]=limb,[name,near,far]=limbs[key];
  return `${aspects[aspect]} of the ${side?side+' ':''}${name}${third?third==='middle'?', middle part':`, near the ${third==='proximal'?near:far}`:''}`;
 }
 const digit=part.match(digitPattern);
 if(digit){
  const [,name,section,surface]=digit,isToe=name.includes('toe'),simpleName=name==='great toe'?'big toe':name;
  const facing=surface==='volar'?'palm side of the ':surface==='plantar'?'underside of the ':surface==='dorsal'?(isToe?'top of the ':'back of the '):'';
  return `${facing}${side?side+' ':''}${simpleName}${section?section==='proximal'?`, near where it joins the ${isToe?'foot':'hand'}`:section==='distal'?', near the tip':', middle section':''}`;
 }
 const tip=part.match(/^(thumb tip|index fingertip|middle fingertip|ring fingertip|little fingertip|great toe tip|second toe tip|third toe tip|fourth toe tip|little toe tip)$/);
 if(tip)return `${side?side+' ':''}${part.replace('great toe','big toe')}`;
 return '';
}

export function bodyLocationLabel(label = '') {
 const simple=plainBodyLocation(label);
 return simple?`${label} (${simple})`:label;
}
