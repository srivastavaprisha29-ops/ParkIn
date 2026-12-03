// Offline schematic, not a navigational basemap. Coordinates are illustrative neighbourhood centers.
const demoCoordinates = Object.freeze({Indiranagar:[12.9784,77.6408],Koramangala:[12.9352,77.6245],Whitefield:[12.9698,77.7500]});
function demoLocation(spot) { return Object.hasOwn(demoCoordinates,spot.area) ? demoCoordinates[spot.area] : null; }
function renderDiscoveryMap(entries, onSelect) {
 const map=document.querySelector('#discovery-map');
 map.replaceChildren();
 const mapped=entries.filter(e=>demoLocation(e.spot));
 for(const entry of mapped) {
  const [lat,lon]=demoLocation(entry.spot);
  const marker=document.createElement('button');
  marker.type='button'; marker.className='map-marker';
  marker.style.left=(10+(lon-77.60)/.17*80)+'%';
  marker.style.top=(10+(13.00-lat)/.09*80)+'%';
  marker.textContent=entry.spot.area+' · ₹'+entry.spot.price;
  marker.setAttribute('aria-label','Map: '+entry.spot.name);
  marker.addEventListener('click',()=>onSelect(entry.spot));
  map.append(marker);
 }
 document.querySelector('#map-status').textContent=mapped.length+' mapped demo listings; '+(entries.length-mapped.length)+' without illustrative coordinates.';
}
