// Read-only counterpart of the browser's automatic transfer boundary check.
import {launchBrowser,withStaticServer} from '../validation-browser.mjs';

export async function transferGlyphs(candidates){
 let glyphs;
 await withStaticServer(0,async origin=>{
  const browser=await launchBrowser();
  try{
   const page=await browser.newPage();
   await page.route(origin+'/validation',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}));
   await page.goto(origin+'/validation');
   glyphs=await page.evaluate(async candidates=>{
    const {measure,rasterize,transferBoundary}=await import('/scripts/technical-validation/geometry.js');
    return candidates.map(c=>{
     if(c.raw?.length!==c.expected_count||c.glyph.medians.some(m=>!m?.length))return c.glyph;
     const original=rasterize([c.path],1024),glyph=c.glyph;
     const metrics=measure(glyph.strokes,original,glyph.medians,1024);
     const repair=transferBoundary(c,original,metrics);
     return repair?{...glyph,strokes:repair.strokes,medians:repair.medians}:glyph;
    });
   },candidates);
  }finally{await browser.close();}
 });
 return glyphs;
}
