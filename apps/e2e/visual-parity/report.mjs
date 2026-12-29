#!/usr/bin/env node
/** Turns <out>/report.json into <out>/gallery.html (relative image paths, so the folder can be published whole). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildGallery(out, threshold) {
  const rep = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  const th = threshold ?? rep.threshold ?? 0.5;
  const rows = rep.rows.map((r) => ({ ...r, pass: r.status === 'ok' && r.diffPct !== null && r.diffPct <= th }));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Visual parity</title>
<style>
:root{--bg:#f6f7f9;--fg:#1a1d23;--card:#fff;--bd:#d9dde3;--ok:#1a7f45;--bad:#c62828;--warn:#b26a00}
@media (prefers-color-scheme:dark){:root{--bg:#14161a;--fg:#e8eaee;--card:#1d2026;--bd:#363b44;--ok:#4cc27d;--bad:#ff6b6b;--warn:#f0b24a}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,sans-serif}
header{position:sticky;top:0;background:var(--card);border-bottom:1px solid var(--bd);padding:10px 16px;display:flex;gap:12px;flex-wrap:wrap;align-items:center;z-index:2}
select,button{font:inherit;padding:4px 8px}
main{padding:16px;display:grid;gap:16px}
.row{background:var(--card);border:1px solid var(--bd);border-radius:8px;padding:10px 12px}
.row h3{margin:0 0 8px;font-size:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline}
.pct{font-variant-numeric:tabular-nums;font-weight:700}.pass .pct{color:var(--ok)}.fail .pct{color:var(--bad)}
.tag{font-size:12px;padding:1px 6px;border:1px solid var(--bd);border-radius:10px}.warn{color:var(--warn)}
.imgs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.imgs figure{margin:0}.imgs figcaption{font-size:12px;opacity:.7}
.imgs img{width:100%;border:1px solid var(--bd);display:block;background:#888}
@media (max-width:800px){.imgs{grid-template-columns:1fr}}
</style>
<header><b>Visual parity</b> <span id="sum"></span>
<label>page <select id="fp"><option value="">all</option></select></label>
<label>role <select id="fr"><option value="">all</option></select></label>
<label>status <select id="fs"><option value="">all</option><option>pass</option><option>fail</option><option>height-mismatch</option><option>error</option><option>stub</option></select></label>
<label>vp <select id="fv"><option value="">all</option></select></label>
<label>theme <select id="ft"><option value="">all</option></select></label>
<span>threshold ${th}%</span></header><main id="m"></main>
<script>
const TH=${th};const rows=${JSON.stringify(rows)};
const uniq=k=>[...new Set(rows.map(r=>String(r[k])))].filter(x=>x!=='-'&&x!=='null');
for(const [id,k] of [['fp','page'],['fr','role'],['fv','vp'],['ft','theme']])for(const v of uniq(k))document.getElementById(id).add(new Option(v,v));
const st=r=>r.pass?'pass':r.status==='ok'?'fail':r.status;
function draw(){const f={page:fp.value,role:fr.value,vp:fv.value,theme:ft.value,s:fs.value};
const list=rows.filter(r=>(!f.page||r.page===f.page)&&(!f.role||r.role===f.role)&&(!f.vp||String(r.vp)===f.vp)&&(!f.theme||r.theme===f.theme)&&(!f.s||st(r)===f.s)).sort((a,b)=>(b.diffPct??-1)-(a.diffPct??-1));
const n=rows.filter(r=>r.pass).length;sum.textContent=n+' of '+rows.length+' pass';
m.innerHTML=list.map(r=>{const d=r.dir;const imgs=d?'<div class="imgs"><figure><figcaption>mock</figcaption><img loading="lazy" src="'+d+'/mock.png"></figure><figure><figcaption>app</figcaption><img loading="lazy" src="'+d+'/app.png"></figure><figure><figcaption>diff</figcaption><img loading="lazy" src="'+d+'/diff.png"></figure></div>':'';
return '<section class="row '+(r.pass?'pass':'fail')+'"><h3><span>'+r.id+'</span><span class="tag">'+r.page+'</span><span class="tag">'+r.role+'</span><span class="tag">'+r.vp+'</span><span class="tag">'+r.theme+'</span><span class="pct">'+(r.diffPct===null?'-':r.diffPct+'%')+'</span><span class="tag '+(r.status==='ok'?'':'warn')+'">'+st(r)+'</span>'+(r.mockH!==r.appH&&r.mockH?'<span class="tag warn">height mock '+r.mockH+' / app '+r.appH+'</span>':'')+'<span>'+(r.title||'')+'</span></h3>'+(r.error?'<p class="warn">'+r.error+'</p>':'')+imgs+'</section>'}).join('')}
for(const e of [fp,fr,fv,ft,fs])e.onchange=draw;draw();
</script></html>`;
  fs.writeFileSync(path.join(out, 'gallery.html'), html);
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'out'));
  buildGallery(out, process.argv[3] ? Number(process.argv[3]) : undefined);
  console.log(path.join(out, 'gallery.html'));
}
