import type {InventoryRow, StockRule} from "../lib/model";
import {Pencil} from "lucide-react";

type SaleLink = {code: string; name: string; perUnit?: number};
type Props = {
 row: InventoryRow;
 rules: StockRule[];
 busy: boolean;
 mixedCodes?: ReadonlySet<string>;
 onEdit: (code: string) => void;
 onEditMixed?: (code: string) => void;
};

function SalesLinkList({items, label, editLabel, unit, busy, onEdit}: {
 items: SaleLink[]; label: string; editLabel: string; unit: string; busy: boolean; onEdit?: (code: string) => void;
}){
 if(!items.length)return null;
 return <details className="inventory-sales-links">
  <summary>{items.length} 个{label}</summary>
  <ul>{items.map(item=><li key={item.code}>
   <span>{item.name}</span><code>{item.code}</code>
   <div className="inventory-sale-footer">
    <small>每卖1份，扣 {item.perUnit??"—"} {unit}</small>
    {onEdit&&<button type="button" className="text-btn inventory-sale-edit" disabled={busy} aria-label={`${editLabel} ${item.code}`} onClick={()=>onEdit(item.code)}><Pencil size={14}/>编辑</button>}
   </div>
  </li>)}</ul>
 </details>;
}

export default function InventorySalesLinks({row,rules,onEdit,busy,mixedCodes,onEditMixed}:Props){
 if(row.kind!=="physical")return <small>本 SKU 独立库存</small>;
 if(row.code.startsWith("DIGIT-")&&/cm数字贴/.test(row.name))return <small>内部颜色库存 · 按订单备注和仓库确认扣减</small>;
 if(!row.sales_codes.length)return <small>暂无关联销售规格</small>;
 const amounts=new Map(rules.filter(rule=>rule.stock_code===row.code).map(rule=>[rule.sales_code,rule.per_unit]));
 const items=row.sales_codes.map((code,i)=>({code,name:row.sales_names[i]||code,perUnit:amounts.get(code)})).sort((a,b)=>(a.perUnit??0)-(b.perUnit??0));
 return <>
  <SalesLinkList items={items.filter(item=>!mixedCodes?.has(item.code))} label="单款销售规格" editLabel="编辑销售规格" unit={row.unit} busy={busy} onEdit={onEdit}/>
  <SalesLinkList items={items.filter(item=>mixedCodes?.has(item.code))} label="混搭关联" editLabel="编辑混搭关联" unit={row.unit} busy={busy} onEdit={onEditMixed}/>
 </>;
}
