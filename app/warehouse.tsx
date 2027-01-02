"use client";
import {unpackWarehouse} from '../lib/warehouse-transport';
import {manualStockCost} from '../lib/manual-stock-cost';
import InventoryEntry from './inventory-entry';
import {ignoredOrderCode,DEFAULT_IGNORE_RULES,type ImportIgnoreRule} from "../lib/order-scope";
import ImportIgnoreRules from "./import-ignore-rules";
import dynamic from "next/dynamic";
import StockAlerts from "./stock-alerts";
import type {StockAlertSnapshot,StockAlert} from "../lib/stock-alerts";
import OrderSourcePreview from './order-source-preview';
import {sourceDetails,sourceNeedsReview,sourceReviewText,mapSourceShops,crossSourceDuplicates,type SourceShopMapping} from '../lib/order-sources';
import RetainedView from "./retained-view";
import {ViewCache} from "../lib/view-cache";
import WarehouseDashboard from "./warehouse-dashboard";
import type {DashboardSummary} from "../lib/warehouse-views";
import {parseOrdersInWorker} from '../lib/order-parser-client';
import {markSharedOrderRemarks,nextImportChunk} from '../lib/import-limits';

import "./erp-import.css";
import WorkOrderExclusions from "./work-order-exclusions";
import ImportConflicts from "./import-conflicts";
import {needsReplacementReview} from '../lib/replacement-review';
import OrderConflictNotice from "./order-conflict-notice";
import {describeOrderConflict} from "../lib/order-conflict-review";
import type {WorkOrderExclusion} from "../lib/work-order-exclusions";
import ProductImages from "./product-images";
const preloadShopConfig=()=>import("./shop-config");
const ShopConfig=dynamic(preloadShopConfig);
import {EMPTY_SHOPS,unknownShops,type ShopData} from "../lib/shops";
import {mergeAssociationRefresh,type AssociationRefresh} from "../lib/association-refresh";
import {mergeOrderRefresh,type OrderRefresh} from "../lib/order-refresh";
const Printing=dynamic(()=>import("./printing"));
const DigitRules=dynamic(()=>import("./digit-rules"));
import {EMPTY_PRINT,printGroup,type PrintData} from '../lib/printing';
const FreightReconciliation=dynamic(()=>import("./freight-reconciliation"));
import {EMPTY_FREIGHT,type FreightData} from '../lib/freight-reconciliation';
import OrderIssue from "./order-issue";
import {digitOrderIssue,needsDigitShipmentReview} from "../lib/order-issues";
import "./order-issue.css";
import {ClosedBatch} from './closed-review';
import {isClosedReview,outcomes} from '../lib/closed-review';
import OrderReviewFilters from "./order-review-filters";
import {MAIN_ORDER_FILTERS,EXTRA_ORDER_FILTERS,DEFAULT_ORDER_FILTERS,indexOrderFilters,filterReviewOrders,missingOrderSku,type OrderFilter} from "../lib/order-review-filters";
import {digitSignature,fulfillmentPlan,colorRules,type DigitVariant,type DigitFulfillment} from '../lib/digit-colors';
import { useEffect, useMemo, useRef, useState } from "react";
import { ShoppingCart, Boxes, LayoutDashboard, ClipboardCheck, PackagePlus, ArrowDownToLine, ChartNoAxesCombined, History, Search, Plus, ArrowRight, X, Check, AlertCircle, Upload, Download, ChevronLeft, ChevronRight, LoaderCircle, Box, PackageCheck, CircleHelp, RefreshCw, SlidersHorizontal } from "lucide-react";
import { warehouseCatalog, isPrintOnly, stockUnit, formatUnits, chinaTime, date, isValid, localDateTime, money, number, recipeStock, stockReadiness, time, inventoryLedger, inventoryExportRows, type InventoryRow, type Product, type OrderLine, type PhysicalStock, type StockRule, type OrderStock } from "../lib/model";
import { parseOrders } from "../lib/xlsx";
import { clientId } from "../lib/client-id";
const StockSetup=dynamic(()=>import("./stock-setup"));
import {InventoryStockManager,ArchivedInventoryStocks,type StockManagerTarget} from "./inventory-stock-manager";
const ProductForm=dynamic(()=>import("./product-form"));
import SkuRuleEditor from "./sku-rule-editor";
import InventoryConfirm from "./inventory-confirm";
const Purchasing=dynamic(()=>import("./purchasing"));
import InventoryRevoke from "./inventory-revoke";
const OrderReview=dynamic(()=>import("./order-review"));
import {cutoffTime,importDecision,type OrderConflict,type OrderReturn} from "../lib/order-policy";
import {isRecipeStockCountConfirmed} from '../lib/recipe-stock-count';
import {isSpecificOrderSkuSpec,normalizeOrderSkuSpec} from '../lib/order-sku-mismatch';
import {StockLossForm,StockLossRecords} from './stock-loss';
import InventoryLedger from "./inventory-ledger";
import UncountedInventory from "./uncounted-inventory";
const MovementHistoryPanel=dynamic(()=>import("./movement-history"));
import MixedInventoryEditor from "./mixed-inventory-editor";
import {mixedInventoryProducts} from "../lib/mixed-inventory";
import InventoryAssociation from "./inventory-association";
import InventoryStocktake from "./inventory-stocktake";
const CatalogImport=dynamic(()=>import("./catalog-import"));
import InventoryGrouping from "./inventory-grouping";
import DuplicateStockPreview from "./duplicate-stock-preview";
import {groupToken,type InventoryGroup} from "../lib/inventory-grouping";
import {type ReportTab} from "./product-report";
const BusinessAnalysis=dynamic(()=>import("./business-analysis"));
import {DEFAULT_ANALYTICS,type AnalyticsData} from "../lib/business-analysis";
import {mergeProductRefresh,type ProductRefresh} from "../lib/product-refresh";
import {type CostSettings} from '../lib/fulfillment';
import {type StockCostDraft} from './stock-cost-fields';
type View="receiving"|"ignoreRules"|"stockAlerts"|"shops"|"digitRules"|"purchasing"|"printing"|"freightCheck"|"dashboard"|"products"|"import"|"analysis"|"history"|"paper";
type Data={omitted?:{all:number;valid:number;print:number};importIgnoreRules:ImportIgnoreRule[];stockAlerts?:StockAlertSnapshot;workOrderExclusions:WorkOrderExclusion[]}&ShopData&CostSettings&AnalyticsData&FreightData&PrintData&{digitVariants:DigitVariant[];digitFulfillments:DigitFulfillment[];conflicts:OrderConflict[];returns:OrderReturn[];products:Product[];physical:PhysicalStock[];rules:StockRule[];orderStocks:OrderStock[];orders:OrderLine[];movements:{id:string;code:string;kind?:string;unit?:string;type:string;delta:number;note:string;at:number}[];batches:{id:string;filename:string;created_at:number;total:number;valid:number;complete:number;test_mode?:number}[];importTestMode:boolean;user:string};
type Parsed=Awaited<ReturnType<typeof parseOrders>> & {filename:string;batch:string;next:number;ignoredRows?:number;sourceLines?:OrderLine[]};
const tabs=[{id:"dashboard",label:"工作台",icon:LayoutDashboard},{id:"analysis",label:"经营分析",icon:ChartNoAxesCombined},{id:"import",label:"订单核对",icon:ClipboardCheck},{id:"ignoreRules",label:"导入忽略规则",icon:SlidersHorizontal},{id:"printing",label:"数码打印",icon:ClipboardCheck},{id:"freightCheck",label:"快递核验",icon:PackageCheck},{id:"products",label:"库存管理",icon:Boxes},{id:"receiving",label:"出入库管理",icon:ArrowDownToLine},{id:"purchasing",label:"采购管理",icon:ShoppingCart},{id:"history",label:"库存流水",icon:History},{id:"paper",label:"产品销售规则",icon:SlidersHorizontal},{id:"shops",label:"店铺配置",icon:SlidersHorizontal}] as const;
const empty:Data={importIgnoreRules:DEFAULT_IGNORE_RULES,workOrderExclusions:[],...EMPTY_SHOPS,...EMPTY_PRINT,...EMPTY_FREIGHT,digitVariants:[],digitFulfillments:[],analyticsSettings:DEFAULT_ANALYTICS,productLifecycle:[],inventoryReceipts:[],materials:[],freightTemplates:[],weightProfiles:[],conflicts:[],returns:[],products:[],physical:[],rules:[],orderStocks:[],orders:[],movements:[],batches:[],importTestMode:false,user:""};
const descriptions:Record<View,string>={receiving:"登记退货、采购和其他入库，办理手动出库并查看出入库记录。",ignoreRules:"按商品编码或编码前缀忽略ERP明细，管理暂不纳入仓库的商品。",stockAlerts:"按实物处理库存核对与采购；已有待入库采购单独显示。",shops:"配置团队和供货加价，处理未归属店铺及缺少店铺的订单。",digitRules:"数字贴专用：识别买家与卖家备注，维护备货范围和缺货处理。",purchasing:"库存告急时登记采购，到货后确认入库；按月查看采购金额。",printing:"确认打印后，核算用纸与实际成本；生产由前端打印部门负责。",freightCheck:"导入公司快递账单，按运单匹配现货订单，核验实际费用。",dashboard:"从第一次盘点开始，让每一次库存变化都有据可查。",products:"查看库存、盘点、登记采购和新增销售SKU。采购到货后统一确认入库。",paper:"按实物单位管理库存，同款包装一页关联，数字贴可使用多版面规则。",import:"集中处理颜色、数量、库存关联及发货时间等需要人工确认的订单。",analysis:"把销量、成本和库存放在一起，找到下一步行动。",history:"盘点、入库、订单扣减与人工调整，逐笔保留。"};
async function api(body:Record<string,unknown>){const payload={...body,request_id:body.request_id??clientId()};let response:Response;try{response=await fetch("/xcWarehouse/api/warehouse",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});}catch{response=await fetch("/xcWarehouse/api/warehouse",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});}const r=await response.json() as {ok?:boolean;error?:string;productRefresh?:ProductRefresh;shopData?:ShopData;shopOrderRefresh?:OrderRefresh[];associationRefresh?:AssociationRefresh;deletedCode?:string;orderRefresh?:OrderRefresh;printingSettings?:PrintData};if(!response.ok)throw new Error(r.error??"操作失败");return r;}
function download(name:string,text:string,type="text/csv;charset=utf-8"){const u=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
function csvCell(v:unknown){let s=String(v??"");if(/^[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
function Badge({children,tone="neutral"}:{children:React.ReactNode;tone?:string}){return <span className={"badge "+tone}>{children}</span>;}
function Empty({title,detail,action}:{title:string;detail:string;action?:React.ReactNode}){return <div className="empty"><Box size={30}/><h3>{title}</h3><p>{detail}</p>{action}</div>;}
function Modal({title,children,close,className=""}:{title:string;children:React.ReactNode;close:()=>void;className?:string}){
 const ref=useRef<HTMLDivElement>(null),closing=useRef(close),previousFocus=useRef<HTMLElement|null>(typeof document==='undefined'?null:document.activeElement as HTMLElement);
 closing.current=close;
 // Focus belongs to the dialog lifetime, not to parent updates such as toast dismissal.
 useEffect(()=>{const previous=previousFocus.current;if(!ref.current?.contains(document.activeElement))ref.current?.querySelector<HTMLElement>('input:not(:disabled),button:not(:disabled)')?.focus();
  function key(e:KeyboardEvent){if(e.key==='Escape')closing.current();if(e.key==='Tab'){const a=Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]')??[]);if(!a.length)return;if(e.shiftKey&&document.activeElement===a[0]){e.preventDefault();a.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===a.at(-1)){e.preventDefault();a[0].focus();}}}
  document.addEventListener('keydown',key);return()=>{document.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus();};
 },[]);
 return <div className="modal-backdrop"><div className={'modal '+className} role="dialog" aria-modal="true" aria-label={title} ref={ref}><div className="modal-heading"><h2>{title}</h2><button type="button" className="icon-btn" aria-label="关闭" onClick={close}><X size={20}/></button></div>{children}</div></div>;
}
export default function Warehouse(){
 const [lossRow,setLossRow]=useState<InventoryRow|null>(null),[lossRecords,setLossRecords]=useState(false);
 const [view,setView]=useState<View>("dashboard"),[data,setRawData]=useState<Data>(empty),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[toast,setToast]=useState(""),[search,setSearch]=useState(""),[category,setCategory]=useState("全部品类"),[filter,setFilter]=useState("全部状态"),[page,setPage]=useState(1),[edits,setEdits]=useState<Record<string,string>>({}),[parsed,setParsed]=useState<Parsed|null>(null),[progress,setProgress]=useState(0),[importStage,setImportStage]=useState(""),[product,setProduct]=useState<Partial<Product>|null>(null),[newProduct,setNewProduct]=useState(false),[adjust,setAdjust]=useState<Product|null>(null),[orderFilters,setOrderFilters]=useState<OrderFilter[]>(()=>[...DEFAULT_ORDER_FILTERS]);
 const [sourceConfirmed,setSourceConfirmed]=useState(false);
 const [importOpen,setImportOpen]=useState(false),[importSuccess,setImportSuccess]=useState("");
 const [dashboard,setDashboard]=useState<DashboardSummary|null>(null);
 const viewCache=useRef(new ViewCache<View|'all',{data:Data;dashboard?:DashboardSummary}>());
 const activeTarget=useRef<View|'all'>('dashboard');
 const salesRulesTab=useRef<'paper'|'digitRules'>('paper');
 const fullHistory=useRef(false);
 const detailFlight=useRef<{key:string;started:number;request:Promise<Response>}|null>(null);
 const [recovery,setRecovery]=useState('');
 const inFlight=useRef(new Map<string,Promise<void>>());
 const [refreshing,setRefreshing]=useState(false),[updatedAt,setUpdatedAt]=useState(0);
 const dirtyViews=useRef(new Set<View>());
 const autoRefresh=useRef<()=>void>(()=>{});
 function setData(next:React.SetStateAction<Data>){const target=activeTarget.current;setRawData(current=>{const value=typeof next==='function'?next(current):next;const old=viewCache.current.get(target);if(old)viewCache.current.patch(target,{...old.value,data:value});return value;});}
 async function mutate(body:Record<string,unknown>){detailFlight.current=null;viewCache.current.invalidate();inFlight.current.clear();try{const result=await api(body);dirtyViews.current.delete(view);return result;}finally{viewCache.current.invalidate();inFlight.current.clear();setRefreshing(false);}}
 const [loadFailed,setLoadFailed]=useState(false);
 const fileRef=useRef<HTMLInputElement>(null);
 const actionLock=useRef(false);
 const [unknownSearch,setUnknownSearch]=useState(""),[unknownPage,setUnknownPage]=useState(1),[orderSearch,setOrderSearch]=useState(""),[orderPage,setOrderPage]=useState(1);
 const [stagedFocusRequest,setStagedFocusRequest]=useState(0);
 const [rulePrefill,setRulePrefill]=useState("");
 const [associating,setAssociating]=useState<Product|null>(null),[paperStartTab,setPaperStartTab]=useState<"rules"|"shared">("shared");
 const [costEdits,setCostEdits]=useState<Record<string,StockCostDraft>>({});
 const [counting,setCounting]=useState<(Pick<Product,"code"|"name"|"quantity"|"unit"|"count_at">&{kind?:InventoryRow["kind"];sales_codes?:string[]})|null>(null);
 const [receivingTab,setReceivingTab]=useState("return");
 const [inventoryView,setInventoryView]=useState<"physical"|"sales"|"stocktake"|"catalog"|"uncounted">("physical");
 const [mixedEditorCode,setMixedEditorCode]=useState("");
 const [groupingProgress,setGroupingProgress]=useState("");
 const [revoking,setRevoking]=useState<InventoryRow|null>(null);
 const [purchaseFocus,setPurchaseFocus]=useState<{kind:"physical"|"product";code:string;nonce:number}|undefined>();
 const [purchaseTarget,setPurchaseTarget]=useState<InventoryRow|null|undefined>(undefined);
 function purchase(row:InventoryRow){setError("");setPurchaseTarget(row);}
 const [stockManager,setStockManager]=useState<StockManagerTarget|null>(null);
 const [linkingStock,setLinkingStock]=useState<{code:string|null}|null>(null);
 const [reviewKey,setReviewKey]=useState<string|null>(null);
 const [analysisStart,setAnalysisStart]=useState<ReportTab>("sales");
 const [reviewDetail,setReviewDetail]=useState<{orderRefresh:OrderRefresh;importTestMode:boolean}|null>(null);
 const reviewData=useMemo(()=>{
  if(!reviewDetail||!reviewKey)return data;
  const patch=reviewDetail.orderRefresh;
  const byCode=<T extends {code:string},>(base:T[],updates:T[])=>{
   const items=new Map(base.map(x=>[x.code,x]));
   for(const x of updates)items.set(x.code,x);
   return [...items.values()];
  };
  return {...data,...patch,products:byCode(data.products,patch.products),physical:byCode(data.physical,patch.physical),importTestMode:reviewDetail.importTestMode};
 },[data,reviewKey,reviewDetail]);
 const reviewing=reviewKey?reviewData.orders.find(o=>o.key===reviewKey):undefined;
 const [openingReview,setOpeningReview]=useState<string|null>(null);
 const openingOrder=openingReview?data.orders.find(o=>o.key===openingReview):undefined;
 const reviewKeys=useMemo(()=>{const pending=new Set(data.digitFulfillments.filter(f=>f.status==='pending'&&!f.historical_counted).map(f=>f.order_key)),conflicts=new Set(data.conflicts.map(c=>c.order_key));return new Set(data.orders.filter(o=>o.review===1||o.fulfillment_mode!=='print'&&manualStockCost(o)===null||needsDigitShipmentReview(o,pending.has(o.key))||conflicts.has(o.key)||cutoffTime(o,data.products,data.physical,data.rules,data.importTestMode)!=null).map(o=>o.key));},[data.orders,data.digitFulfillments,data.conflicts,data.products,data.physical,data.rules,data.importTestMode]);
 const digitChoices=useMemo(()=>new Map(data.digitFulfillments.map(f=>[f.order_key,f])),[data.digitFulfillments]);
 const conflictReviews=useMemo(()=>{const conflicts=new Map(data.conflicts.map(c=>[c.order_key,c]));return new Map(data.orders.flatMap(o=>{const c=conflicts.get(o.key);return c?[[o.key,describeOrderConflict(o,c)] as const]:[];}));},[data.orders,data.conflicts]);
 const orderIssues=useMemo(()=>new Map(data.orders.filter(o=>isValid(o.status)&&o.fulfillment_mode!=="print").flatMap(o=>{const issue=digitOrderIssue(digitChoices.get(o.key));return issue?[[o.key,issue] as const]:[];})),[data.orders,digitChoices]);

 const smap=useMemo(()=>new Map(data.physical.map(p=>[p.code,p])),[data.physical]);
 const warehouse=useMemo(()=>warehouseCatalog(data.products,data.physical,data.rules),[data.products,data.physical,data.rules]);
 const rulesByCode=useMemo(()=>{const map=new Map<string,StockRule[]>();for(const r of data.rules){const list=map.get(r.sales_code)??[];list.push(r);map.set(r.sales_code,list);}return map;},[data.rules]);
 const displayProducts=useMemo(()=>data.products.map(p=>recipeStock(p,rulesByCode.get(p.code)??[],smap)),[data.products,rulesByCode,smap]);
 const mixedCodes=useMemo(()=>new Set(mixedInventoryProducts(warehouse.products,data.rules).map(r=>r.product.code)),[warehouse.products,data.rules]);
 const ledger=useMemo(()=>inventoryLedger(data.products,data.physical,data.rules),[data.products,data.physical,data.rules]);
 const pmap=useMemo(()=>new Map(displayProducts.map(p=>[p.code,p])),[displayProducts]);
 const setupCounts=useMemo(()=>{const states=warehouse.products.map(p=>stockReadiness(p,rulesByCode.get(p.code)??[],smap));return {link:states.filter(s=>s.label==="待关联"||s.label==="关联需修复").length,count:states.filter(s=>s.label.includes("盘点")).length};},[warehouse.products,rulesByCode,smap]);
 const paperTotals=useMemo(()=>{const m=new Map<string,Map<string,number>>();for(const s of data.orderStocks){const n=m.get(s.order_key)??new Map<string,number>(),u=s.unit||stockUnit(smap.get(s.stock_code));n.set(u,(n.get(u)??0)+s.deducted_qty);m.set(s.order_key,n);}return m;},[data.orderStocks,smap]);
 const categories=useMemo(()=>[...new Set(warehouse.products.map(p=>p.category))].sort(),[warehouse.products]);
 const filtered=useMemo(()=>displayProducts.filter(p=>!isPrintOnly(p)&&(category==="全部品类"||p.category===category)&&(!search||[p.code,p.erp_code,p.name,p.category,p.location,p.size,p.material].join(" ").toLowerCase().includes(search.toLowerCase()))&&(filter==="全部状态"||(filter==="未确认库存"&&p.quantity==null&&p.tracking_enabled!==0)||(filter==="仅统计销售"&&p.tracking_enabled===0)||(filter==="待关联"&&["待关联","关联需修复"].includes(stockReadiness(p,rulesByCode.get(p.code)??[],smap).label))||(filter==="待盘点"&&stockReadiness(p,rulesByCode.get(p.code)??[],smap).label.includes("盘点"))||(filter==="已启用扣减"&&stockReadiness(p,rulesByCode.get(p.code)??[],smap).ready)||(filter==="库存预警"&&p.quantity!=null&&p.quantity<=p.minimum))),[displayProducts,category,search,filter,rulesByCode,smap]);
 const pageSize=20,pages=Math.max(1,Math.ceil(filtered.length/pageSize)),shown=filtered.slice((Math.min(page,pages)-1)*pageSize,Math.min(page,pages)*pageSize);
 const unknown=useMemo(()=>{const m=new Map<string,{code:string;title:string;spec:string;qty:number;rows:number}>();for(const o of data.orders.filter(o=>isValid(o.status)&&o.fulfillment_mode!=="print"&&!pmap.has(o.code)&&manualStockCost(o)==null)){const k=o.code||"未填编码:"+o.title+o.spec;const x=m.get(k)??{code:o.code,title:o.title,spec:o.spec,qty:0,rows:0};x.qty+=o.quantity;x.rows++;m.set(k,x);}return [...m.values()];},[data.orders,pmap]);
 const preview=useMemo(()=>{if(!parsed)return null;const prior=new Map(data.orders.map(o=>[o.key,o]));const priorPaper=new Map(data.orderStocks.map(s=>[JSON.stringify([s.order_key,s.stock_code]),s.deducted_qty]));const printOrders=new Set(data.printJobs.map(j=>JSON.stringify([j.shop,j.order_id])));const digitChoices=new Map(data.digitFulfillments.map(f=>[f.order_key,f]));const rulesBySku=new Map<string,typeof data.rules>();for(const r of data.rules){const group=rulesBySku.get(r.sales_code)??[];group.push(r);rulesBySku.set(r.sales_code,group);}const valid=parsed.lines.filter(o=>isValid(o.status)&&!ignoredOrderCode(o.code,data.importIgnoreRules));const activeNames=new Map<string,Product[]>();
 for(const product of data.products){
  const linked=(rulesBySku.get(product.code)??[]).some(rule=>smap.has(rule.stock_code)&&!smap.get(rule.stock_code)?.archived);
  if(product.tracking_enabled!==1||isPrintOnly(product)||ignoredOrderCode(product.code,data.importIgnoreRules)||product.stock_mode==='recipe'&&!linked)continue;
  const name=normalizeOrderSkuSpec(product.name);
  const candidates=activeNames.get(name)??[];
  candidates.push(product);activeNames.set(name,candidates);
 }
 const mismatches=new Set(valid.filter(order=>{
  const product=pmap.get(order.code),saved=prior.get(order.key);
  if(!product||!isSpecificOrderSkuSpec(order.spec)||saved?.shipped_qty||saved?.deducted_qty||saved?.outbound_items)return false;
  const spec=normalizeOrderSkuSpec(order.spec),candidates=activeNames.get(spec);
  return normalizeOrderSkuSpec(product.name)!==spec&&candidates?.length===1&&candidates[0].code!==order.code;
 }).map(order=>order.key));
 const unknowns=new Set(valid.filter(o=>!pmap.has(o.code)).map(o=>o.code||"未填编码:"+o.title+o.spec));let deduct=0,unCounted=0;const paperDeduct=new Map<string,number>();for(const o of valid){if(mismatches.has(o.key))continue;if(printOrders.has(JSON.stringify([o.shop,o.order_id])))continue;if(importDecision(prior.get(o.key),o)!=="apply")continue;const stockAt=o.shipped_at??prior.get(o.key)?.shipped_at??o.order_time;const p=pmap.get(o.code);if(!p||isPrintOnly(p)||p.tracking_enabled===0)continue;if(p.quantity==null)unCounted++;if(p.stock_mode==="recipe"){const oldChoice=digitChoices.get(o.key),skuRules=rulesBySku.get(o.code)??[];const plan=fulfillmentPlan({...o,title:p.name},skuRules,data.digitVariants,data.physical,undefined,data.digitConditions,data.digitRemarkRules,true);const actual:{stock_code:string;per_unit:number;quantity?:number}[]=oldChoice?(oldChoice.status==='pending'||oldChoice.signature!==digitSignature(o)?[]:prior.get(o.key)?.stock_items??[]):plan?(plan.status==='pending'?[]:plan.items.map(r=>({...r,quantity:(r.allocated_qty??o.quantity)*r.per_unit}))):skuRules;for(const r of actual){const s=smap.get(r.stock_code);if(isRecipeStockCountConfirmed(p,s,stockAt)&&(data.importTestMode||stockAt>=(p.recipe_at??Infinity)&&stockAt>(s?.count_at??Infinity)))paperDeduct.set(stockUnit(s),(paperDeduct.get(stockUnit(s))??0)+Math.max(0,(r.quantity??o.quantity*r.per_unit)-(priorPaper.get(JSON.stringify([o.key,r.stock_code]))??0)));}}else if(p.quantity!=null&&(data.importTestMode||stockAt>(p.count_at??Infinity)))deduct+=Math.max(0,o.quantity-(prior.get(o.key)?.deducted_qty??0));}return {waybills:new Set(parsed.lines.flatMap(o=>o.tracking_numbers??[])).size,valid:valid.length,invalid:parsed.lines.length-valid.length,existing:parsed.lines.filter(o=>prior.has(o.key)).length,skuMismatches:mismatches.size,unknowns:unknowns.size,deduct,paperDeduct:formatUnits(paperDeduct),unCounted,first:Math.min(...[...parsed.lines,...parsed.heldLines,...parsed.importConflicts.flatMap(g=>g.rows.map(r=>r.line))].map(o=>o.order_time)),last:Math.max(...[...parsed.lines,...parsed.heldLines,...parsed.importConflicts.flatMap(g=>g.rows.map(r=>r.line))].map(o=>o.order_time)),orders:new Set(parsed.lines.map(o=>JSON.stringify([o.shop,o.order_id]))).size};},[parsed?.lines,parsed?.heldLines,data.printJobs,data.orders,data.orderStocks,data.rules,data.digitConditions,data.digitRemarkRules,data.digitVariants,data.digitFulfillments,data.physical,data.importTestMode,pmap,smap]);
 const crossSource=useMemo(()=>parsed?crossSourceDuplicates(parsed.lines,data.orders):[],[parsed?.lines,data.orders]);
 const importUnknownCount=useMemo(()=>parsed?unknownShops(parsed.lines,data.shopConfigs).length:0,[parsed?.lines,data.shopConfigs]);
 async function load(target:View|'all'=activeTarget.current){
  const cache=viewCache.current,cached=cache.get(target);
  if(activeTarget.current===target){setLoading(!cached||target==='all');setRefreshing(!!cached&&target!=='all');setLoadFailed(false);setError('');}
  const existing=inFlight.current.get(target);if(existing)return existing;
  const ticket=cache.begin(target);
  const task=(async()=>{
   try{const r=await fetch('/xcWarehouse/api/warehouse?view='+target+'&transport=compact'+(target==='import'&&!fullHistory.current?'&queue=1':''),{cache:'no-store'}),d=unpackWarehouse(await r.json()) as Data & {dashboard?:DashboardSummary;error?:string};if(!r.ok)throw new Error(d.error||'加载失败');
    if(target!=='all'&&dirtyViews.current.has(target))return;
    const knownAlerts=cache.get('stockAlerts')?.value.data.stockAlerts;
    if(d.dashboard?.stockAlerts&&knownAlerts&&knownAlerts.asOf>d.dashboard.stockAlerts.asOf)d.dashboard={...d.dashboard,alerts:knownAlerts.rows.length,stockAlerts:knownAlerts};
    if(target==='import')detailFlight.current=null;
    const snapshot={data:{...empty,...d},dashboard:d.dashboard};
    if(!cache.commit(target,ticket,snapshot))return;
    const alerts=d.stockAlerts??d.dashboard?.stockAlerts;
    if(alerts){
     if(target==='dashboard'&&!alerts.partial&&activeTarget.current==='dashboard'&&!inFlight.current.has('stockAlerts')){
      const old=cache.get('stockAlerts');
      if(!old||!old.value.data.stockAlerts||old.value.data.stockAlerts.asOf<=alerts.asOf){const seed=cache.begin('stockAlerts');cache.commit('stockAlerts',seed,{data:{...empty,...old?.value.data,stockAlerts:alerts}},cache.get(target)!.updatedAt);}
     }else if(target==='stockAlerts'){
      const old=cache.get('dashboard');if(old?.value.dashboard){const summary={...old.value.dashboard,alerts:alerts.rows.length,stockAlerts:alerts};cache.patch('dashboard',{...old.value,dashboard:summary});setDashboard(summary);}
     }
    }
    if(activeTarget.current===target){setRawData(snapshot.data);if(d.dashboard)setDashboard(d.dashboard);setUpdatedAt(cache.get(target)!.updatedAt);}
   }catch(e){if(cache.current(target,ticket)&&activeTarget.current===target){setLoadFailed(!cached||target==='all');setError((cached?'更新失败，保留上次数据。':'')+(e instanceof Error?e.message:'加载失败'));}}
   finally{if(cache.current(target,ticket)){inFlight.current.delete(target);if(activeTarget.current===target){setLoading(false);setRefreshing(false);}}}
  })();inFlight.current.set(target,task);return task;
 }
 function showCached(target:View){const cached=viewCache.current.get(target);setLoadFailed(false);setError('');setRefreshing(false);setLoading(!cached);setUpdatedAt(cached?.updatedAt??0);setRawData(cached?.value.data??empty);if(cached?.value.dashboard)setDashboard(cached.value.dashboard);}
 function closeImport(){if(busy)return;setImportOpen(false);activeTarget.current=view;showCached(view);if(viewCache.current.needsRefresh(view))void load(view);}
 async function alertAction(row:InventoryRow,action:'count'|'links'|'purchase'){
  if(busy)return;setBusy(true);setError('');
  try{
   const previous=viewCache.current.get('stockAlerts')?.value;await load('stockAlerts');const fresh=viewCache.current.get('stockAlerts');
   if(!fresh||fresh.value===previous||fresh.stale||!fresh.value.data.physical.length&&!fresh.value.data.products.length)throw new Error('请刷新库存资料后重试');
   const d=fresh.value.data,latest=inventoryLedger(d.products,d.physical,d.rules).find(r=>r.kind===row.kind&&r.code===row.code);
   if(!latest)throw new Error('该实物已停用或不再管理库存，请刷新清单');
   if(action==='count')setCounting(latest);
   else if(action==='purchase'){const suggestion=fresh.value.data.stockAlerts?.rows.find(r=>r.kind===row.kind&&r.code===row.code)?.suggested;setPurchaseTarget({...latest,...(suggestion?{suggested:suggestion}:{})});}
   else if(row.kind==='physical')setLinkingStock({code:row.code});
   else {setNewProduct(false);setProduct(d.products.find(p=>p.code===row.code)??null);}
  }catch(e){setError(e instanceof Error?e.message:'库存资料读取失败');}finally{setBusy(false);}
 }
 function exportAlerts(rows:StockAlert[]){download('库存预警.csv','\uFEFF'+[['实物编码','商品名称','单位','当前库存','预警线','数量底线','销量预警线','参考期消耗','近7天消耗','采用日均','预计可用天数','同单位在途采购','建议补货','提醒原因','忽略状态'],...rows.map(r=>[r.code,r.name,r.unit,r.quantity??'待盘点',r.minimum,r.fixedMinimum,r.forecastMinimum,r.usage,r.recent,r.daily,r.cover??'',r.pendingQuantity,r.suggested,r.reasons.map(x=>x.text).join('；'),r.ignored?(r.ignoreUntil===0?'长期忽略':time(r.ignoreUntil!)):'正常'])].map(r=>r.map(csvCell).join(',')).join('\r\n'));}
 function prepareDetail(key:string){
  const last=detailFlight.current;
  if(last?.key===key&&performance.now()-last.started<750)return last.request;
  const request=fetch('/xcWarehouse/api/warehouse?view=reviewDetail&key='+encodeURIComponent(key),{cache:'no-store'});
  const entry={key,started:performance.now(),request};
  detailFlight.current=entry;
  const clear=()=>{if(detailFlight.current===entry)detailFlight.current=null;};
  void request.then(clear,clear);
  return request;
 }
 async function openReview(key:string){if(busy||loading)return;setBusy(true);setOpeningReview(key);setError('');try{const r=await (view==='import'?prepareDetail(key):fetch('/xcWarehouse/api/warehouse?view=order&key='+encodeURIComponent(key),{cache:'no-store'})),d=await r.json() as Data & {dashboard?:DashboardSummary;orderRefresh:OrderRefresh;error?:string};if(!r.ok)throw new Error(d.error||'订单加载失败');const {orderRefresh,...shared}=d;if(!orderRefresh.orders.some(o=>o.key===key))throw new Error('订单已变化，请刷新');if(view==='import')setReviewDetail({orderRefresh,importTestMode:d.importTestMode});else{setReviewDetail(null);setData(current=>mergeOrderRefresh({...current,...shared},orderRefresh));}setReviewKey(key);}catch(e){setError(e instanceof Error?e.message:'订单加载失败');}finally{setOpeningReview(null);setBusy(false);}}
 function openImport(){setError('');setImportOpen(true);activeTarget.current='all';void load('all');}
 async function exportCurrentInventory(){await perform(async()=>{const r=await fetch('/xcWarehouse/api/warehouse?view=inventoryExport',{cache:'no-store'}),d=await r.json() as Data & {dashboard?:DashboardSummary;orderRefresh:OrderRefresh;error?:string};if(!r.ok)throw new Error(d.error||'读取库存失败');exportInventory(inventoryLedger(d.products,d.physical,d.rules));});}
 async function exportSnapshot(){await perform(async()=>{const r=await fetch('/xcWarehouse/api/warehouse',{cache:'no-store'}),d=await r.json() as Data & {dashboard?:DashboardSummary;orderRefresh:OrderRefresh;error?:string};if(!r.ok)throw new Error(d.error||'读取快照失败');download('库存与订单快照_'+localDateTime().slice(0,10)+'.json',JSON.stringify({exported_at:Date.now(),included_history:'最近300笔库存流水、最近30次导入记录；库存和订单为当前全部记录',...d},null,2),'application/json');});}
 useEffect(()=>{void load();},[]);
 // Start once after the first successful read. Never delay rendering the queue
 // or discard unsaved edits. The server coalesces simultaneous tabs.
 const recoveryStarted=useRef(false);
 useEffect(()=>{
  if(loading||loadFailed||busy||!updatedAt||recoveryStarted.current)return;
  recoveryStarted.current=true;
  setRecovery('正在自动核算历史打印订单…');
  void api({action:'review_print_recover'}).then(response=>{
   const result=response as {summary?:string;changed?:boolean};
   setRecovery(result.summary?'本次自动核算：'+result.summary:'');
   if(result.changed){
    viewCache.current.invalidate();
    autoRefresh.current();
   }
  }).catch(()=>{
   setRecovery('自动核算未确认完成，下次打开系统会重试。');
   viewCache.current.invalidate();
   autoRefresh.current();
  });
 },[loading,loadFailed,busy,updatedAt]);
 useEffect(()=>{setPage(1);},[category,search,filter]);
 useEffect(()=>{if(toast){const t=setTimeout(()=>setToast(""),5000);return()=>clearTimeout(t);}},[toast]);
 function warmNavigation(v:View){
  if(busy||importOpen)return;
  if(v==='shops'){void preloadShopConfig().catch(()=>{});if(viewCache.current.needsRefresh(v)&&!dirtyViews.current.has(v))void load(v);}
 }
 function navigate(v:View){if(busy||importOpen)return;if(v==='paper'||v==='digitRules')salesRulesTab.current=v;if(v==='stockAlerts'&&view==='dashboard'&&dashboard?.stockAlerts&&!dashboard.stockAlerts.partial){const cache=viewCache.current,old=cache.get(v),ticket=cache.begin(v);inFlight.current.delete(v);cache.commit(v,ticket,{data:{...empty,...old?.value.data,stockAlerts:dashboard.stockAlerts}},cache.get('dashboard')?.updatedAt??Date.now());}if(v===view){if(viewCache.current.needsRefresh(v)&&!dirtyViews.current.has(v))void load(v);return;}activeTarget.current=v;setView(v);showCached(v);if(viewCache.current.needsRefresh(v)&&!dirtyViews.current.has(v))void load(v);}
 // Refresh only the visible module; drafts and open dialogs keep their current values.
 autoRefresh.current=()=>{if(document.visibilityState!=='visible'||busy||loading||importOpen||product||adjust||stockManager||linkingStock||reviewKey||revoking||counting||associating||purchaseTarget!==undefined||dirtyViews.current.has(view)||Object.keys(edits).length||Object.keys(costEdits).length||document.querySelector('[role="dialog"]'))return;if(viewCache.current.needsRefresh(view))void load(view);};
 useEffect(()=>{const run=()=>autoRefresh.current();window.addEventListener('focus',run);document.addEventListener('visibilitychange',run);const timer=setInterval(run,60000);return()=>{window.removeEventListener('focus',run);document.removeEventListener('visibilitychange',run);clearInterval(timer);};},[]);
 useEffect(()=>{if(!busy&&viewCache.current.get(view)?.stale)autoRefresh.current();},[busy,view,product,stockManager,linkingStock,reviewKey,revoking,counting,associating,purchaseTarget]);
 function markDraft(e:React.FormEvent<HTMLElement>){const element=e.target as HTMLElement;if(element.closest('[role="dialog"],.search-field,.table-toolbar,.history-toolbar,.print-toolbar,.ba-toolbar')||/搜索|筛选|每页|查询|月份|统计/.test([element.getAttribute('aria-label'),element.getAttribute('placeholder')].join(' ')))return;if(element.matches('input,textarea,select'))dirtyViews.current.add(view);}
 async function perform(fn:()=>Promise<void>){if(busy)return;setBusy(true);setError("");try{await fn();}catch(e){setError(e instanceof Error?e.message:"操作失败");}finally{setBusy(false);}}
 async function paperAction(body:Record<string,unknown>,message:string){if(busy||actionLock.current)return false;actionLock.current=true;setBusy(true);setError("");try{const result=await mutate(body);if(result.shopData){setData(current=>({...((result.shopOrderRefresh??[]).reduce((state,patch)=>mergeOrderRefresh(state,patch),current)),...result.shopData!}));}else if(result.associationRefresh)setData(current=>mergeAssociationRefresh(current,result.associationRefresh!));else if(result.orderRefresh)setData(current=>mergeOrderRefresh(current,result.orderRefresh!));else await load();setToast(message);return true;}catch(e){setError(e instanceof Error?e.message:"操作失败");return false;}finally{actionLock.current=false;setBusy(false);}}
 async function freightAction(body:Record<string,unknown>,message:string){if(busy)return false;setBusy(true);setError('');try{await mutate(body);if(body.final===true||body.action==='freight_period'||body.action==='packing_settings'){await load();setToast(message);}return true;}catch(e){setError(e instanceof Error?e.message:'快递核验保存失败');return false;}finally{setBusy(false);}}
 async function printingAction(body:Record<string,unknown>,message:string){if(busy||actionLock.current)return false;actionLock.current=true;setBusy(true);setError('');try{const result=await mutate(body);if(result.orderRefresh){setData(current=>mergeOrderRefresh(current,result.orderRefresh!));setToast(message);}else if(result.printingSettings){setData(current=>({...current,...result.printingSettings!}));if(body.action!=='print_catalog'||body.final===true)setToast(message);}else if(body.final===true||!['print_catalog','print_cost_import'].includes(String(body.action))){await load();setToast(message);}return true;}catch(e){setError(e instanceof Error?e.message:'打印资料保存失败');return false;}finally{actionLock.current=false;setBusy(false);}}


 function setupRule(code=""){const p=data.products.find(p=>p.code===code);if(p){setError("");setAssociating(p);return;}setRulePrefill("");setPaperStartTab("shared");navigate("paper");}
 async function regroupInventory(groups:InventoryGroup[]){await perform(async()=>{
  let completed=0;setGroupingProgress(`正在整理 0 / ${groups.length} 款`);
  try{for(let i=0;i<groups.length;){const batch:InventoryGroup[]=[];let links=0;while(i<groups.length&&links+groups[i].links.length<=20){links+=groups[i].links.length;batch.push(groups[i++]);}
   if(!batch.length)throw new Error("单款包装数量超过批量上限，请单独关联");
   await mutate({action:"inventory_group",groups:batch.map(g=>({prefix:g.prefix,token:groupToken(g)}))});completed+=batch.length;setGroupingProgress(`正在整理 ${completed} / ${groups.length} 款`);
  }setGroupingProgress(`已完成：${completed} 款共用库存已生成。请在下方确认每款实际总数。`);setToast(`已按款式生成 ${completed} 条库存货品。`);
  }catch(e){setGroupingProgress(`已完成 ${completed} 款；其余尚未整理。刷新后的清单可继续处理。`);throw e;}finally{await load();}
 });}
 function openNew(){const missing=unknown.find(o=>o.code&&o.code===search.trim());setError("");setNewProduct(true);setProduct({code:missing?.code??"",name:missing?.spec||missing?.title||"",category:"未分类",spec:missing?.spec??"",pack:"",unit:"份",cost:null,quantity:null,location:"",minimum:10,note:missing?"由未匹配订单补建，需核对规格并实盘确认":""});}
 function exportInventory(items:InventoryRow[]){const rows=inventoryExportRows(items);download("实物库存台账_"+localDateTime().slice(0,10)+".csv","\uFEFF"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n"));}
 function exportStock(){const rows=[["SKU编码","ERP编码","商品名称","品类","规格","尺寸","材质","包装规格","库存方式","独立成品实物库存","共用实物可售份数（不可相加）","盘点状态","每份成本","库位","库存起算时间"],...filtered.map(p=>[p.code,p.erp_code??"",p.name,p.category,p.spec,p.size??"",p.material??"",p.pack,p.stock_mode==="recipe"?"共用实物库存":"独立成品",p.stock_mode==="recipe"?"":p.quantity??"",p.stock_mode==="recipe"?p.quantity??"":"",stockReadiness(p,rulesByCode.get(p.code)??[],smap).label,p.cost??"",p.location,p.count_at?time(p.count_at):""])];download("销售SKU可售表_"+localDateTime().slice(0,10)+".csv","\uFEFF"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n"));}
 function setWarning(row:InventoryRow,ignored:boolean){void perform(async()=>{await mutate({action:"warning_preference",kind:row.kind,code:row.code,ignored});await load();setToast(ignored?"已忽略这条库存预警，可在已忽略预警中恢复。":"已恢复库存预警。");});}
 async function selectFile(file:File){await perform(async()=>{setProgress(0);setParsed(null);setSourceConfirmed(false);setImportSuccess("");try{const r=await parseOrdersInWorker(file,setImportStage);setImportStage("正在生成核对摘要…");const mappings=r.sourceShops.map(name=>data.sourceShopMappings?.find(m=>m.source==='xiaohongshu'&&m.source_shop===name)??(()=>{const shop=data.shopConfigs.find(s=>s.enabled&&s.name===name&&/^(XHS|小红书|xiaohongshu|RED)$/i.test(s.platform));return {source:'xiaohongshu',source_shop:name,platform:shop?.platform??'XHS',shop:shop?.code??'XHS:'+name};})());const mapped=mapSourceShops(r.lines,mappings),excluded=new Set(data.workOrderExclusions.map(x=>JSON.stringify([x.shop,x.order_id]))),lines=mapped.filter(o=>!excluded.has(JSON.stringify([o.shop,o.order_id])));setParsed({...r,lines,sourceLines:mapped,ignoredRows:mapped.length-lines.length,filename:file.name,batch:clientId(),next:0});}finally{setImportStage("");}});}
 function changeSourceShop(mapping:SourceShopMapping){setSourceConfirmed(false);setParsed(p=>{if(!p)return p;const sourceLines=mapSourceShops(p.sourceLines??p.lines,[mapping]),excluded=new Set(data.workOrderExclusions.map(x=>JSON.stringify([x.shop,x.order_id]))),lines=sourceLines.filter(o=>!excluded.has(JSON.stringify([o.shop,o.order_id])));return {...p,sourceLines,lines,ignoredRows:sourceLines.length-lines.length};});}
 async function importFile(){if(!parsed||parsed.errors.length||crossSource.length||parsed.source==='xiaohongshu'&&!sourceConfirmed)return;await perform(async()=>{try{const all=markSharedOrderRemarks(parsed.lines,parsed.importConflicts.flatMap(g=>g.rows.map(r=>r.line)));for(const [i,group] of parsed.importConflicts.entries()){setImportStage('正在暂存冲突商品 '+(i+1)+'/'+parsed.importConflicts.length);await mutate({action:'import_conflict_stage',request_id:parsed.batch+':conflict:'+i,filename:parsed.filename,group});}for(let i=0;i<parsed.heldLines.length;i+=40){setImportStage(`正在暂存缺店铺订单 ${Math.min(i+40,parsed.heldLines.length)}/${parsed.heldLines.length}`);await mutate({action:"shop_hold_import",request_id:parsed.batch+":held:"+i,filename:parsed.filename,lines:parsed.heldLines.slice(i,i+40)});}for(let i=parsed.next;i<all.length;){const chunk=nextImportChunk(all,i),end=i+chunk.length;setImportStage(`正在写入 ${i}/${all.length} 条，当前批次 ${chunk.length} 条`);await mutate({action:"import",request_id:parsed.batch+":"+i,batch_id:parsed.batch,filename:parsed.filename,lines:chunk,final:end>=all.length});setParsed(p=>p?{...p,next:end}:p);setProgress(Math.round(end/all.length*100));i=end;}setParsed(null);setImportStage("订单已写入，正在刷新库存和核算结果…");await load();setImportSuccess(`导入完成：${number(all.length)} 条正常商品明细${parsed.importConflicts.length?`；${parsed.importConflicts.length} 组冲突已暂存到订单核对`:""}${parsed.heldLines.length?`；${number(parsed.heldLines.length)} 条缺少店铺的明细已暂存`:""}。`);setToast("订单已导入。店铺为空的行已暂存、未扣库存；未归属店铺请到“店铺配置”处理。重复明细不会重复扣减。");}finally{setImportStage("");}});}

 const title=(view==="paper"||view==="digitRules")?"产品销售规则":view==="stockAlerts"?"库存管理":tabs.find(t=>t.id===view)?.label??"工作台";
 const unknownVisible=unknown.filter(o=>[o.code,o.title,o.spec].join(" ").toLowerCase().includes(unknownSearch.toLowerCase()));
 const orderFilterIndex=useMemo(()=>indexOrderFilters(data.orders,digitChoices,orderIssues,pmap,reviewKeys,conflictReviews),[data.orders,digitChoices,orderIssues,pmap,reviewKeys,conflictReviews]);
 const queueCounts={...orderFilterIndex.counts};
 if(data.omitted)for(const id of ['all','valid','print'] as const)queueCounts[id]+=data.omitted[id];
 function changeReviewFilter(next:OrderFilter[]){
  if(busy)return;
  if(data.omitted&&next.some(id=>id==='all'||id==='valid'||id==='print')){
   void perform(async()=>{
    fullHistory.current=true;
    inFlight.current.delete('import');
    await load('import');
    if(viewCache.current.get('import')?.value.data.omitted){fullHistory.current=false;return;}
    setOrderFilters(next);setOrderPage(1);
   });
   return;
  }
  setOrderFilters(next);setOrderPage(1);
 }
 const visibleOrders=useMemo(()=>filterReviewOrders(orderFilterIndex.rows,orderFilters,orderSearch),[orderFilterIndex,orderFilters,orderSearch]);
 const costReviewSelected=orderFilters.includes('costReview')||orderFilters.includes('pending');
 const printCostRow=(key:string)=>costReviewSelected&&orderFilterIndex.printCosts.has(key);
 const stockCostRow=(key:string)=>costReviewSelected&&orderFilterIndex.stockCosts.has(key);
 const visibleOrderCount=useMemo(()=>new Set(visibleOrders.map(o=>JSON.stringify([o.shop,o.order_id||o.key]))).size,[visibleOrders]);
 useEffect(()=>{
  if(view==='import')void import('./order-review').catch(()=>{});
 },[view]);
 const currentOrderPage=Math.min(orderPage,Math.max(1,Math.ceil(visibleOrders.length/40)));

 return <div className="app-shell">
  <aside className="sidebar"><div className="brand"><div className="brand-mark"><Boxes size={25}/></div><div><strong>现货仓库</strong><small>STOCK & ORDERS</small></div></div><div className="nav-label">仓库管理</div><nav>{tabs.map(t=><button key={t.id} className={view===t.id||view==="stockAlerts"&&t.id==="products"||view==="digitRules"&&t.id==="paper"?"nav-item active":"nav-item"} disabled={busy} onPointerEnter={()=>warmNavigation(t.id)} onFocus={()=>warmNavigation(t.id)} onClick={()=>navigate(t.id==="paper"?salesRulesTab.current:t.id)}><t.icon size={19}/>{t.label}{t.id==="shops"&&(data.shopPending.length+data.shopHeldTotal)>0&&<b className="nav-shop-count">{data.shopPending.length+data.shopHeldTotal}</b>}</button>)}</nav><div className="sidebar-bottom"><button className="text-btn" disabled={busy} onClick={async()=>{if(busy)return;try{const r=await fetch('/xcWarehouse/api/session',{method:'DELETE'});if(!r.ok)throw Error('退出失败，请重试');window.location.replace('/xcWarehouse/login');}catch(e){setError(e instanceof Error?e.message:'退出失败')}}}>退出登录</button><span className="status-dot"/> 私有仓库空间<p>库存数据按登录账号保存</p><div className="account"><span>{(data.user||"仓").slice(0,1)}</span><div>仓库管理员<small>{data.user||"正在连接…"}</small></div></div></div></aside>
  <div className="main-shell"><header className="topbar"><span className="breadcrumb">仓库管理 <span>/</span> <b>{title}</b></span><div className="top-actions"><span className="today">{refreshing?"后台更新中…":updatedAt?"更新于 "+new Date(updatedAt).toLocaleTimeString("zh-CN",{hour12:false}):date(Date.now())}</span><button className="icon-btn" onClick={()=>{if(dirtyViews.current.has(view)||Object.keys(edits).length||Object.keys(costEdits).length){setToast("有正在编辑的内容，请先保存后再刷新。");return;}void load();}} aria-label="刷新数据" disabled={loading||refreshing||busy}><RefreshCw size={17} className={loading||refreshing?"spin":""}/></button><button className="button secondary small" disabled={busy||loading} onClick={()=>void exportCurrentInventory()}><Download size={16}/>导出实物库存</button></div></header>
   <main onChangeCapture={markDraft}><div className="page-heading"><div><div className="eyebrow">WAREHOUSE MANAGEMENT</div><h1>{view==="dashboard"?"库存清楚，经营有数。":title}</h1><p>{descriptions[view==="stockAlerts"?"products":view]}</p></div><div className="heading-actions">{view==="products"&&<button className="button secondary" disabled={busy} onClick={()=>openNew()}><Plus size={17}/>新增销售SKU</button>}{(view==="dashboard"||view==="import")&&<button className="button primary" disabled={busy||loading} onClick={openImport}><Upload size={17}/>导入订单</button>}</div></div>
    {error&&<div className="message error" role="alert"><AlertCircle size={18}/><span>{error}</span><button onClick={()=>setError("")} aria-label="关闭错误"><X size={16}/></button></div>}
    {(loading||loadFailed)&&!importOpen&&<div className="loading-state"><LoaderCircle size={26} className="spin"/><h3>{view==="dashboard"?"正在加载工作台":"正在加载"+title}</h3><p>正在读取最新数据。</p>{error&&<button className="button secondary" onClick={()=>void load()}>重新连接</button>}</div>}
    {!loading&&!loadFailed&&view!=="shops"&&(data.shopPending.length>0||data.shopHeldTotal>0)&&<div className="shop-alert-link" role="status"><AlertCircle size={17}/>{data.shopPending.length}项店铺归属 / 规则待处理，{data.shopHeldTotal}条订单因店铺为空暂存。<button className="text-btn" onClick={()=>navigate("shops")}>前往处理<ArrowRight size={14}/></button></div>}
    {(view==="products"||view==="stockAlerts")&&!importOpen&&<div className="period-toolbar inventory-switch" aria-label="库存管理功能">{[{id:"physical",label:"实物库存"},{id:"alerts",label:"库存预警"},{id:"stocktake",label:"批量盘点"},{id:"uncounted",label:"未盘点总览"},{id:"sales",label:"销售 SKU 与可售份数"},{id:"catalog",label:"新品资料导入"}].map(tab=>{const active=tab.id==="alerts"?view==="stockAlerts":view==="products"&&inventoryView===tab.id;const alertCount=(data.stockAlerts??dashboard?.stockAlerts)?.rows.length;return <button key={tab.id} className={"period "+(active?"active":"")} aria-pressed={active} disabled={busy} onClick={()=>{if(tab.id==="alerts")navigate("stockAlerts");else {setInventoryView(tab.id as typeof inventoryView);navigate("products");}}}>{tab.label}{tab.id==="alerts"&&alertCount!=null&&<span className="inventory-alert-count">{number(alertCount)}</span>}</button>})}</div>}
    <RetainedView active={view==="stockAlerts"&&!loading&&!loadFailed&&!importOpen}>{()=>data.stockAlerts?<StockAlerts snapshot={data.stockAlerts} busy={busy} onBack={()=>{setInventoryView('physical');navigate('products');}} onAction={(row,action)=>void alertAction(row,action)} onPurchases={row=>{setPurchaseFocus({kind:row.kind,code:row.code,nonce:Date.now()});navigate('purchasing');}} onExport={exportAlerts} onSave={paperAction}/>:null}</RetainedView>
    <RetainedView active={view==="ignoreRules"&&!loading&&!loadFailed&&!importOpen}>{()=> <ImportIgnoreRules busy={busy} error={error} onAction={paperAction}/>}</RetainedView>
    <RetainedView active={view==="shops"&&!loading&&!loadFailed&&!importOpen}>{()=> <><ShopConfig data={data} busy={busy} onAction={paperAction}/></>}</RetainedView>
    {view==="dashboard"&&!loading&&!loadFailed&&!importOpen&&dashboard&&<WarehouseDashboard data={dashboard} navigate={(v,f)=>{navigate(v);if(v==='import'&&f){setOrderFilters(f==='未匹配商品'?['unmatched']:['pending']);setOrderSearch('');setOrderPage(1);}else if(f)setFilter(f);if(f==='待关联')setInventoryView('sales');if(f==='全部未盘点')setInventoryView('uncounted');if(f==='库存预警')setAnalysisStart('stock');}} onStagedConflicts={()=>{if(busy||importOpen)return;navigate('import');setStagedFocusRequest(request=>request+1);}}/>}
    {(view==="paper"||view==="digitRules")&&!importOpen&&<div className="period-toolbar inventory-switch" aria-label="产品销售规则分类">{([{id:"paper",label:"实物与关联"},{id:"digitRules",label:"数字贴规则"}] as const).map(tab=><button key={tab.id} className={"period "+(view===tab.id?"active":"")} aria-pressed={view===tab.id} disabled={busy} onClick={()=>navigate(tab.id)}>{tab.label}</button>)}</div>}
    <RetainedView active={view==="paper"&&!loading&&!loadFailed&&!importOpen}>{()=> <><StockSetup key={rulePrefill+":"+paperStartTab} products={warehouse.products} stocks={warehouse.stocks} rules={data.rules} busy={busy} prefill={rulePrefill} startTab={paperStartTab} onInventory={()=>{navigate("products");setInventoryView("sales");}} onAction={paperAction}/></>}</RetainedView>
    <RetainedView active={view==="products"&&!loading&&!loadFailed&&!importOpen}>{()=> <>
     <div className="count-tools"><button className="button secondary small" onClick={()=>setupRule()}><SlidersHorizontal size={16}/>管理实物与同款包装关联</button><span>实际数量由仓库盘点或入库；产品中心同步的每份含量不会计入库存。打印、定制类不列入库存待办。</span></div>
     {inventoryView==="physical"&&<><DuplicateStockPreview products={warehouse.products} stocks={data.physical} rules={data.rules}/><InventoryGrouping products={warehouse.products} physical={data.physical} rules={data.rules} orders={data.orders} busy={busy} progress={groupingProgress} onApply={regroupInventory} onExport={rows=>download("按款式整理库存.csv","\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n"))}/><button className="button secondary" onClick={()=>setLossRecords(true)}>报损记录</button><InventoryLedger mixedCodes={mixedCodes} onEditMixed={code=>{setError("");setMixedEditorCode(code);}} onLoss={row=>{setError("");setLossRow(row);}} onPurchase={purchase} onAssociate={row=>{setError("");setLinkingStock({code:row.code});}} onCreateStock={()=>{setError("");setStockManager({kind:"new"});}} rows={ledger} products={warehouse.products} edits={edits} setEdits={setEdits} onAction={paperAction} onError={setError} onMessage={setToast} onStocktake={()=>setInventoryView("stocktake")} rules={data.rules} onExport={exportInventory} onManageStock={row=>{setError("");setStockManager({kind:"edit",code:row.code});}} onCount={row=>setCounting(row)} onRevoke={row=>{setError("");setRevoking(row);}} onEdit={code=>{setNewProduct(false);setProduct(data.products.find(p=>p.code===code)??null)}} onWarning={setWarning} busy={busy} initialStatus={["库存预警","未确认库存"].includes(filter)?filter:"全部状态"}/><ArchivedInventoryStocks stocks={data.physical} rules={data.rules} busy={busy} onRestore={stock=>{setError("");setStockManager({kind:"restore",code:stock.code});}} onAction={paperAction}/></>}

     {inventoryView==="uncounted"&&<UncountedInventory products={data.products} stocks={data.physical} rules={data.rules} variants={data.digitVariants} conditions={data.digitConditions??[]} onCount={row=>setCounting(row)} onManage={code=>{setError("");setStockManager({kind:"edit",code});}}/>}
     {inventoryView==="stocktake"&&<p className="note-box">本页仅列纳入现货的库存。<button className="text-btn" onClick={()=>setInventoryView("uncounted")}>查看仓库囤货未盘点总览</button></p>}
     <div hidden={inventoryView!=="stocktake"}><InventoryStocktake settings={data} costEdits={costEdits} setCostEdits={setCostEdits} rows={ledger} products={warehouse.products} busy={busy} edits={edits} setEdits={setEdits} onAction={paperAction} onError={setError} onMessage={setToast} onExport={rows=>download("仓库实物盘点模板.csv","\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n"))}/></div>
     <div hidden={inventoryView!=="catalog"}><CatalogImport products={data.products} stocks={data.physical} rules={data.rules} busy={busy} onAction={paperAction} onError={setError} onMessage={setToast}/></div>
     {inventoryView==="sales"&&<>
     <section className="panel"><div className="table-toolbar"><div className="search-field"><Search size={17}/><input aria-label="搜索商品名称或商家编码" placeholder="搜索商品名称、商家编码或库位" value={search} onChange={e=>setSearch(e.target.value)}/></div><select aria-label="筛选品类" value={category} onChange={e=>setCategory(e.target.value)}>{["全部品类",...categories].map(c=><option key={c}>{c}</option>)}</select><select aria-label="筛选盘点状态" value={filter} onChange={e=>setFilter(e.target.value)}>{["全部状态","待关联","待盘点","未确认库存","已启用扣减","库存预警","仅统计销售"].map(c=><option key={c}>{c}</option>)}</select><button className="button secondary" onClick={exportStock}><Download size={16}/>导出</button></div>
     <div className="table-scroll"><table><thead><tr><th>商品 / 商家编码</th><th>系列与包装规格</th><th>库存扣减状态 / 起算时间</th><th className="numeric">独立成品实物库存</th><th className="numeric">共用实物可售份数</th><th className="numeric">每份成本</th><th>库位</th><th>操作</th></tr></thead><tbody>{shown.map(p=><tr key={p.code}><td className="product-cell"><div className="warehouse-product-identity"><ProductImages product={p}/><div><strong>{p.name}</strong><code>{p.code}</code><small>{p.product_name||""}</small></div></div></td><td><span>{p.category}</span><small>{[p.spec,p.size,p.material,p.pack].filter((value,index,all)=>value&&all.indexOf(value)===index).join(" · ")||"规格待补充"}</small></td><td><InventoryState product={p} rules={data.rules} stocks={smap}/></td><td className="numeric"><strong>{p.stock_mode==="recipe"?"—":number(p.quantity)}</strong><small>{p.stock_mode==="recipe"?"见关联实物库存":p.quantity!=null?p.unit:"数量待确认"}</small></td><td className="numeric"><strong>{p.stock_mode==="recipe"?number(p.quantity):"—"}</strong><small>{p.stock_mode==="recipe"?"份 · 共用库存，不可相加":"独立成品"}</small></td><td className="numeric">{money(p.cost)}</td><td>{p.location||"—"}</td><td>{p.stock_mode!=="recipe"&&p.tracking_enabled!==0&&<button className="text-btn" onClick={()=>setCounting(p)}>{p.quantity==null?"确认真实库存":"重新盘点"}</button>}<button className="text-btn" onClick={()=>{setNewProduct(false);setProduct({...p});}}>编辑资料</button><button className="text-btn" onClick={()=>{if(mixedCodes.has(p.code)){setError("");setMixedEditorCode(p.code);}else setupRule(p.code);}}>{mixedCodes.has(p.code)?"编辑混搭关联":"关联库存"}</button>{p.quantity!=null&&p.stock_mode!=="recipe"&&p.tracking_enabled!==0&&<button className="text-btn" onClick={()=>setAdjust(p)}>调整</button>}</td></tr>)}</tbody></table></div>{!shown.length&&<Empty title="没有找到匹配商品" detail="试试其他名称、编码或筛选条件。"/>}<div className="table-footer"><span>共 {number(filtered.length)} 个 SKU · 每页 20 条</span><div><button className="icon-btn" aria-label="上一页" disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={18}/></button><span>{Math.min(page,pages)} / {pages}</span><button className="icon-btn" aria-label="下一页" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}><ChevronRight size={18}/></button></div></div></section>
     </>}
     <p className="footnote"><CircleHelp size={15}/> 优先按发货时间扣库存。ERP 未提供发货时间时，跨盘点订单会进入“需人工核对”。</p>
    </>}</RetainedView>
    <RetainedView active={view==="import"&&!loading&&!loadFailed&&!importOpen}>{()=> <>
     <ImportConflicts busy={busy} refreshKey={updatedAt} focusPendingRequest={stagedFocusRequest} onAction={paperAction}/><WorkOrderExclusions rows={data.workOrderExclusions}/>
     <section className="panel order-review-panel">
      {recovery&&<div className="table-toolbar" role="status">{recovery}</div>}
      <OrderReviewFilters selected={orderFilters} counts={queueCounts} onChange={changeReviewFilter}/><div className="table-toolbar order-review-toolbar"><div className="search-field"><Search size={17}/><input aria-label="搜索订单" placeholder="搜索编码、规格、订单号或店铺" value={orderSearch} onChange={e=>{setOrderSearch(e.target.value);setOrderPage(1);}}/></div><span className="order-result-count">{[...MAIN_ORDER_FILTERS,...EXTRA_ORDER_FILTERS].filter(([id])=>orderFilters.includes(id)).map(([,label])=>label).join("、")} · {number(visibleOrders.length)} 条明细 · {number(visibleOrderCount)} 个订单</span>{orderFilters.length===1&&orderFilters[0]==="print"&&<button className="button secondary" onClick={()=>download("仓库打印清单.csv","\ufeff"+[["订单号","店铺","销售SKU","规格","数量（份）","ERP状态","打印说明","买家备注","卖家备注"],...visibleOrders.map(o=>[o.order_id,o.shop,o.code,o.spec,o.quantity,o.status,digitChoices.get(o.key)?.color,o.buyer_remark,o.seller_remark])].map(row=>row.map(csvCell).join(",")).join("\r\n"))}><Download size={15}/>导出打印清单</button>}</div>{orderFilters.includes('closed')&&visibleOrders.length>0&&<ClosedBatch key={JSON.stringify([currentOrderPage,orderSearch])} rows={visibleOrders.slice((currentOrderPage-1)*40,currentOrderPage*40)} parts={data.orderStocks} busy={busy} onAction={paperAction}/>}{visibleOrders.length?<div className="table-scroll"><table><thead><tr><th>商家编码 / 商品</th><th>店铺</th><th>状态</th><th className="numeric">销售数量</th><th className="numeric">已扣实物数量</th><th>下单 / 发货时间</th><th>操作</th></tr></thead><tbody>{visibleOrders.slice((currentOrderPage-1)*40,currentOrderPage*40).map(o=><tr key={o.key}><td><OrderIssue choice={isValid(o.status)||digitChoices.get(o.key)?.status==='print'?digitChoices.get(o.key):undefined}/>{conflictReviews.has(o.key)&&<OrderConflictNotice review={conflictReviews.get(o.key)!}/>}<div className="order-identifiers"><code>{o.code||"未填编码"}</code>{o.order_id&&<code className="order-number">{o.order_id}</code>}</div>{o.fulfillment_mode!=="print"&&manualStockCost(o)!=null&&<small>人工成本已确认 · {money(manualStockCost(o))}</small>}<small>{o.spec}</small>{sourceDetails(o)&&<small>小红书：{sourceDetails(o)!.status} · {sourceDetails(o)!.after_sale}</small>}{(o.buyer_remark||o.seller_remark)&&<small>备注：{[o.buyer_remark,o.seller_remark].filter(Boolean).join("；")}</small>}{digitChoices.get(o.key)?.color&&<small>{digitChoices.get(o.key)?.status==="print"?"打印说明：":digitChoices.get(o.key)?.status==="pending"?"记录颜色（待确认）：":"发货颜色："}{digitChoices.get(o.key)?.color}</small>}</td><td>{o.shop}{sourceDetails(o)&&<small>小红书</small>}</td><td><Badge tone={isValid(o.status)?"green":"neutral"}>{o.status}</Badge>{o.closed_outcome&&<small>已核实 · {outcomes[o.closed_outcome]}</small>}{printCostRow(o.key)&&<small className="accent">{o.printing_needs_review?"打印规格已变，成本待复核":"打印成本待填写"}</small>}{missingOrderSku(o)&&<small className="accent">缺商家编码</small>}{stockCostRow(o.key)&&<small className="accent">{manualStockCost(o)===null?"现货成本待复核":"现货成本待填写"}</small>}{(reviewKeys.has(o.key)&&(!stockCostRow(o.key)||conflictReviews.has(o.key)))&&<small className="accent">{conflictReviews.has(o.key)?conflictReviews.get(o.key)!.label:isClosedReview(o)?"订单关闭待核实":manualStockCost(o)===null?"人工成本待复核":orderIssues.get(o.key)?orderIssues.get(o.key)!.label:cutoffTime(o,data.products,data.physical,data.rules)!=null?"待确认发货时间":sourceNeedsReview(o)?"小红书售后 / 发货待核对":needsReplacementReview(o)&&!o.shipped_qty?"待确认实际发货款式":"待核对退货 / 数量变化"}</small>}</td><td className="numeric">{number(o.quantity)}</td><td className="numeric">{paperTotals.has(o.key)?formatUnits(paperTotals.get(o.key)!):number(o.deducted_qty??0)+" "+(pmap.get(o.code)?.unit??"份")}</td><td>{date(o.order_time)}<small>{o.shipped_at?"发货："+time(o.shipped_at):"未提供发货时间"}</small></td><td><button className="text-btn" onPointerEnter={e=>{if(e.pointerType==='mouse'&&!busy&&!loading)void prepareDetail(o.key);}} onPointerDown={()=>{if(!busy&&!loading)void prepareDetail(o.key);}} onClick={()=>void openReview(o.key)}>{isClosedReview(o)&&!conflictReviews.has(o.key)?"核实发货":printCostRow(o.key)&&!conflictReviews.has(o.key)?(o.printing_needs_review?"复核打印成本":"填写打印成本"):stockCostRow(o.key)&&!conflictReviews.has(o.key)?"填写现货成本":missingOrderSku(o)&&!conflictReviews.has(o.key)?"确认销售SKU":reviewKeys.has(o.key)?"处理待核对":digitChoices.get(o.key)?.status==='print'?"查看 / 修改打印":manualStockCost(o)!=null?"查看 / 修改成本":"核对 / 退货"}</button></td></tr>)}</tbody></table></div>:<Empty title={!orderFilters.length?"请选择筛选条件":"没有符合筛选条件的订单"} detail={!orderFilters.length?"请选择上方订单分类。":"可调整筛选或搜索条件。新增订单请在首页点击“导入订单”。"}/>}<Pagination count={visibleOrders.length} page={currentOrderPage} size={40} setPage={setOrderPage}/></section>
     {unknown.length>0&&<details className="panel pending-products"><summary className="section-heading"><h2>订单中待补齐的商品<Badge tone="warm">{unknown.length} 项</Badge></h2><span className="muted">只需补建要囤货的商品 · 点击展开</span></summary><p className="pending-help">不囤货的商品可以暂不补建；已导入的订单和销量仍保留。需要管理库存时，再按商家编码补建 SKU 并盘点。</p><div className="table-toolbar"><div className="search-field"><Search size={17}/><input aria-label="搜索未匹配商品" placeholder="搜索未匹配编码或规格" value={unknownSearch} onChange={e=>{setUnknownSearch(e.target.value);setUnknownPage(1);}}/></div></div><div className="table-scroll"><table><thead><tr><th>商家编码</th><th>订单规格</th><th className="numeric">有效销售数量</th><th>操作</th></tr></thead><tbody>{unknownVisible.slice((unknownPage-1)*30,unknownPage*30).map((o,i)=><tr key={o.code+o.spec+i}><td><code>{o.code||"未填写商家编码"}</code></td><td><strong>{o.spec||o.title}</strong><small>{o.title.slice(0,60)}</small></td><td className="numeric">{number(o.qty)}</td><td><button className="text-btn" disabled={!o.code} onClick={()=>{navigate("products");setInventoryView("sales");setSearch(o.code);setToast("请点击右上角“新增销售SKU”，系统会带入这条订单的编码和规格。");}}>到库存管理处理<ArrowRight size={14}/></button></td></tr>)}</tbody></table></div><Pagination count={unknownVisible.length} page={unknownPage} size={30} setPage={setUnknownPage}/></details>}
    </>}</RetainedView>
    {view==="receiving"&&!loading&&!loadFailed&&!importOpen&&<InventoryEntry shops={data.shopConfigs} orders={data.orders} products={data.products} stocks={data.physical} rules={data.rules} returns={data.returns} rows={ledger} busy={busy} onAction={paperAction} tab={receivingTab} onTab={setReceivingTab}/>}
    <Purchasing focus={purchaseFocus} receiving={view==="receiving"&&receivingTab==="purchase"} visible={(view==="purchasing"||view==="receiving"&&receivingTab==="purchase")&&!loading&&!loadFailed&&!importOpen} rows={ledger} target={purchaseTarget} close={()=>!busy&&setPurchaseTarget(undefined)} open={()=>{setError("");setPurchaseTarget(null);}} busy={busy} error={error} onAction={paperAction} onCount={row=>setCounting(row)}/>
    <RetainedView active={view==="digitRules"&&!loading&&!loadFailed&&!importOpen}>{()=> <><DigitRules data={data} busy={busy} onAction={printingAction}/></>}</RetainedView>
    <RetainedView active={view==="printing"&&!loading&&!loadFailed&&!importOpen}>{()=> <><Printing orders={data.orders} products={data.products} data={data} busy={busy} error={error} onAction={printingAction} onReview={key=>void openReview(key)}/></>}</RetainedView>
    <RetainedView active={view==="freightCheck"&&!loading&&!loadFailed&&!importOpen}>{()=> <><FreightReconciliation orders={data.orders} data={data} busy={busy} onAction={freightAction}/></>}</RetainedView>
    <RetainedView active={view==="analysis"&&!loading&&!loadFailed&&!importOpen}>{()=> <><BusinessAnalysis shopData={data} key={analysisStart} freightData={data} returnKeys={data.returns.map(r=>r.order_key)} startTab={analysisStart} products={data.products} stocks={data.physical} rules={data.rules} orders={data.orders} analyticsSettings={data.analyticsSettings} productLifecycle={data.productLifecycle} inventoryReceipts={data.inventoryReceipts} busy={busy} error={error} onAction={paperAction} onEdit={code=>{setNewProduct(false);setProduct(data.products.find(p=>p.code===code)??null);}} onCount={row=>setCounting(row)} onReplenish={purchase}/></>}</RetainedView>
    <RetainedView active={view==="history"&&!loading&&!loadFailed&&!importOpen}>{()=> <><><button className="button secondary" onClick={()=>setLossRecords(true)}>报损记录</button><MovementHistoryPanel revision={data} onReview={key=>void openReview(key)} snapshotExport={<button className="button secondary small" disabled={busy} onClick={()=>void exportSnapshot()}><Download size={15}/>导出库存与订单快照</button>}/><section className="panel"><div className="section-heading"><h2>订单导入记录</h2></div>{data.batches.length?<div className="table-scroll"><table><thead><tr><th>文件名称</th><th>导入时间</th><th className="numeric">商品明细</th><th className="numeric">有效明细</th><th>导入状态</th></tr></thead><tbody>{data.batches.map(b=><tr key={b.id}><td>{b.filename}</td><td>{time(b.created_at)}</td><td className="numeric">{number(b.total)}</td><td className="numeric">{number(b.valid)}</td><td><Badge tone={b.complete?"green":"warm"}>{b.complete?"已完成":"部分完成，请继续导入"}</Badge>{!!b.test_mode&&<small>测试导入 · 忽略起算时间</small>}</td></tr>)}</tbody></table></div>:<Empty title="暂无导入记录" detail="每次导入都会保留文件名、时间和有效明细数量。"/>}</section></></>}</RetainedView>
    <footer className="app-footer"><span><span className="status-dot"/>库存数据保存于私有数据库</span><span>有效状态：已发货 · 已完成</span></footer>
   </main>
  </div>
  {toast&&<div className="toast" role="status"><Check size={18}/>{toast}</div>}
  {importOpen&&<Modal className="erp-import-modal" title="导入订单" close={closeImport}>
   {loading||loadFailed?<div className="loading-state"><LoaderCircle className="spin" size={24}/><p>正在准备订单核对资料…</p>{loadFailed&&<button className="button secondary" onClick={()=>void load('all')}>重新加载</button>}</div>:<>
   {error&&<div className="message error" role="alert">{error}</div>}
   {importSuccess&&<div className="erp-import-success" role="status"><Check size={18}/><span>{importSuccess}</span><button className="button secondary small" onClick={closeImport}>完成，关闭</button></div>}
     <section className="panel import-mode"><div><strong>{data.importTestMode?"测试模式已开启":"正式库存模式"}</strong><p>{data.importTestMode?"测试时忽略盘点和关联起算时间；已发货、已完成的历史订单也能扣已确认的库存。重复导入仍防重。":"按发货时间及每种实物的盘点截止时间扣减；截止时刻及以前的出库已包含在盘点中，不再重复扣减。"}</p></div><label className="confirmation-choice"><input type="checkbox" aria-label="测试模式：忽略库存起算时间" checked={data.importTestMode} disabled={busy||!!parsed?.next} onChange={e=>void paperAction({action:"import_test_mode",enabled:e.target.checked},e.target.checked?"测试模式已开启。重新导入ERP文件时，历史有效订单也参与扣减。":"已关闭测试绕过。测试订单和虚拟库存仍需单独清理，完成真实盘点后再正式使用。")}/>测试模式：忽略库存起算时间</label></section>
     <div className="import-rule"><PackageCheck size={19}/><span>有效订单：<b>已发货</b>、<b>已完成</b>。其他状态保留记录，不新增库存扣减。</span><Badge tone="green">重复导入防重</Badge></div>
     <section className="panel upload-panel"><input type="file" accept=".xlsx" ref={fileRef} style={{display:"none"}} onChange={e=>{const f=e.target.files?.[0];if(f)void selectFile(f);e.target.value="";}}/><div className="dropzone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f&&!busy)void selectFile(f);}}><div className="upload-icon"><Upload size={29}/></div><h2>{busy&&!parsed?"正在读取表格…":"上传 ERP 或小红书订单表"}</h2><p>支持 ERP 与小红书原始 .xlsx 表格，自动识别来源，无需修改列名。</p><button className="button primary" disabled={busy} onClick={()=>fileRef.current?.click()}>{busy?<LoaderCircle className="spin" size={17}/>:<Plus size={17}/>}选择订单表</button><small>读取订单、运单号、实付金额及备注；运单用于后续快递账单核验。</small></div>
      {parsed?.source==='xiaohongshu'&&<OrderSourcePreview lines={parsed.sourceLines??parsed.lines} shops={data.shopConfigs} saved={data.sourceShopMappings??[]} busy={busy||parsed.next>0} confirmed={sourceConfirmed} onConfirm={setSourceConfirmed} onMap={changeSourceShop}/>}
      {crossSource.length>0&&<p className="message error">发现 {crossSource.length} 条可能跨来源重复的明细（例如 {crossSource[0].order_id}）。请将小红书店铺关联到原订单店铺后再导入，避免重复扣库存。</p>}
      {parsed?.ignoredRows? <p className="note-box">已自动跳过 {parsed.ignoredRows} 条工单定制商品明细，不参与扣库与核算。</p>:null}
      {parsed&&<p className="note-box">已启用 {data.importIgnoreRules.filter(r=>r.enabled).length} 条导入忽略规则，匹配的商品明细自动忽略，不参与仓库扣库、待办与核算；同单其他商品继续导入。</p>}
      {importStage&&<p role="status" aria-live="polite" className="note-box">{importStage}</p>}{parsed&&preview&&<div className="import-preview"><div className="section-heading"><div><h2>导入前核对</h2><p className="muted">{parsed.filename}</p><small>{date(preview.first)} — {date(preview.last)} · {number(preview.orders)} 个订单</small></div><Badge tone="neutral">原始 {number(parsed.rawRows)} 行</Badge></div><div className="preview-grid">{[{label:"识别运单号",value:preview.waybills},{label:"有效商品明细",value:preview.valid},{label:"其他状态明细",value:preview.invalid},{label:"已有明细 / 状态更新",value:preview.existing},{label:"待补齐的商品编码",value:preview.unknowns},{label:"尚有未确认库存的明细",value:preview.unCounted},{label:"预计成品扣减",value:preview.deduct},{label:"预计共用实物扣减",value:preview.paperDeduct}].map(x=><div key={x.label}><small>{x.label}</small><strong>{typeof x.value==="string"?x.value:number(x.value)}</strong></div>)}</div>{preview.skuMismatches>0&&<p className="shop-alert-link">有 {number(preview.skuMismatches)} 条有效明细的销售编码与规格不一致，将进入订单核对，确认销售 SKU 后再处理库存。</p>}{importUnknownCount>0&&<p className="shop-alert-link">有{importUnknownCount}条明细的店铺尚未配置归属，导入后正常按商品规则扣库存，但不计入任何团队；请到“店铺配置”补齐。</p>}{parsed.heldLines.length>0&&<p className="shop-alert-link">{parsed.heldLines.length}条明细的ERP店铺编码为空，将暂存到“店铺配置”，补齐后才入账和扣库存。</p>}{!!parsed.importConflicts.length&&<div className="note-box"><strong>{parsed.importConflicts.length} 组同订单、同编码的冲突将完整暂存。</strong><p>正常商品继续导入；冲突商品暂不新增出库，已有出库记录保留。导入后请到“订单核对 → 导入冲突暂存”处理。</p>{parsed.importConflicts.slice(0,5).map(g=><small style={{display:'block'}} key={g.key}>{g.order_id} · {g.code} · 原始第 {g.rows.map(r=>r.row).join('、')} 行 · {g.reason}</small>)}</div>}{parsed.errors.length>0?<div className="message error"><AlertCircle size={18}/><div><strong>有 {parsed.errors.length} 行无法读取，修正后再导入。</strong>{parsed.errors.slice(0,5).map(s=><p key={s}>{s}</p>)}</div></div>:<div className="note-box">{data.importTestMode?"测试模式：有效历史订单不受盘点和关联起算时间限制，按下方关联扣库存。":"每份库存按自己的起算时间处理订单。"}未匹配编码和未确认库存只保留销售记录；已确认的实物按关联扣减。金额按订单去重；多商品订单暂不分摊到单个 SKU。</div>}{progress>0&&<div className="progress"><span style={{width:progress+"%"}}/><small>{progress}%</small></div>}<div className="preview-actions"><button className="button secondary" disabled={busy} onClick={()=>setParsed(null)}>取消</button><button className="button primary" disabled={busy||parsed.errors.length>0||crossSource.length>0||parsed.source==='xiaohongshu'&&!sourceConfirmed} onClick={()=>void importFile()}>{busy?<LoaderCircle className="spin" size={17}/>:<Check size={17}/>} {parsed.next>0?"继续导入":parsed.importConflicts.length?"暂存冲突，继续导入":"确认导入并更新库存"}</button></div></div>}
     </section>
     <p className="footnote"><CircleHelp size={15}/> 每天的导出范围应覆盖未完成订单的状态变化。表格支持“发货时间”和“订单更新时间”；缺少这些字段时，系统会保留冲突数据供核对。</p></> }  </Modal>}
  {stockManager&&<Modal className="stock-manager-modal" title={stockManager.kind==="new"?"新增库存货品":stockManager.kind==="restore"?"恢复库存货品":"编辑库存货品"} close={()=>!busy&&setStockManager(null)}>{error&&<div className="message error" role="alert">{error}</div>}<InventoryStockManager key={stockManager.kind+":"+(stockManager.code??"new")+":"+(stockManager.initialTab??"single")} target={stockManager} stocks={data.physical} products={warehouse.products} rules={data.rules} busy={busy} onCancel={()=>setStockManager(null)} onAction={async(body,message)=>{const ok=await paperAction(body,message);if(ok&&["physical_product","physical_archive","physical_adjust","physical_restore"].includes(String(body.action)))setStockManager(null);return ok;}}/></Modal>}
  {mixedEditorCode&&pmap.has(mixedEditorCode)&&<Modal title="编辑混搭关联" close={()=>!busy&&setMixedEditorCode("")}>{error&&<div className="message error" role="alert">{error}</div>}
   <MixedInventoryEditor key={mixedEditorCode} product={pmap.get(mixedEditorCode)!} stocks={warehouse.stocks} rules={data.rules} busy={busy} onAction={paperAction} onSaved={()=>setMixedEditorCode("")}/>
  </Modal>}
  {linkingStock&&<Modal title="库存关联与新增款式" close={()=>!busy&&setLinkingStock(null)}>{error&&<div className="message error" role="alert">{error}</div>}<InventoryAssociation key={linkingStock.code??"new"} stock={data.physical.find(s=>s.code===linkingStock.code)??null} products={warehouse.products} stocks={warehouse.stocks} rules={data.rules.filter(r=>warehouse.products.some(p=>p.code===r.sales_code))} busy={busy} onAction={async(body,message)=>{const ok=await paperAction(body,message);if(ok)setLinkingStock(null);return ok;}}/></Modal>}
      {openingReview&&<Modal title="订单核对" close={()=>{}}>{openingOrder&&<div className="selected-sku"><div>
       <strong>{openingOrder.spec||openingOrder.title}</strong>
       <code>{openingOrder.code} × {openingOrder.quantity}</code>
       <small>{openingOrder.shop} · {openingOrder.order_id}</small>
      </div></div>}<p role="status">正在读取本单最新明细…</p></Modal>}{reviewing&&<Modal title={"订单核对与退货"} close={()=>{if(!busy)setReviewKey(null);}}>{error&&<div className="message error" role="alert">{error}</div>}<OrderReview onDefer={()=>{if(!busy)setReviewKey(null);}} focusPrintCost={view==='import'&&printCostRow(reviewing.key)} focusStockCost={view==='import'&&stockCostRow(reviewing.key)} orderLines={reviewData.orders.filter(o=>o.shop===reviewing.shop&&o.order_id===reviewing.order_id)} printJob={reviewData.printJobs.find(j=>j.shop===reviewing.shop&&j.order_id===reviewing.order_id)} orderStocks={reviewData.orderStocks} ignoreCutoff={reviewData.importTestMode} variants={reviewData.digitVariants} choice={reviewData.digitFulfillments.find(f=>f.order_key===reviewing.key)} order={reviewing} conflict={reviewData.conflicts.find(c=>c.order_key===reviewing.key)} products={reviewData.products} stocks={reviewData.physical} rules={reviewData.rules} returns={reviewData.returns} busy={busy} onAction={async(body,message)=>{const ok=await paperAction(body,message);if(ok)setReviewKey(null);return ok;}}/></Modal>}
{revoking&&<Modal title="撤销盘点，恢复待盘点" close={()=>!busy&&setRevoking(null)}>{error&&<div className="message error" role="alert">{error}</div>}<InventoryRevoke row={revoking} busy={busy} onCancel={()=>setRevoking(null)} onSave={reason=>void perform(async()=>{await mutate({action:"revoke_count",kind:revoking.kind,code:revoking.code,expected_quantity:revoking.quantity,expected_count_at:revoking.count_at,reason});setRevoking(null);await load();setToast("已恢复待盘点，资料和关联保留。确认真实库存后再开始扣减。");})}/></Modal>}
  {product&&<Modal className="product-editor-modal" title={newProduct?"新增销售SKU":"编辑商品资料"} close={()=>!busy&&setProduct(null)}>{error&&<div className="message error" role="alert">{error}</div>}<ProductForm product={product} isNew={newProduct} busy={busy} onDelete={!newProduct&&product.stock_mode==="recipe"&&!data.rules.some(r=>r.sales_code===product.code)?async()=>{await perform(async()=>{const result=await mutate({action:"product_delete",code:product.code,updated_at:product.updated_at,confirm:true});if(result.deletedCode)setData(current=>({...current,products:current.products.filter(p=>p.code!==result.deletedCode),productLifecycle:current.productLifecycle.filter(p=>p.code!==result.deletedCode),weightProfiles:current.weightProfiles.filter(p=>p.kind!=="product"||p.code!==result.deletedCode)}));else await load();setProduct(null);setToast("待关联商品已删除。");});}:undefined} onSave={(p,confirmed)=>void perform(async()=>{const result=await mutate({action:"product",new_product:newProduct,confirm_count:confirmed,product:p});if(result.productRefresh)setData(current=>mergeProductRefresh(current,result.productRefresh!));setProduct(null);if(!result.productRefresh)await load();if(newProduct&&p.stock_mode==="recipe"&&p.tracking_enabled!==0){setAssociating(result.productRefresh?.product??{...p,code:p.code!.trim(),name:p.name!.trim(),source:"手动新增",updated_at:Date.now()} as Product);setToast("SKU已建档，请继续关联仓库实际纸张。");}else setToast(newProduct?"SKU已建立，可通过原ERP商家编码匹配订单。":confirmed?"资料和真实库存已保存，这个产品已启用扣减。":p.tracking_enabled===0?"已改为仅统计销售，不再进入待关联、盘点和库存预警。":"商品资料和库存管理设置已保存。");})}/></Modal>}
  {associating&&<Modal title="关联库存" close={()=>!busy&&setAssociating(null)}>{error&&<div className="message error" role="alert">{error}</div>}<SkuRuleEditor product={associating} stocks={data.physical} rules={data.rules} busy={busy} onShared={()=>{setRulePrefill(associating.code);setPaperStartTab("shared");setAssociating(null);navigate("paper");}} onBatch={()=>{setError("");setStockManager({kind:"new",initialTab:"batch",prefill:associating.code});setAssociating(null);navigate("products");}} onSave={async body=>{const ok=await paperAction(body,"库存关联已保存。销售SKU不重复计入实物库存，未盘点纸张请补充实际张数。");if(ok)setAssociating(null);return ok;}}/></Modal>}
  {lossRow&&<Modal title="报损出库" close={()=>!busy&&setLossRow(null)}>{error&&<div className="message error" role="alert">{error}</div>}<StockLossForm row={lossRow} busy={busy} user={data.user} onAction={paperAction} onDone={()=>setLossRow(null)}/></Modal>}
  {lossRecords&&<Modal className="stock-loss-record-modal" title="报损记录" close={()=>!busy&&setLossRecords(false)}>{error&&<div className="message error" role="alert">{error}</div>}<StockLossRecords revision={data} onAction={paperAction} busy={busy} user={data.user}/></Modal>}
  {counting&&<Modal title="确认真实库存" close={()=>!busy&&setCounting(null)}>{error&&<div className="message error" role="alert">{error}</div>}<InventoryConfirm product={counting} settings={data} row={ledger.find(r=>r.code===counting.code&&r.kind===(counting.kind??"product"))} busy={busy} onSave={(quantity,at,details)=>void perform(async()=>{await mutate({action:counting.kind==="physical"?"physical_count":"count",count_at:at,items:[{code:counting.code,quantity,...details}]});setCounting(null);await load();setToast("这个产品已确认真实库存，之后按有效订单扣减。");})}/></Modal>}
  {adjust&&<Modal title="人工调整库存" close={()=>!busy&&setAdjust(null)}><form className="modal-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void perform(async()=>{await mutate({action:"adjust",code:adjust.code,delta:Number(f.get("delta")),note:String(f.get("note"))});setAdjust(null);await load();setToast("库存调整已记录。");});}}><div className="selected-sku"><Box size={22}/><div><strong>{adjust.name}</strong><code>{adjust.code}</code><small>当前库存：{number(adjust.quantity)} {adjust.unit}</small></div></div><label>调整数量<input name="delta" required type="number" step="1" placeholder="盘盈填正数，破损或减少填负数"/></label><label>调整原因<textarea required name="note" placeholder="说明退货、破损或其他库存差异"/></label><p className="muted">订单退货请使用 ERP 订单中的“核对 / 退货”，关联订单并防止重复回补。这里用于盘盈、破损等其他调整。</p><button className="button primary" disabled={busy}>保存调整</button></form></Modal>}
 </div>;
}
function InventoryState({product:p,rules,stocks}:{product:Product;rules:StockRule[];stocks:Map<string,PhysicalStock>}){const status=stockReadiness(p,rules,stocks),negative=p.stock_mode==="recipe"?rules.some(r=>r.sales_code===p.code&&(stocks.get(r.stock_code)?.quantity??0)<0):(p.quantity??0)<0;return <><Badge tone={status.ready?"green":"warm"}>{status.label}</Badge><small>{status.ready&&p.stock_mode!=="recipe"&&p.count_at!=null?"起算："+time(p.count_at):status.detail}</small>{negative&&<small className="accent">实物库存为负，请核对</small>}{p.quantity!=null&&p.quantity>=0&&p.quantity<=p.minimum&&<small className="accent">库存偏低</small>}</>;}
function MovementTable({rows,products,physical}:{rows:Data["movements"];products:Map<string,Product>;physical?:Map<string,PhysicalStock>}){return <div className="table-scroll"><table><thead><tr><th>商品 / 编码</th><th>动作</th><th className="numeric">库存变化</th><th>说明</th><th>记录时间</th></tr></thead><tbody>{rows.map(m=><tr key={m.id}><td><strong>{(m.kind==="physical"?physical?.get(m.code)?.name:products.get(m.code)?.name)||m.code}</strong><code>{m.code}</code></td><td><Badge>{m.type}</Badge>{m.kind==="physical"&&<small>共用实物 · {m.unit||stockUnit(physical?.get(m.code))}</small>}</td><td className={"numeric "+(m.delta<0?"negative":"positive")}>{m.type==="撤销盘点"?"恢复待盘点":<>{m.delta>0?"+":""}{number(m.delta)} {m.unit||(m.kind==="physical"?stockUnit(physical?.get(m.code)):products.get(m.code)?.unit??"")}</>}</td><td className="note-cell">{m.note}</td><td>{time(m.at)}</td></tr>)}</tbody></table></div>;}
function Pagination({count,page,size,setPage}:{count:number;page:number;size:number;setPage:(p:number)=>void}){const pages=Math.max(1,Math.ceil(count/size));return <div className="table-footer"><span>共 {number(count)} 项 · 每页 {size} 条</span><div><button className="icon-btn" aria-label="上一页" disabled={page<=1} onClick={()=>setPage(page-1)}><ChevronLeft size={17}/></button><span>{Math.min(page,pages)} / {pages}</span><button className="icon-btn" aria-label="下一页" disabled={page>=pages} onClick={()=>setPage(page+1)}><ChevronRight size={17}/></button></div></div>;}

