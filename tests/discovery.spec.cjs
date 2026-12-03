const {test,expect}=require('@playwright/test');
test('demo map follows search and opens reservation',async({page})=>{
 await page.goto('http://127.0.0.1:8000/');
 await expect(page.locator('#discovery-map button')).toHaveCount(3);
 await page.locator('#filters input[name=query]').fill('Indiranagar');
 await expect(page.locator('#discovery-map button')).toHaveCount(1);
 await page.getByRole('button',{name:'Map: Metro-side covered bay'}).click();
 await expect(page.locator('#selected-spot')).toContainText('Indiranagar');
 await page.locator('#filters input[name=query]').fill('nonexistent');
 await expect(page.locator('#discovery-map button')).toHaveCount(0);
});
