const {defineConfig}=require('@playwright/test');
module.exports=defineConfig({
 testDir:'./integration',
 workers:1,
 timeout:60000,
 use:{launchOptions:{executablePath:process.env.PARKIN_CHROMIUM||undefined}},
});
