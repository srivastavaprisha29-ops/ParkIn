export const mapViewScript=String.raw`
let geographicMap=null, geographicMarkers=[];
window.clearGeographicMap=function(){
 for(const marker of geographicMarkers)marker.remove();
 geographicMarkers=[];
 if(geographicMap){geographicMap.remove();geographicMap=null;}
};
window.renderGeographicMap=function(points,select){
 window.clearGeographicMap();
 const root=document.getElementById('geographicMap');
 if(!points.length||!window.maplibregl){root.hidden=true;return;}
 root.hidden=false;
 try{
 geographicMap=new maplibregl.Map({container:root,style:{version:8,sources:{},layers:[{id:'background',type:'background',paint:{'background-color':'#e8eef4'}}]},center:[points[0].lon,points[0].lat],zoom:14,attributionControl:false});
 geographicMap.addControl(new maplibregl.NavigationControl());
 const bounds=new maplibregl.LngLatBounds();
 points.forEach((p,i)=>{
 const b=document.createElement('button');b.type='button';b.textContent=String(i+1);b.setAttribute('aria-label','Map location '+(i+1));b.onclick=()=>select(i);
 geographicMarkers.push(new maplibregl.Marker({element:b}).setLngLat([p.lon,p.lat]).addTo(geographicMap));bounds.extend([p.lon,p.lat]);
 });
 if(points.length>1)geographicMap.fitBounds(bounds,{padding:45,maxZoom:16,duration:0});
 geographicMap.on('error',()=>{window.clearGeographicMap();root.hidden=true;});
 }catch{window.clearGeographicMap();root.hidden=true;}
};
`;
