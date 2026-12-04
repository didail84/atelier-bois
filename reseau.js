'use strict';
/* Atelier Bois — imprimantes et scanners du réseau local
   - découverte automatique par mDNS / Bonjour (_ipp, _ipps, _uscan, _uscans) ;
   - impression directe IPP (IPP Everywhere, AirPrint, Mopria) quand l'imprimante accepte le PDF ;
   - numérisation eSCL (AirScan, Mopria Scan).
   Uniquement vers des adresses du réseau local. */
const dgram = require('dgram');
const http = require('http');
const https = require('https');
const os = require('os');

/* ---------- adresses autorisées ---------- */
function isLocal(host){
  if(!host) return false;
  if(/\.local\.?$/i.test(host)) return true;
  if(host==='localhost'||host==='::1') return true;
  const m=host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if(m){ const a=+m[1], b=+m[2]; return a===10||a===127||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===169&&b===254); }
  return /^(fe80|fc|fd)/i.test(host.replace(/^\[|\]$/g,''));
}

/* ---------- DNS (mDNS) ---------- */
function encName(name){ const parts=name.replace(/\.$/,'').split('.'); const bufs=parts.map(p=>{ const b=Buffer.from(p,'utf8'); return Buffer.concat([Buffer.from([b.length]),b]); }); return Buffer.concat([...bufs,Buffer.from([0])]); }
function buildQuery(names,qu){
  const h=Buffer.alloc(12); h.writeUInt16BE(0,0); h.writeUInt16BE(0,2); h.writeUInt16BE(names.length,4);
  const qs=names.map(n=>{ const t=Buffer.alloc(4); t.writeUInt16BE(12,0); t.writeUInt16BE(qu?0x8001:0x0001,2); return Buffer.concat([encName(n),t]); });
  return Buffer.concat([h,...qs]);
}
function readName(buf,off,depth=0){
  const labels=[]; let o=off, jumped=false, end=off;
  for(let guard=0;guard<128;guard++){
    if(o>=buf.length) throw new Error('nom tronqué');
    const len=buf[o];
    if(len===0){ if(!jumped) end=o+1; break; }
    if((len&0xC0)===0xC0){ if(o+1>=buf.length) throw new Error('pointeur tronqué'); const p=((len&0x3F)<<8)|buf[o+1]; if(!jumped) end=o+2; jumped=true; if(depth>20) throw new Error('boucle'); o=p; depth++; continue; }
    labels.push(buf.slice(o+1,o+1+len).toString('utf8')); o+=1+len;
  }
  return {name:labels.join('.'), end};
}
function parsePacket(buf){
  if(buf.length<12) return [];
  const qd=buf.readUInt16BE(4), an=buf.readUInt16BE(6), ns=buf.readUInt16BE(8), ar=buf.readUInt16BE(10);
  let o=12; for(let i=0;i<qd;i++){ o=readName(buf,o).end+4; }
  const out=[];
  for(let i=0;i<an+ns+ar;i++){
    const nm=readName(buf,o); o=nm.end; if(o+10>buf.length) break;
    const type=buf.readUInt16BE(o), len=buf.readUInt16BE(o+8); const rd=o+10; o=rd+len; if(o>buf.length) break;
    const rr={name:nm.name.toLowerCase(), rawName:nm.name, type};
    try{
      if(type===12) rr.data=readName(buf,rd).name;
      else if(type===33) rr.data={port:buf.readUInt16BE(rd+4), target:readName(buf,rd+6).name};
      else if(type===16){ const txt={}; let p=rd; while(p<rd+len){ const l=buf[p]; const s=buf.slice(p+1,p+1+l).toString('utf8'); const k=s.indexOf('='); if(k>0) txt[s.slice(0,k).toLowerCase()]=s.slice(k+1); else if(s) txt[s.toLowerCase()]=true; p+=1+l; } rr.data=txt; }
      else if(type===1) rr.data=[...buf.slice(rd,rd+4)].join('.');
      else continue;
    }catch(e){ continue; }
    out.push(rr);
  }
  return out;
}
const SERVICES=['_ipp._tcp.local','_ipps._tcp.local','_uscan._tcp.local','_uscans._tcp.local'];
function discover(timeout=2600){
  return new Promise(resolve=>{
    const recs=[], socks=[];
    const onMsg=m=>{ try{ recs.push(...parsePacket(m)); }catch(e){} };
    const mk=(port,join)=>{ try{
      const s=dgram.createSocket({type:'udp4',reuseAddr:true}); socks.push(s);
      s.on('error',()=>{}); s.on('message',onMsg);
      s.bind(port,()=>{ try{ s.setMulticastTTL(255); }catch(e){} if(join){ const ifs=Object.values(os.networkInterfaces()).flat().filter(i=>i&&i.family==='IPv4'&&!i.internal); try{ s.addMembership('224.0.0.251'); }catch(e){} ifs.forEach(i=>{ try{ s.addMembership('224.0.0.251',i.address); }catch(e){} }); } });
    }catch(e){} };
    mk(5353,true); mk(0,false);
    const send=qu=>socks.forEach(s=>{ try{ s.send(buildQuery(SERVICES,qu),5353,'224.0.0.251'); }catch(e){} });
    setTimeout(()=>send(true),100); setTimeout(()=>send(false),700); setTimeout(()=>send(true),1500);
    setTimeout(()=>{ socks.forEach(s=>{ try{ s.close(); }catch(e){} }); resolve(assemble(recs)); },timeout);
  });
}
function assemble(recs){
  const byName=t=>recs.filter(r=>r.type===t);
  const srv={}, txt={}, a={};
  byName(33).forEach(r=>srv[r.name]=r.data); byName(16).forEach(r=>txt[r.name]=Object.assign(txt[r.name]||{},r.data)); byName(1).forEach(r=>{ (a[r.name]=a[r.name]||new Set()).add(r.data); });
  const out=[], seen=new Set();
  byName(12).forEach(r=>{
    const svc=SERVICES.find(s=>r.name===s); if(!svc) return;
    const inst=String(r.data).toLowerCase(); if(seen.has(svc+inst)) return; seen.add(svc+inst);
    const s=srv[inst]; if(!s) return;
    const addrs=[...(a[s.target.toLowerCase()]||[])].filter(isLocal);
    const t=txt[inst]||{};
    out.push({service:svc.split('.')[0], secure:/s\._tcp$/.test(svc.slice(0,svc.indexOf('.local'))), name:String(r.data).split('._')[0], host:s.target, port:s.port, addr:addrs[0]||s.target, txt:t});
  });
  return out;
}

