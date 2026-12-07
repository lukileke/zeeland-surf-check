/* The primary FARO renderer is now shared by both real entry pages.
 * Deterministic provider fixtures, not a live forecast or measured surf.
 * Run from repo root with a local http server and playwright installed.
 */
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";
import {chromium,webkit} from "playwright";
const origin=process.env.FARO_QA_ORIGIN||"http://127.0.0.1:8765";
const out="artifacts/faro-browser";await mkdir(out,{recursive:true});
const base=Date.parse("2026-11-25T12:00:00Z"),first="2026-11-25";
function fixture(region){
 const cl=region==="cl",offset=cl?-3:1;
 const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(first+"T12:00:00Z")+i*86400000).toISOString().slice(0,10));
 const time=Array.from({length:7*24+4},(_,i)=>cl?(Date.parse(first+"T00:00:00Z")/1000-offset*3600+i*3600):new Date(Date.parse(first+"T00:00:00Z")+i*3600000).toISOString().slice(0,16));
 const stamp=(d,h,m=0)=>cl?Date.parse(d+"T"+String(h).padStart(2,"0")+":"+String(m).padStart(2,"0")+":00Z")/1000-offset*3600:d+"T"+String(h).padStart(2,"0")+":"+String(m).padStart(2,"0");
 const fixed=x=>time.map(()=>x),loc=cl?{latitude:-32.93,longitude:-71.52}:{latitude:51.56,longitude:3.49};
 return {marine:{...loc,hourly:{time,wave_height:fixed(1.3),wave_direction:fixed(cl?282:320),wave_period:fixed(9),swell_wave_height:fixed(1),swell_wave_direction:fixed(cl?295:320),swell_wave_period:fixed(11),wind_wave_height:fixed(.25),wind_wave_direction:fixed(255),sea_surface_temperature:fixed(16),sea_level_height_msl:time.map((_,i)=>Math.sin(i*Math.PI/6)*1.6),secondary_swell_wave_height:fixed(.3),secondary_swell_wave_period:fixed(13),secondary_swell_wave_direction:fixed(270),tertiary_swell_wave_height:fixed(null),tertiary_swell_wave_period:fixed(null),tertiary_swell_wave_direction:fixed(null)}},
 weather:{...loc,hourly:{time,wind_speed_10m:fixed(10),wind_direction_10m:fixed(cl?125:140),wind_gusts_10m:fixed(15),precipitation:fixed(0),weather_code:fixed(1),uv_index:fixed(3),temperature_2m:fixed(21),apparent_temperature:fixed(20),cloud_cover:fixed(25),precipitation_probability:fixed(0)},daily:{time:cl?dates.map(d=>stamp(d,0)):dates,sunrise:dates.map(d=>stamp(d,7,15)),sunset:dates.map(d=>stamp(d,cl?20:17,15)),uv_index_max:dates.map(()=>7),precipitation_sum:dates.map(()=>0)}}};
}
const errors=[];
for(const [engine,driver] of [["chromium",chromium],["webkit",webkit]]){
 const browser=await driver.launch({headless:true});
 try{
  for(const region of ["nl","cl"]){
   const data=fixture(region);
   for(const theme of ["dark","light"]){
    const ctx=await browser.newContext({viewport:{width:1366,height:1000},reducedMotion:"reduce",colorScheme:theme});
    await ctx.addInitScript(({ms,theme})=>{localStorage.setItem("zeeland-language","es");localStorage.setItem("zeeland-theme",theme);const NativeDate=Date;window.Date=class extends NativeDate{constructor(...a){if(a.length)super(...a);else super(ms)}static now(){return ms}}},{ms:base,theme});
    await ctx.route("**/*",r=>{const url=new URL(r.request().url());if(url.hostname==="marine-api.open-meteo.com")return r.fulfill({json:data.marine});if(url.hostname==="api.open-meteo.com")return r.fulfill({json:data.weather});return url.origin===origin?r.continue():r.abort()});
    const page=await ctx.newPage(),scriptErrors=[];page.on("pageerror",e=>scriptErrors.push(String(e)));
    try{
     await page.goto(origin+(region==="cl"?"/chile/":"/"),{waitUntil:"domcontentloaded"});
     await page.waitForFunction(()=>{const root=document.querySelector("#faroSharedConsole")?.shadowRoot;return root?.querySelectorAll(".days button").length===7&&root?.querySelectorAll(".hours button").length>=7},{timeout:20000});
     const consoleHost=page.locator("#faroSharedConsole");assert.equal(await consoleHost.count(),1);
     const getScore=()=>consoleHost.locator(".scoreline strong").textContent();
     assert.notEqual(await getScore(),"—","Mock data must produce an eligible selected session");
     for(const width of [320,375,768,1024,1366,1920,2560]){
      await page.setViewportSize({width,height:1000});
      for(const scale of [1,1.25,2]){
       await page.evaluate(n=>document.documentElement.style.setProperty("font-size",(16*n)+"px","important"),scale);
       const geometry=await page.evaluate(()=>{const h=document.querySelector("#faroSharedConsole"),r=h.shadowRoot,hero=r.querySelector(".hero"),rail=r.querySelector(".days"),hours=r.querySelector(".hero>.hours"),box=e=>e.getBoundingClientRect().toJSON();return {mobileDecision:matchMedia("(max-width: 38rem)").matches,viewport:innerWidth,doc:document.documentElement.scrollWidth,host:box(h),hero:box(hero),days:box(rail),hours:box(hours),heroOverflow:hero.scrollWidth-hero.clientWidth,hourOverflow:hours.scrollWidth-hours.clientWidth,dayCount:rail.children.length,visibleRetired:[...document.querySelectorAll("[data-faro-ui-retired]")].filter(e=>getComputedStyle(e).display!=="none").length}});
       assert.ok(geometry.doc<=width+2,"Page overflow "+JSON.stringify({engine,region,theme,width,scale,geometry}));
       assert.ok(geometry.host.left>=-2&&geometry.host.right<=width+2&&geometry.hero.width>=geometry.host.width*.98,"Console not fitted");
       assert.ok((geometry.mobileDecision?geometry.hero.bottom<=geometry.days.top+2:geometry.days.bottom<=geometry.hero.top+2)&&geometry.hours.top>geometry.hero.top&&geometry.hours.bottom<=geometry.hero.bottom+2,"Decision before weekly rail on mobile, after it on desktop; hours inside");
       assert.ok(geometry.heroOverflow<=2&&geometry.hourOverflow<=2,"Internal overflow");
       assert.equal(geometry.dayCount,7);assert.equal(geometry.visibleRetired,0);
       const tideGeometry=await page.evaluate(()=>{const r=document.querySelector("#faroSharedConsole").shadowRoot,local=r.querySelector(".local-read"),tide=r.querySelector(".tide"),svg=tide?.querySelector("svg"),conditions=local.querySelector(".conditions"),tools=local.querySelector(".local-tools");if(!svg||!conditions||!tools)return null;const box=e=>e.getBoundingClientRect().toJSON(),m=svg.getScreenCTM(),painted=360*Math.hypot(m.a,m.b);return {host:r.host.clientWidth,threshold:58*parseFloat(getComputedStyle(document.documentElement).fontSize),tide:box(tide),chart:box(svg),conditions:box(conditions),tools:box(tools),painted,local:box(local),columns:getComputedStyle(local).gridTemplateColumns,overflow:tide.scrollWidth-tide.clientWidth}});
       if(tideGeometry){const g=tideGeometry;assert.ok(g.painted>=g.chart.width*.94,"Tide chart must fill its actual plot width, not letterbox: "+JSON.stringify(g));assert.ok(g.overflow<=2,"Tide internal overflow");if(g.host>=g.threshold+2){assert.ok(g.tide.left>=g.conditions.right-2&&Math.abs(g.tide.top-g.conditions.top)<4&&g.tools.left<g.tide.left,"Desktop tide and conditions must form a balanced two-column instrument: "+JSON.stringify(g))}else if(g.host<g.threshold-2){assert.ok(g.conditions.bottom<=g.tide.top+2&&g.tide.bottom<=g.tools.top+2,"Mobile reading order: "+JSON.stringify(g))}}

       const library=await page.evaluate(()=>{const root=document.querySelector(".faro-info-library");return {groups:[...root.querySelectorAll("[data-info-group]")].map(x=>x.dataset.infoGroup),rows:root.querySelectorAll(".faro-info-row").length,sourceLinks:root.querySelectorAll("#forecastSources .faro-provider-list a").length,overflow:root.scrollWidth-root.clientWidth}});
       assert.deepEqual(library.groups,["session","spot","science"]);assert.ok(library.rows>=6&&library.sourceLinks===2&&library.overflow<=2,"Shared information library and source provenance fit the viewport");
       const hierarchy=await page.evaluate(()=>{const r=document.querySelector("#faroSharedConsole").shadowRoot,h=r.querySelector(".hero"),w=h.querySelector(".window"),s=h.querySelector(".scoreline strong");return {timeSize:parseFloat(getComputedStyle(w).fontSize),scoreSize:parseFloat(getComputedStyle(s).fontSize),timeFirst:!!(w.compareDocumentPosition(s)&Node.DOCUMENT_POSITION_FOLLOWING),prepInHero:!!h.querySelector(".prep"),actionsInHero:!!h.querySelector(".actions"),metricsInHero:!!h.querySelector(".metrics"),hasConditions:!!r.querySelector(".conditions .metrics"),excludedCollapsed:!h.querySelector(".excluded")?.open,visibleUnavailable:h.querySelectorAll(":scope>.hours button:disabled").length,hasPrep:!!r.querySelector(".local-read .kit"),hasActions:!!r.querySelector(".local-read .actions")};});
       assert.ok(hierarchy.timeFirst&&hierarchy.timeSize>hierarchy.scoreSize,"Window must precede and visually outweigh the numerical score");
       assert.ok(!hierarchy.prepInHero&&!hierarchy.actionsInHero&&!hierarchy.metricsInHero&&hierarchy.hasConditions&&hierarchy.hasActions,"Secondary data and tools are outside the hero");
       assert.ok(hierarchy.excludedCollapsed&&hierarchy.visibleUnavailable===0,"Unavailable windows cannot compete with actionable windows");
       const visual=await page.evaluate(()=>{const r=document.querySelector("#faroSharedConsole").shadowRoot,day=r.querySelector(".days button[data-scored]"),mark=r.querySelector(".beacon svg"),read=r.querySelector(".hero .read"),update=r.querySelector(".update");return {scoreBg:day?getComputedStyle(day.querySelector("strong")).backgroundColor:null,bar:day?getComputedStyle(day,"::after").backgroundColor:null,score:day?getComputedStyle(day.querySelector("strong")).color:null,mark:!!mark,core:!!r.querySelector(".beacon .pulse"),beam:!!r.querySelector(".beacon .beam"),dock:update.parentElement.classList.contains("context"),read:!!read,reduced:mark?getComputedStyle(mark).animationName:null}});
       assert.ok(visual.mark&&visual.core&&visual.beam&&visual.dock&&visual.read,"Visual identity missing");assert.equal(visual.reduced,"none","Reduced motion respected");
       const optics=await page.evaluate(()=>{const b=document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".beacon"),m=getComputedStyle(b.querySelector("svg"));return {filter:m.filter,opacity:Number(m.opacity),halo:getComputedStyle(b,"::after").filter,core:getComputedStyle(b.querySelector(".pulse")).filter,markRatio:parseFloat(m.width)/parseFloat(getComputedStyle(b).width)}});
       assert.match(optics.filter,/^blur\(/,"Submerged logo uses static Gaussian blur, not a sharp icon or drop-shadow");assert.ok(optics.opacity>=.4&&optics.opacity<=.65,"Submerged logo retains translucent still frame");assert.ok(optics.markRatio>=.54&&optics.markRatio<=.61,"FARO mark retains brand presence relative to the halo");assert.match(optics.halo,/^blur\(/);assert.match(optics.core,/^blur\(/);assert.equal(visual.scoreBg,"rgba(0, 0, 0, 0)","Day scores must not be detached pills");assert.equal(visual.bar,visual.score,"Day bar uses the canonical score pigment");
       if(scale===1&&[375,1366,1920].includes(width))await page.screenshot({path:out+"/"+engine+"-"+region+"-"+theme+"-"+width+"-shared.png",fullPage:true});
      }
     }
     await page.setViewportSize({width:375,height:812});await page.evaluate(()=>document.documentElement.style.removeProperty("font-size"));
     const tools=consoleHost.locator(".week-tools");await tools.waitFor({state:"visible"});
     const forward=consoleHost.locator('[data-key="next-day"]'),back=consoleHost.locator('[data-key="prev-day"]');
     // A previous resize or font-scale test may leave the rail at the end.
     // Test the actual enabled direction first, then verify both directions.
     await consoleHost.locator(".days").evaluate(el=>{el.scrollLeft=0;el.dispatchEvent(new Event("scroll"))});await page.waitForFunction(()=>!document.querySelector("#faroSharedConsole").shadowRoot.querySelector('[data-key="next-day"]').disabled);
     const beforeScroll=await consoleHost.locator(".days").evaluate(el=>el.scrollLeft);
     await forward.click();
     await page.waitForFunction(before=>document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".days").scrollLeft>before+.5,beforeScroll);
     assert.ok(await consoleHost.locator(".days").evaluate(el=>el.scrollLeft)>beforeScroll,"Day navigation is usable without a swipe");
     const afterScroll=await consoleHost.locator(".days").evaluate(el=>el.scrollLeft);await back.click();await page.waitForFunction(after=>document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".days").scrollLeft<after-.5,afterScroll);
     if(region==="cl"){
      assert.equal(await page.locator("#dailyOverview").isVisible(),false,"Duplicate daily overview retired");
      assert.equal(await page.locator("#faroHourlyPreview").isVisible(),false,"Duplicate selected-window card retired");
      assert.ok(await consoleHost.locator(".local-read .interpretation").count(),"Unique local interpretation retained");
      await consoleHost.locator('[data-key="explore"]').click();
      assert.equal(await page.locator("#coastMapExpand").evaluate(el=>el.open),true,"Hero map action opens the actual disclosure");
      await consoleHost.locator('[data-key="details"]').click();
      assert.equal(await page.locator("#sessionDetailExpand").evaluate(el=>el.open),true,"Preparation action opens actual session kit");
      await consoleHost.locator('[data-key="dna"]').click();
      assert.equal(await page.locator("#spotInsightExpand").evaluate(el=>el.open),true,"Spot DNA remains reachable");
     }
     await page.setViewportSize({width:1366,height:1000});await page.evaluate(()=>document.documentElement.style.removeProperty("font-size"));
     await page.emulateMedia({reducedMotion:"no-preference"});await page.evaluate(()=>{window.faroBeaconBefore=document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".beacon svg")});
     await consoleHost.locator(".days button").nth(1).click();assert.equal(await consoleHost.locator(".days button").nth(1).getAttribute("aria-pressed"),"true");
     assert.ok(await page.evaluate(()=>{const r=document.querySelector("#faroSharedConsole").shadowRoot,b=r.querySelector(".beacon"),mark=b.querySelector("svg");return mark===window.faroBeaconBefore&&[getComputedStyle(b,"::before"),getComputedStyle(b,"::after"),getComputedStyle(b.querySelector(".pulse")),getComputedStyle(b.querySelector(".beam")),getComputedStyle(mark)].every(s=>s.animationDuration==="5.4s"&&s.animationName!=="none")}),"Five animated layers survive selection without resetting the beacon");
     await page.setViewportSize({width:390,height:844});
     const next=consoleHost.locator(".hero>.hours button:not(:disabled):not([aria-pressed=\"true\"])").first();
     const nextKey=await next.getAttribute("data-key"),selected=consoleHost.locator(`[data-key="${nextKey}"]`);await selected.scrollIntoViewIfNeeded();
     const scrollBefore=await page.evaluate(()=>({y:scrollY,hero:document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".hero").getBoundingClientRect().top}));
     await selected.click();await page.waitForTimeout(150);assert.equal(await selected.getAttribute("aria-pressed"),"true");
     const scrollAfter=await page.evaluate(()=>({y:scrollY,hero:document.querySelector("#faroSharedConsole").shadowRoot.querySelector(".hero").getBoundingClientRect().top}));assert.ok(Math.abs(scrollAfter.hero-scrollBefore.hero)<16&&Math.abs(scrollAfter.y-scrollBefore.y)<32,"Selecting a forecast hour must not jump down the page: "+JSON.stringify({scrollBefore,scrollAfter}));
     assert.equal(await getScore(),await selected.locator("strong").textContent(),"Hero and selected window use same score");
     const tide=consoleHost.locator(".tide-chart svg");await tide.waitFor({state:"visible",timeout:10000});
     assert.equal(await consoleHost.locator(".tide-picker").count(),0,"No redundant visible tide slider");
     await tide.scrollIntoViewIfNeeded();const box=await tide.boundingBox();assert.ok(box&&box.width>0,"Interactive tide curve visible");
     const coords=await tide.evaluate(svg=>{const at=h=>{const p=svg.createSVGPoint();p.x=34+h/24*314;p.y=58;const v=p.matrixTransform(svg.getScreenCTM());return {x:v.x,y:v.y}};return [at(6),at(17)]});
     await page.mouse.move(coords[0].x,coords[0].y);await page.mouse.down();await page.mouse.move(coords[1].x,coords[1].y,{steps:12});
     const dragged=Number(await tide.getAttribute("aria-valuenow"));await page.mouse.up();assert.equal(dragged,17,"Graph follows drag before release");
     await tide.focus();await page.keyboard.press("ArrowLeft");assert.equal(Number(await tide.getAttribute("aria-valuenow")),dragged-1,"Keyboard changes graph hour");
     const more=consoleHost.locator(".tide-more");assert.equal(await more.evaluate(el=>el.open),false,"Tide details collapsed by default");assert.equal(await consoleHost.locator(".tide-event").first().isVisible(),false,"Extra tide data does not occupy default view");await more.locator("summary").first().click();assert.equal(await more.evaluate(el=>el.open),true);
     await consoleHost.locator(".tide-event").first().click();assert.equal(await consoleHost.locator(".tide-event").first().getAttribute("aria-pressed"),"true","Turning point selects exact hour");await more.locator("summary").first().click();
     const select=consoleHost.locator("select");const options=await select.locator("option").allTextContents();assert.ok(options.length>1);
     await select.selectOption({index:1});await page.waitForFunction(()=>document.querySelector("#faroSharedConsole")?.shadowRoot?.querySelectorAll(".days button").length===7);
     assert.equal(await select.locator("option:checked").textContent(),options[1]);
     assert.ok((await consoleHost.locator(".location").textContent()).length>0);
     await page.locator("#languageToggle").click();await page.waitForFunction(()=>document.querySelector("#faroSharedConsole")?.shadowRoot?.querySelector(".layout")?.lang==="en");
     assert.equal(scriptErrors.length,0,"Page errors "+JSON.stringify(scriptErrors));
     console.log("PASS shared console",engine,region,theme,"7 widths x 3 font scales and interaction");
    }catch(e){errors.push({engine,region,theme,error:String(e),scriptErrors});console.error("FAIL shared console",engine,region,theme,String(e));await page.screenshot({path:out+"/"+engine+"-"+region+"-"+theme+"-shared-failure.png",fullPage:true}).catch(()=>{})}
    finally{await ctx.close()}
   }
  }
 }finally{await browser.close()}
}
assert.deepEqual(errors,[],"Shared production-entry responsive and interaction QA failed");
