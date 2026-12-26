// usage: node graphics.js <repo root> <out dir>
const {chromium}=require('playwright'), fs=require('fs'), path=require('path')
const [repo,out]=process.argv.slice(2)
// store icon = site logo (same as the app icon), as a full square (Play rounds the corners itself)
const icon=fs.readFileSync(path.join(repo,'apps/web/app/icon.svg'),'utf8').replace('rx="128" ','')
  .replace(/(<rect[^>]*>)([\s\S]*)<\/svg>/,'$1<g transform="translate(0 -36)">$2</g></svg>') // centre the mark, same layout as the app icon
const feature=`<style>body{margin:0;width:1024px;height:500px;background:#f6f8ef;font-family:'Apple SD Gothic Neo',sans-serif;color:#162a20;position:relative;overflow:hidden}
.t{position:absolute;left:80px;top:100px}.n{font-size:34px;font-weight:800;color:#2f704f}h1{font-size:56px;line-height:1.32;margin:26px 0 24px;letter-spacing:-1.5px;font-weight:800}p{font-size:25px;margin:0;color:#4b5f53;font-weight:600}
.i{position:absolute;right:80px;top:130px;width:240px;height:240px;border-radius:54px;overflow:hidden}.i svg{width:100%;height:100%;display:block}.b{position:absolute;left:0;bottom:0;width:100%;height:12px;background:#2f704f}</style>
<div class="t"><div class="n">우리동네책</div><h1>읽고 싶은 그 책,<br>우리 동네 도서관에서</h1><p>책 검색 · 바코드 스캔 · 도서관 지도</p></div><div class="i">${icon}</div><div class="b"></div>`
;(async()=>{
 const b=await chromium.launch({channel:'chromium'})
 const shot=async(w,h,html,file)=>{const p=await b.newPage({viewport:{width:w,height:h}});await p.setContent(html);await p.evaluate(()=>document.fonts.ready);await p.screenshot({path:path.join(out,file)});await p.close()}
 await shot(512,512,`<style>body{margin:0}svg{display:block}</style>${icon}`,'icon-512.png')
 await shot(1024,500,feature,'feature-1024x500.png')
 await b.close()
})()
