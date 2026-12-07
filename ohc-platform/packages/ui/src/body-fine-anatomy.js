// Fine skin regions calibrated against the unchanged, rendered HM08 male guide.
// Broad fallbacks are intentional where the mesh does not distinguish a structure.
export function fineHeadLocation(point) {
 const [x,y,z]=point,ax=Math.abs(x),side=x>=0?'Left':'Right',distance=a=>Math.hypot(ax-a[0],y-a[1],z-a[2]);
 if(ax>=.010&&ax<=.056&&y>=1.666&&y<=1.709&&z>=-.035&&z<=.022){
  let region;
  if(distance([.015987,1.685329,.004183])<.0036)region='medial canthal region';
  else if(distance([.045400,1.685996,-.002241])<.0036)region='lateral canthal region';
  else {
   const u=(ax-.030694)/.014707,centre=1.68566+.000334*Math.max(-1,Math.min(1,u)),arc=Math.sqrt(Math.max(0,1-u*u));
   const upper=centre+.0077*arc,lower=centre-.0039*arc;
   if(z<-.006)region='orbital region';
   else if(Math.abs(u)<=1.1&&y>=upper-.0012&&y<=upper+.0025)region='upper eyelid region';
   else if(Math.abs(u)<=1.1&&y>=lower-.0025&&y<=lower+.0015)region='lower eyelid region';
   else if(y>upper+.0025)region='supraorbital region';
   else if(y<lower-.0025)region='infraorbital region';
   else region='periorbital region';
  }
  return {label:`${side} ${region}`,focusDistance:region==='orbital region'?.25:.16};
 }
 if(ax>=.058&&ax<=.106&&y>=1.635&&y<=1.705&&z>=-.132&&z<=-.046){
  let region;
  const onAuricle=ax>=.069&&y>=1.640&&y<=1.699&&z<=-.079&&z>=-.111;
  if(onAuricle){
   if(y<1.653)region='auricular lobule';
   else if(y>1.686||z<-.102&&ax>.078)region='auricular helix';
   else if(z>-.088&&y>1.659&&y<1.678)region='tragal region';
   else if(ax<.078&&z<-.087&&y>1.656&&y<1.683)region='conchal region';
   else if(ax>=.078&&z>=-.102&&y>=1.657&&y<=1.686)region='antihelical region';
   else region='auricular region';
  } else if(z>-.079&&y>=1.648&&y<=1.697)region='preauricular region';
  else if(z<-.111&&y>=1.643&&y<=1.699)region='retroauricular region';
  else return null;
  return {label:`${side} ${region}`,focusDistance:.16};
 }
 return null;
}
