import {existsSync,statSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {isAbsolute} from 'node:path';
import {parseArgs} from 'node:util';
import {SQLiteD1} from './d1-sqlite.mjs';

const {values}=parseArgs({options:{db:{type:'string'},scope:{type:'string'},apply:{type:'boolean'}}});
if(!values.db||!isAbsolute(values.db)||!existsSync(values.db)||!statSync(values.db).isFile()||!values.scope?.trim()){
 throw Error('用法：node server/reconcile-stock-shortages.mjs --db <数据库绝对路径> --scope <仓库账号> [--apply]');
}

// The application resolves extensionless local TypeScript imports at build time.
const resolveHook=registerHooks({resolve(specifier,context,next){
 if(specifier.startsWith('.')&&context.parentURL&&specifier.split('/').at(-1)?.includes('.')===false){
  const target=new URL(`${specifier}.ts`,context.parentURL);
  if(existsSync(target))return next(target.href,context);
 }
 return next(specifier,context);
}});
const {readHistoricalShortages,reconcileHistoricalShortage}=await import('../lib/historical-stock-shortages.ts');
resolveHook.deregister();

const db=new SQLiteD1(values.db);
const recovery={prepare:query=>db.prepare(query),async batch(statements){
 db.sql.exec('SAVEPOINT historical_stock_recovery');
 let committed=false;
 try{
  const results=statements.map(statement=>statement.execute());
  if(values.apply){db.sql.exec('RELEASE historical_stock_recovery');committed=true;}
  return results;
 }finally{
  if(!committed)db.sql.exec('ROLLBACK TO historical_stock_recovery; RELEASE historical_stock_recovery');
 }
}};
try{
 const orders=await readHistoricalShortages(db,values.scope);
 let eligible=0,protectedByCount=0;
 for(const order of orders){
  const result=await reconcileHistoricalShortage(recovery,values.scope,order);
  if(result==='deducted')eligible++;
  if(result==='counted')protectedByCount++;
 }
 console.log(JSON.stringify({mode:values.apply?'apply':'preview',candidates:orders.length,eligible,protectedByCount,
  needsReview:orders.length-eligible-protectedByCount}));
}finally{
 db.close();
}
