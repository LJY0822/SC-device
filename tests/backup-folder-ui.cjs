const assert=require('node:assert/strict'), fs=require('fs');
const Settings={exportData(){}},Storage={db:{}},ProactiveScheduler={_exclusive:f=>f()};
const a=eval(fs.readFileSync(require('path').join(__dirname,'../scripts/sc-backup-volumes.js'),'utf8')+'\nSCVolumes');
const elements=new Map();
function node(){return {style:{},dataset:{},children:[],querySelectorAll(){return []},append(v){this.children.push(v)},replaceChildren(){this.children=[]},scrollIntoView(){},addEventListener(){}}}
const dialog={...node(),querySelector(k){if(!elements.has(k))elements.set(k,node());return elements.get(k)},querySelectorAll(){return [...elements.values()]}};
const SCUI={modal:async()=>dialog},document={createElement:node},window={};
const db={};Object.assign(a,{rows:()=>[],temp:()=>db,snapshot(){},build:()=>({createdAt:new Date(),scope:'full',volumes:[{size:1,index:0}]}),saveFolder(d){assert.equal(d,db);return 'saved'}});
(async()=>{
for(const supported of [true,false]){
 if(supported)window.showDirectoryPicker=async()=>{throw new DOMException('cancel','AbortError')};else delete window.showDirectoryPicker;
 await a.open();await elements.get('#scv-export').onclick();
 const buttons=elements.get('#scv-files').children.filter(b=>b.onclick);
 assert.equal(buttons.length,supported?3:2);
 if(supported){
 await buttons[0].onclick();assert.match(a.statusNode.textContent,/取消/);
 assert.equal(elements.get('#scv-export').disabled,false);
 window.showDirectoryPicker=async()=>({});
 await buttons[0].onclick();assert.equal(a.statusNode.textContent,'saved');
 }
}
console.log('PASS picker cancel, retry, active DB, fallback');
})();
