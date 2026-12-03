const {test,expect}=require('@playwright/test');
test('sort, amenity filter and persistent favorites',async({page})=>{
 await page.goto('http://127.0.0.1:8000/');
 await page.locator('#filters select[name=sort]').selectOption('price-asc');
 await expect(page.locator('#results h3').first()).toHaveText('Market side parking');
 await page.locator('#filters select[name=amenity]').selectOption('covered');
 await expect(page.locator('#results article')).toHaveCount(1);
 await page.getByRole('button',{name:'Favorite Metro-side covered bay'}).click();
 await expect(page.getByRole('button',{name:'Favorite Metro-side covered bay'})).toHaveAttribute('aria-pressed','true');
 await page.reload();
 await page.locator('#filters input[name=favorites]').check();
 await expect(page.locator('#results article')).toHaveCount(1);
 await page.getByRole('button',{name:'Favorite Metro-side covered bay'}).click();
 await expect(page.locator('#results article')).toHaveCount(0);
});