/* ---------- requêtes HTTP vers un appareil local ---------- */
function request({secure,host,port,path,method='GET',headers={},body=null,timeout=20000}){
  if(!isLocal(host)) return Promise.reject(new Error('Adresse hors du réseau local refusée'));
  return new Promise((resolve,reject)=>{
    const lib=secure?https:http;
    const req=lib.request({host,port,path,method,headers:Object.assign({Host:`${host}:${port}`},headers),timeout,rejectUnauthorized:false},res=>{
      const chunks=[]; res.on('data',c=>chunks.push(c)); res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)})); });
    req.on('timeout',()=>{ req.destroy(new Error('L’appareil ne répond pas (délai dépassé)')); });
    req.on('error',reject);
    if(body) req.write(body); req.end();
  });
}

/* ---------- IPP ---------- */
const TAG={op:0x01,job:0x02,end:0x03,printer:0x04,integer:0x21,boolean:0x22,enum:0x23,octet:0x30,dateTime:0x31,resolution:0x32,range:0x33,text:0x41,name:0x42,keyword:0x44,uri:0x45,charset:0x47,lang:0x48,mime:0x49};
function attr(tag,name,value){
  const vals=Array.isArray(value)?value:[value], parts=[];
  vals.forEach((v,i)=>{ const nm=i?Buffer.alloc(0):Buffer.from(name,'utf8'); let vb;
    if(tag===TAG.integer||tag===TAG.enum){ vb=Buffer.alloc(4); vb.writeInt32BE(v,0); } else if(tag===TAG.boolean){ vb=Buffer.from([v?1:0]); } else vb=Buffer.from(String(v),'utf8');
    const h=Buffer.alloc(3); h.writeUInt8(tag,0); h.writeUInt16BE(nm.length,1); const l=Buffer.alloc(2); l.writeUInt16BE(vb.length,0); parts.push(h,nm,l,vb); });
  return Buffer.concat(parts);
}
function ippEncode(op,id,groups){
  const h=Buffer.alloc(8); h.writeUInt8(2,0); h.writeUInt8(0,1); h.writeUInt16BE(op,2); h.writeInt32BE(id,4);
  const parts=[h]; groups.forEach(([gt,attrs])=>{ parts.push(Buffer.from([gt])); attrs.forEach(a=>parts.push(attr(...a))); }); parts.push(Buffer.from([TAG.end]));
  return Buffer.concat(parts);
}
function ippDecode(buf){
  if(buf.length<8) throw new Error('réponse IPP vide');
  const status=buf.readUInt16BE(2), groups=[]; let o=8, cur=null, last=null;
  while(o<buf.length){
    const t=buf[o]; o++;
    if(t===TAG.end) break;
    if(t<0x10){ cur={tag:t,attrs:{}}; groups.push(cur); continue; }
    const nl=buf.readUInt16BE(o); o+=2; const name=buf.slice(o,o+nl).toString('utf8'); o+=nl; const vl=buf.readUInt16BE(o); o+=2; const vb=buf.slice(o,o+vl); o+=vl;
    let v; if(t===TAG.integer||t===TAG.enum) v=vl===4?vb.readInt32BE(0):0; else if(t===TAG.boolean) v=!!vb[0]; else if(t===TAG.range) v=[vb.readInt32BE(0),vb.readInt32BE(4)]; else if(t===TAG.resolution) v=vb.length>=8?[vb.readInt32BE(0),vb.readInt32BE(4)]:null; else v=vb.toString('utf8');
    if(!cur) continue;
    if(nl){ last=name; cur.attrs[name]=[v]; } else if(last&&cur.attrs[last]) cur.attrs[last].push(v);
  }
  return {status,groups};
}
function ippTarget(dev){ const rp=(dev.txt&&dev.txt.rp)||'ipp/print'; return {secure:!!dev.secure,host:dev.addr||dev.host,port:dev.port||631,path:'/'+String(rp).replace(/^\//,''),uri:`${dev.secure?'ipps':'ipp'}://${dev.addr||dev.host}:${dev.port||631}/${String(rp).replace(/^\//,'')}`}; }
let REQ=1;
async function ippCall(dev,op,extraOp,job,data){
  const t=ippTarget(dev);
  const body=Buffer.concat([ippEncode(op,REQ++,[[TAG.op,[[TAG.charset,'attributes-charset','utf-8'],[TAG.lang,'attributes-natural-language','fr'],[TAG.uri,'printer-uri',t.uri],...extraOp]],...(job&&job.length?[[TAG.job,job]]:[])]),data||Buffer.alloc(0)]);
  const r=await request({secure:t.secure,host:t.host,port:t.port,path:t.path,method:'POST',headers:{'Content-Type':'application/ipp','Content-Length':body.length},body,timeout:60000});
  if(r.status!==200) throw new Error('L’imprimante a répondu HTTP '+r.status);
  return ippDecode(r.body);
}
async function printerInfo(dev){
  const r=await ippCall(dev,0x000B,[[TAG.keyword,'requested-attributes',['printer-make-and-model','document-format-supported','media-supported','sides-supported','print-color-mode-supported','printer-state','printer-state-reasons','printer-name']]]);
  const a=(r.groups.find(g=>g.tag===TAG.printer)||{attrs:{}}).attrs;
  return {model:(a['printer-make-and-model']||[])[0]||dev.name, formats:a['document-format-supported']||[], media:a['media-supported']||[], sides:a['sides-supported']||[], color:a['print-color-mode-supported']||[], state:(a['printer-state']||[])[0], reasons:a['printer-state-reasons']||[]};
}
async function ippPrint(dev,pdf,o={}){
  const info=await printerInfo(dev).catch(()=>null);
  if(info&&info.formats.length&&!info.formats.includes('application/pdf')) throw new Error('Cette imprimante n’accepte pas le PDF en direct : utilise l’impression par l’ordinateur.');
  const job=[];
  if(o.copies>1) job.push([TAG.integer,'copies',o.copies]);
  const sides=o.duplex?'two-sided-long-edge':'one-sided'; if(!info||!info.sides.length||info.sides.includes(sides)) job.push([TAG.keyword,'sides',sides]);
  const cm=o.color?'color':'monochrome'; if(!info||!info.color.length||info.color.includes(cm)) job.push([TAG.keyword,'print-color-mode',cm]);
  const media=o.size==='A3'?'iso_a3_297x420mm':'iso_a4_210x297mm'; if(!info||!info.media.length||info.media.includes(media)) job.push([TAG.keyword,'media',media]);
  const r=await ippCall(dev,0x0002,[[TAG.name,'requesting-user-name','Atelier Bois'],[TAG.name,'job-name',o.name||'Atelier Bois'],[TAG.mime,'document-format','application/pdf']],job,Buffer.from(pdf));
  if(r.status>0x00FF) throw new Error('Impression refusée par l’imprimante (code IPP 0x'+r.status.toString(16)+')');
  const ja=(r.groups.find(g=>g.tag===TAG.job)||{attrs:{}}).attrs;
  return {ok:true, job:(ja['job-id']||[])[0]||null, model:info&&info.model};
}

/* ---------- eSCL ---------- */
function esclBase(dev){ const rs=(dev.txt&&dev.txt.rs!=null)?String(dev.txt.rs):'eSCL'; return {secure:!!dev.secure,host:dev.addr||dev.host,port:dev.port||80,base:'/'+rs.replace(/^\/|\/$/g,'')}; }
const tagAll=(xml,t)=>[...xml.matchAll(new RegExp('<(?:\\w+:)?'+t+'>([^<]*)</(?:\\w+:)?'+t+'>','g'))].map(m=>m[1]);
async function scannerCaps(dev){
  const b=esclBase(dev); const r=await request({...b,path:b.base+'/ScannerCapabilities'});
  if(r.status!==200) throw new Error('Le scanner a répondu HTTP '+r.status);
  const x=r.body.toString('utf8');
  const sources=[]; if(/<(?:\w+:)?Platen>/.test(x)) sources.push('Platen'); if(/<(?:\w+:)?Adf>/.test(x)) sources.push('Feeder');
  const res=[...new Set(tagAll(x,'XResolution').map(Number).filter(n=>n>=75&&n<=1200))].sort((a,b)=>a-b);
  return {model:tagAll(x,'MakeAndModel')[0]||dev.name, sources:sources.length?sources:['Platen'], colors:[...new Set(tagAll(x,'ColorMode'))], resolutions:res.length?res:[150,300,600], formats:[...new Set(tagAll(x,'DocumentFormatExt').concat(tagAll(x,'DocumentFormat')))], maxW:+tagAll(x,'MaxWidth')[0]||2550, maxH:+tagAll(x,'MaxHeight')[0]||3508};
}
async function scan(dev,o={}){
  const caps=await scannerCaps(dev).catch(()=>null), b=esclBase(dev);
  const dpi=o.dpi||300, size=o.size==='A3'?[3508,4961]:o.size==='letter'?[2550,3300]:[2480,3508];
  const w=caps?Math.min(size[0],caps.maxW):size[0], h=caps?Math.min(size[1],caps.maxH):size[1];
  const fmt=o.format==='pdf'&&caps&&caps.formats.includes('application/pdf')?'application/pdf':'image/jpeg';
  const color=o.color===false?'Grayscale8':'RGB24', src=o.source==='Feeder'?'Feeder':'Platen';
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03" xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm">
<pwg:Version>2.0</pwg:Version>
<pwg:ScanRegions><pwg:ScanRegion><pwg:Height>${h}</pwg:Height><pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits><pwg:Width>${w}</pwg:Width><pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset></pwg:ScanRegion></pwg:ScanRegions>
<pwg:InputSource>${src}</pwg:InputSource>
<scan:ColorMode>${color}</scan:ColorMode>
<scan:XResolution>${dpi}</scan:XResolution><scan:YResolution>${dpi}</scan:YResolution>
<pwg:DocumentFormat>${fmt}</pwg:DocumentFormat><scan:DocumentFormatExt>${fmt}</scan:DocumentFormatExt>
</scan:ScanSettings>`;
  const r=await request({...b,path:b.base+'/ScanJobs',method:'POST',headers:{'Content-Type':'text/xml','Content-Length':Buffer.byteLength(xml)},body:xml});
  if(r.status===503) throw new Error('Scanner occupé : réessaie dans un instant.');
  if(r.status!==201&&r.status!==200) throw new Error('Numérisation refusée (HTTP '+r.status+')');
  let loc=r.headers.location||''; if(!loc) throw new Error('Le scanner n’a pas donné l’adresse du document');
  loc=loc.replace(/^https?:\/\/[^/]+/i,'');
  for(let i=0;i<30;i++){
    const d=await request({...b,path:loc.replace(/\/$/,'')+'/NextDocument',timeout:120000});
    if(d.status===200&&d.body.length) return {mime:d.headers['content-type']||fmt, data:d.body.toString('base64'), dpi, model:caps&&caps.model};
    if(d.status===503||d.status===404&&i<3){ await new Promise(r=>setTimeout(r,1000)); continue; }
    throw new Error('Récupération du document impossible (HTTP '+d.status+')');
  }
  throw new Error('Le scanner n’a pas rendu de document');
}

module.exports={discover,printerInfo,ippPrint,scannerCaps,scan,isLocal,_test:{buildQuery,parsePacket,ippEncode,ippDecode,assemble,encName}};
