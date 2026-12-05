const {test,expect}=require('@playwright/test');
test('driver searches and confirms a hold without storing credentials',async({page})=>{
 const {driverView,driverViewScript}=await import('../server/driver-view.js');const base='http://127.0.0.1:8000';let state='';const requests=[];
 await page.route(base+'/driver',r=>r.fulfill({contentType:'text/html',body:driverView}));
 await page.route(base+'/driver-view.js',r=>r.fulfill({contentType:'application/javascript',body:driverViewScript}));
 await page.route(base+'/v1/**',r=>{const req=r.request(),p=new URL(req.url()).pathname;requests.push({p,headers:req.headers()});if(p==='/v1/holds')state='held';if(p==='/v1/holds/b1/confirm')state='upcoming';return r.fulfill({json:p==='/v1/geo-recommendations'?{spots:[{id:'s1',name:'Demo bay',area:'Demo',vehicle:'Car',total_paise:5000}]}:p==='/v1/bookings'?{bookings:state?[{id:'b1',spot_id:'s1',starts_at:'2099-01-01T05:00:00Z',ends_at:'2099-01-01T06:00:00Z',hold_expires_at:'2099-01-01T04:59:00Z',lifecycle:state,total_paise:5000}]:[]}:{} });});
 await page.setViewportSize({width:375,height:812});await page.goto(base+'/driver');await page.locator('#auth').fill('test-driver');await page.locator('#connect').click();await expect(page.locator('#workspace')).toBeVisible();
 await page.locator('#start').fill('2099-01-01T10:30');await page.locator('#latitude').fill('12.97');await page.locator('#longitude').fill('77.59');await page.locator('#radius').fill('5');await page.getByRole('button',{name:'Search available parking'}).click();await expect(page.locator('#results')).toContainText('Demo bay');
 page.on('dialog',d=>d.accept());await page.getByRole('button',{name:'Hold space'}).click();await expect(page.locator('#bookings')).toContainText('held');await page.getByRole('button',{name:'Confirm hold'}).click();await expect(page.locator('#bookings')).toContainText('upcoming');
 expect(requests.find(x=>x.p==='/v1/holds').headers['idempotency-key']).toMatch(/^[a-f0-9-]{36}$/);expect(requests.every(x=>x.headers.authorization==='Bearer test-driver')).toBeTruthy();
 await page.locator('#clear').click();await expect(page.locator('#workspace')).toBeHidden();expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('test-driver');
});
