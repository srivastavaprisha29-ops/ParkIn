const {test,expect}=require('@playwright/test');
const base='http://127.0.0.1:8000';
test('owner dashboard filters, mutates, handles failures and clears credentials',async({page})=>{
 const {ownerView,ownerViewScript}=await import('../server/owner-view.js');
 let fail=false,created=false;const requests=[];
 const facility={id:'f1',name:'Demo facility',address:'Demo',capacity:1,hours:[]};
 await page.route(base+'/owner',r=>r.fulfill({contentType:'text/html',body:ownerView(),headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}}));
 await page.route(base+'/owner-view.js',r=>r.fulfill({contentType:'application/javascript',body:ownerViewScript}));
 await page.route(base+'/v1/**',async r=>{
  const req=r.request(),url=new URL(req.url());requests.push({path:url.pathname,query:url.search,method:req.method(),auth:req.headers().authorization,body:req.postDataJSON()});
  if(fail)return r.fulfill({status:401,json:{error:'unauthorized'}});
  if(req.method()==='POST'){created=true;return r.fulfill({status:201,json:{id:'s1'}});}
  const data={
   '/v1/owner/spots':{spots:created?[{id:'s1',name:'New bay',area:'Demo',hourly_rate_paise:5000,active:false}]:[]},
   '/v1/owner/facilities':{facilities:[facility]},
   '/v1/owner/reservations':{reservations:[]},
   '/v1/owner/occupancy':{current:{active_capacity:1,reserved_now:0,recorded_occupied_now:0,available_now:1},hourly:[]},
   '/v1/owner/booking-value':{summary:{booking_value_paise:0,settled_revenue_paise:null},daily:[]}
  };return r.fulfill({json:data[url.pathname]||{}});
 });
 await page.setViewportSize({width:375,height:812});
 await page.goto(base+'/owner');
 await page.locator('#auth').fill('test-token');
 await page.locator('#load').click();
 await expect(page.locator('#status')).toContainText('Loaded');
 await expect(page.locator('#overview')).toContainText('Active capacity: 1');
 await expect(page.locator('#next')).toBeDisabled();
 await page.locator('#reservationStatus').selectOption('upcoming');
 await expect(page.locator('#status')).toContainText('Loaded');
 expect(requests.some(x=>x.query.includes('status=upcoming'))).toBeTruthy();
 await page.locator('[name=name]').fill('New bay');
 await page.locator('[name=area]').fill('Demo');
 await page.locator('[name=vehicle]').selectOption('Car');
 await page.locator('[name=rate]').fill('5000');
 page.once('dialog',d=>d.accept());
 await page.locator('#manage button').click();
 await expect(page.locator('#status')).toContainText('Change saved');
 await expect(page.locator('#inventory')).toContainText('New bay');
 expect(requests.find(x=>x.method==='POST').body.hourlyRatePaise).toBe(5000);
 expect(requests.every(x=>x.auth==='Bearer test-token')).toBeTruthy();
 fail=true;await page.locator('#load').click();
 await expect(page.locator('#status')).toContainText('401');
 await expect(page.locator('#inventory')).toBeEmpty();
 await expect(page.locator('#facility option')).toHaveCount(1);
 await page.locator('#clear').click();
 await expect(page.locator('#auth')).toHaveValue('');
 expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('test-token');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
});
