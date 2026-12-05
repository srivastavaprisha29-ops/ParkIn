// Rank only candidates already filtered by transactional availability.
export function rankParking(spots,{radius=10,preferences=[]}={}){
 const maxPrice=Math.max(1,...spots.map(s=>Number(s.total_paise)));
 const wanted=[...new Set(preferences)];
 const ranked=spots.map(s=>{
  const factors={price:1-Number(s.total_paise)/maxPrice};
  const weights={price:25};
  if(s.distance_km!=null&&Number.isFinite(Number(s.distance_km))){factors.distance=1-Math.min(1,Math.max(0,Number(s.distance_km)/radius));weights.distance=30;}
  if(wanted.length){factors.amenities=wanted.filter(a=>(s.amenities||[]).includes(a)).length/wanted.length;weights.amenities=5;}
  const total=Object.values(weights).reduce((a,b)=>a+b,0);
  // Missing distance is not rewarded by renormalizing away its weight.
  const denominator=total+(s.distance_km==null&&spots.some(x=>x.distance_km!=null)?30:0);
  const score=Object.keys(weights).reduce((a,k)=>a+weights[k]*factors[k],0)/denominator;
  return {...s,recommendationScore:score,rankingFactors:factors};
 });
 return ranked.sort((a,b)=>b.recommendationScore-a.recommendationScore||Number(a.total_paise)-Number(b.total_paise)||String(a.id).localeCompare(String(b.id)));
}
