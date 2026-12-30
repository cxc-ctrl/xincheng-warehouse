import {isConfirmedPrint} from '../lib/order-review-filters';
import {digitOrderIssue} from '../lib/order-issues';
import type {DigitFulfillment} from '../lib/digit-colors';

export default function OrderIssue({choice}:{choice:DigitFulfillment|undefined}){
 if(choice?.historical_counted)return <div className="order-issue"><strong>已包含在后续盘点中</strong><small>无需再次盘点或补扣库存，历史订单保留。</small></div>;
 if(choice?.status==='print'&&choice.reason==='产品中心数码打印自动归入核算，无需仓库安排生产'){
  return <div className="order-issue printed"><strong>数码打印</strong><small>按产品中心规则核算</small></div>;
 }
 if(choice?.status==='print')return <div className="order-issue printed"><strong>{isConfirmedPrint(choice)?"已确认打印":"打印方式待确认"}</strong><small>{isConfirmedPrint(choice)?"仓库已确认 · 不扣现货":"历史打印记录，未找到人工确认信息"}</small></div>;
 const issue=digitOrderIssue(choice);
 return issue?<div className={'order-issue '+issue.tone}><strong>{issue.label}</strong><small>{issue.detail}</small></div>:null;
}
