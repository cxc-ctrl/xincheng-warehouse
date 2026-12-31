const assert=require('node:assert/strict'),path=require('node:path'),{build}=require('esbuild');
const bundled=path.join(require('node:os').homedir(),'.cache','codex-runtimes','codex-primary-runtime','dependencies','node','node_modules','playwright');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||(require('node:fs').existsSync(bundled)?bundled:'playwright'));
(async()=>{
 const root=path.resolve(__dirname,'..');
 const r=await build({stdin:{contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import OrderReview from './app/order-review';
 import {ClosedBatch} from './app/closed-review';
 const base={shop:'demo',quantity:1,status:'已关闭',shipped_qty:1,review:1,order_time:Date.now()-10000,order_id:'demo',spec:'贴纸',code:'A',key:'a',fulfillment_mode:'print'};
 const stock={...base,key:'b',code:'B',fulfillment_mode:'stock',deducted_qty:1};
 const app=createRoot(document.getElementById('root'));
 window.saves=[];
 const save=async b=>{window.saves.push(b);return true};
 window.show=mode=>app.render(mode==='batch'?<ClosedBatch rows={[base,stock]} parts={[]} busy={false} onAction={save}/>:<OrderReview key={mode} order={mode==='print'?base:stock} products={[{code:'B',name:'现货',unit:'份',stock_mode:'direct'}]} rules={[]} stocks={[]} returns={mode==='prior'?[{order_key:'b',kind:'product',code:'B',quantity:1,at:123}]:[]} busy={false} focusPrintCost={true} onAction={save}/>);
 window.show('print');`,resolveDir:root,loader:'tsx'},bundle:true,write:false,loader:{'.css':'empty'},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined),headless:true});
 try{
  const p=await browser.newPage();p.setDefaultTimeout(4500);
  p.on('pageerror',e=>console.error(e.message));p.on('dialog',d=>d.accept());
  await p.setContent('<div id="root"></div>');await p.addScriptTag({content:r.outputFiles[0].text});
  const save=p.getByRole('button',{name:'确认核对结果'});
  await save.waitFor();assert(await save.isDisabled());
  await p.getByRole('radio',{name:/已打印、未发货/}).check();
  await save.click();assert.equal(await p.evaluate(()=>window.saves[0].outcome),'printed');
  await p.evaluate(()=>window.show('stock'));
  await p.getByText('现货',{exact:true}).waitFor();
  assert(await p.getByRole('radio',{name:/已打印、未发货/}).isDisabled());
  await p.getByRole('radio',{name:/已发货、收到退货/}).check();assert(await save.isDisabled());
  await p.getByRole('spinbutton').fill('1');await save.click();
  assert.equal(await p.evaluate(()=>window.saves[1].items[0].quantity),1);
  await p.evaluate(()=>window.show('prior'));
  await p.getByRole('button',{name:'按已有退货记录完成核实'}).click();
  assert.equal(await p.evaluate(()=>window.saves[2].outcome),'returned');
  assert(await p.evaluate(()=>window.saves[2].priorReturns&&!window.saves[2].items));
  await p.evaluate(()=>window.show('batch'));
  await p.locator('summary').click();
  for(const c of await p.getByRole('checkbox').all())await c.check();
  await p.getByRole('combobox').selectOption('printed');
  const batch=p.getByRole('button',{name:'确认处理 2 条'});assert(await batch.isDisabled());
  await p.getByRole('combobox').selectOption('unmade');await batch.click();
  assert.equal(await p.evaluate(()=>window.saves[3].lines.length),2);
  console.log('PASS closed review UI: print precedence, explicit selection, optional note, quantity, batch');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
