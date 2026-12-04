const {test,expect}=require('@playwright/test');
const base='http://127.0.0.1:8000';
test('admin console loads, moderates, paginates and clears on denial',async({page})=>{
 const {adminView,adminViewScript}=await import('../server/admin-view.js');
 let denied=false,approved=false;const requests=[];
 await page.route(base+'/admin',r=>r.fulfill({contentType:'text/html',body:adminView,headers:{'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"}}));
 await page.route(base+'/admin-view.js',r=>r.fulfill({contentType:'application/javascript',body:adminViewScript}));
 await page.route(base+'/v1/**',r=>{
 const req=r.request(),u=new URL(req.url());requests.push({path:u.pathname,query:u.search,auth:req.headers().authorization,body:req.postDataJSON()});
 if(denied)return r.fulfill({status:403,json:{error:'forbidden'}});
 if(req.method()==='POST'){approved=true;return r.fulfill({json:{status:'approved'}});}
 const data={'/v1/admin/access':{role:'admin'},'/v1/admin/analytics':{accounts:{explicit_role_records:2,owners:1},inventory:{eligible_active_spots:3},facilities:{approved:1},bookings:{total:4,cancelled:0,no_show:0,confirmed_booking_value_paise:5000,settled_revenue_paise:null},occupancy_now:1,support:{resolved:0},daily:[]},'/v1/admin/owner-applications':{applications:approved?[]:[{id:'a1',business_name:'Demo owner',description:'<img src=x onerror=alert(1)>'}]},'/v1/admin/listings':{facilities:[],spots:[]},'/v1/admin/support':{tickets:[]},'/v1/admin/audit':{records:[{id:u.searchParams.has('before')?'1':'2',action:'account_update',details:{}}],nextCursor:u.searchParams.has('before')?null:'2'}};
 return r.fulfill({json:data[u.pathname]||{}});
 });
 await page.setViewportSize({width:375,height:812});await page.goto(base+'/admin');
 await expect(page.locator('#dashboard')).toBeHidden();await page.locator('#auth').fill('test-admin-token');await page.locator('#load').click();
 await expect(page.locator('#dashboard')).toBeVisible();await expect(page.locator('#metrics')).toContainText('Eligible active spaces: 3');
 await expect(page.locator('#applicationRows img')).toHaveCount(0);
 page.on('dialog',d=>d.accept(d.type()==='prompt'?'Reviewed demo':undefined));
 await page.getByRole('button',{name:'Approve',exact:true}).click();await expect(page.locator('#applicationRows')).toContainText('No records');
 expect(requests.find(x=>x.path.endsWith('/review')).body).toEqual({approve:true,reason:'Reviewed demo'});
 await page.locator('#next').click();await expect(page.locator('#next')).toBeDisabled();expect(requests.some(x=>x.query.includes('before=2'))).toBeTruthy();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
 denied=true;await page.locator('#load').click();await expect(page.locator('#status')).toContainText('Access denied');await expect(page.locator('#dashboard')).toBeHidden();await expect(page.locator('#metrics')).toBeEmpty();
 await page.locator('#clear').click();await expect(page.locator('#auth')).toHaveValue('');expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain('test-admin-token');
 expect(requests.every(x=>x.auth==='Bearer test-admin-token')).toBeTruthy();
});
