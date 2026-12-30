const {assert,load,root}=require('./isolated-harness.cjs');
const {transparentDigitColor}=load(root+'/lib/transparent-digit-color.ts');
const order=(buyer_remark='',seller_remark='')=>({buyer_remark,seller_remark,spec:'透明数字贴直径3厘米1–30各1个',title:'透明数字贴'});
for(const note of ['','要白色字体','白字白圈','蓝色，白色','黑字黑圈', '黑圈黑字','黑色','黑字','透明黑色','透明底黑字','发黑色，谢谢','要黑圈 黑字','不改颜色','红字发票','运单号: 红色','顺丰，红色胶带','不要红色，发黑色']){
 assert.equal(transparentDigitColor(order(note)).status,'stock',note);
}
for(const [buyer,seller,color] of [
 ['红色','','红色'], ['', '蓝字','蓝色'], ['透明5cm要红色','','红色'], ['黑圈红字','','红色'],
 ['红色字','顺丰快递','红色'], ['透明底荧光绿色','','荧光绿色'], ['不要黑色，改成蓝色','','蓝色'], ['要蓝','','蓝色'],
 ['','红色【流星｜11-13 08:43:21】','红色']
]){
 const choice=transparentDigitColor(order(buyer,seller));
 assert.equal(choice.status,'print',buyer||seller);
 assert(choice.reason.startsWith('数字贴自动转打印：')&&choice.reason.includes(color),choice.reason);
 assert(choice.color.length>0);
}
for(const [buyer,seller] of [['换个颜色',''],['不要黑色',''],['','颜色待定'],['黑色','颜色待定']]){
 assert.equal(transparentDigitColor(order(buyer,seller)).status,'pending',buyer||seller);
}
for(const [buyer,seller] of [['黄字字体','透明深黄'],['红色','黑色'],['黑色','蓝字'],['蓝字','红色'],['红色或待定','颜色待定']]){
 const choice=transparentDigitColor(order(buyer,seller));
 assert.equal(choice.status,'print',buyer+' / '+seller);
 assert(choice.color.includes(buyer)&&choice.color.includes(seller),choice.color);
 assert.match(choice.color,/打印前核对颜色/);
 assert.match(choice.reason,/^数字贴自动转打印：/);
}
assert.match(transparentDigitColor(order('红色或蓝色')).color,/红色或蓝色.*打印前核对颜色/);
assert.equal(transparentDigitColor(order('普通款红底白字，透明款黑色'),true).status,'stock');
assert.equal(transparentDigitColor(order('红底白字 黄底黑字 蓝底白字 白底黑字   透明黑色'),true).status,'stock');
assert.equal(transparentDigitColor(order('红底白字，透明款黑色'),true).status,'stock');
assert.equal(transparentDigitColor(order('要红底白字'),true).status,'pending');
assert.equal(transparentDigitColor(order('普通款红色，透明要蓝色'),true).status,'print');
assert.equal(transparentDigitColor(order('蓝字透明底'),true).status,'print');
assert.equal(transparentDigitColor(order('透明3cm要红色，透明5cm要黑色'),true).status,'print');
assert.equal(transparentDigitColor(order('透明5cm要红色，透明3cm要黑色'),true).status,'stock');
assert.equal(transparentDigitColor(order('透明3cm要1-40红色'),true).status,'pending');
assert.equal(transparentDigitColor(order('普通数字贴要红色'),true).status,'stock');
assert.equal(transparentDigitColor(order('蓝字'),true).status,'pending');
assert.equal(transparentDigitColor(order('透明款蓝色','透明款黑色'),true).status,'print');
assert.equal(transparentDigitColor(order('黑圈红字','红字')).color,'黑圈红字；红字');
console.log('PASS: transparent digit colors from buyer and seller, default black, clear custom color, and mixed-order note scope');
