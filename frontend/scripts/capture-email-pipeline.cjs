const fs=require('fs');
const root=require('path').resolve(__dirname,'../..');
fs.mkdirSync(root+'/.local-ai-dev/pipeline-verification',{recursive:true});
const puppeteer=require(root+'/backend/node_modules/puppeteer-core');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{let browser;const until=Date.now()+120000;while(Date.now()<until){try{browser=await puppeteer.connect({browserURL:'http://127.0.0.1:9339',defaultViewport:null});break}catch{await pause(1000)}}if(!browser)throw Error('Visual browser did not start');
try{let target;while(Date.now()<until&&!target){for(const page of await browser.pages()){for(const frame of page.frames()){try{if(await frame.evaluate(()=>!!window.__pipelineVisual?.ready)){target={page,frame};break}}catch{}}if(target)break}if(!target)await pause(500)}if(!target)throw Error('Fixture did not initialize');
// Karma intentionally hides context.html body; expose only this disposable fixture.
await target.frame.evaluate(()=>{document.body.style.display='block';document.body.style.margin='0';});
await target.page.evaluate(()=>{document.documentElement.style.overflow='hidden';document.body.style.overflow='hidden';document.body.style.margin='0';});
const iframe=await target.frame.frameElement();if(iframe)await iframe.evaluate(e=>{e.style.display='block';e.style.position='fixed';e.style.top='0';e.style.left='0';e.style.border='0';e.style.width='100vw';e.style.height='2200px';});
const results=[];for(const width of [1280,375]){await target.page.setViewport({width,height:1100,deviceScaleFactor:1});await pause(600);const geometry=await target.frame.evaluate(()=>{const panel=document.querySelector('.pipeline-panel'),fields=[...document.querySelectorAll('.pipeline-fields > *')].map(e=>{const b=e.getBoundingClientRect();return{x:b.x,y:b.y,width:b.width,height:b.height}});return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,panelWidth:panel.getBoundingClientRect().width,fields,text:panel.textContent.includes('הבדיקה הסתיימה בשלב שנבחר')}});if(!geometry.text||geometry.panelWidth<=0||geometry.fields.some(x=>x.width<=0)||geometry.documentWidth>geometry.viewport+2)throw Error('Invalid geometry '+JSON.stringify(geometry));const panel=await target.frame.$('.pipeline-panel');await panel.screenshot({path:root+'/.local-ai-dev/pipeline-verification/pipeline-'+width+'.png'});results.push({width,...geometry});}
await target.frame.evaluate(()=>{window.__pipelineVisual.captured=[1280,375];window.__pipelineVisual.finish()});fs.writeFileSync(root+'/.local-ai-dev/pipeline-verification/geometry.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));
}finally{browser.disconnect()}})().catch(e=>{console.error(e.message);process.exitCode=1});
