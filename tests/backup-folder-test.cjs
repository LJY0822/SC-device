const fs=require('fs'),assert=require('assert/strict');
const Settings={exportData(){}},Storage={db:{objectStoreNames:['notes']},gzipBlob:async()=>null};
const a=eval(fs.readFileSync(require('path').join(__dirname,'../scripts/sc-backup-volumes.js'),'utf8')+'\nSCVolumes');
const save=(db,root)=>a.saveFolder(db,root,a.get(db,'meta','manifest'));
const temp=()=>({rows:new Map(),entries:new Map(),meta:new Map(),volumes:new Map(),close(){}});
Object.assign(a,{temp,get:(d,s,k)=>d[s].get(JSON.stringify(k)),put:(d,s,v,k)=>d[s].set(JSON.stringify(k??(s==='rows'?[v.store,v.key]:v.id??v.index)),v),rows:(d,s)=>d[s].values()});
(async()=>{
const d=temp(),files=new Map(),root={getDirectoryHandle:async()=>({getFileHandle:async n=>({getFile:async()=>files.get(n)||new File([],n),createWritable:async()=>({write:async b=>files.set(n,new File([b],n)),close(){}})})})};
let n=52201;
a.put(d,'meta',{format:a.format,scope:'full',backupId:crypto.randomUUID(),counts:{notes:n},stores:['notes'],localStorage:{test:'test'}},'manifest');
for(let i=0;i<n;i++)a.put(d,'rows',{key:String(i),store:'notes',value:{id:String(i),photo:i===0?new Blob([new Uint8Array(2200000)]):null}});
const m=await a.build(d,1048576);
const dir=await root.getDirectoryHandle();
const interrupted={getDirectoryHandle:async()=>({
  getFileHandle(name){
    if(name===m.volumes[2].filename) throw Error('disk full');
    return dir.getFileHandle(name);
  }
})};
await assert.rejects(save(d,interrupted),/disk full/);
assert.equal(files.size,2);
const first=files.get(m.volumes[0].filename);
console.log(await save(d,root));
assert.equal(files.get(m.volumes[0].filename),first);
assert.ok([...files.keys()].at(-1).endsWith('.scmanifest.json'));
await save(d,root);
const stage=await a.stageFiles(Array.from(files.values()));
assert.equal(stage.db.rows.size,n);assert.equal(a.get(stage.db,'rows',['notes','0']).value.photo.size,2200000);
assert.equal(a.get(stage.db,'meta','localStorage').test,'test');
files.set(m.volumes[0].filename,new File(['bad'],m.volumes[0].filename));
await assert.rejects(save(d,root,a),/同名/);
console.log('PASS',n,'rows, media, settings, repeated save, corruption');
})();
