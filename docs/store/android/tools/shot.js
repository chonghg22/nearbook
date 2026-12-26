// 사용: BOOK=/book/<isbn> node shot.js <출력 폴더>  (playwright@1.58.2, 먼저 python3 y4m.py 로 cam.y4m 생성). 운영 사이트를 순서대로 한 번씩 연다.
const {chromium}=require('playwright')
const out=process.argv[2], only=process.argv.slice(3)
const B='https://www.near-book.com'
const cover=`<svg xmlns="http://www.w3.org/2000/svg" width="180" height="270" viewBox="0 0 180 270"><rect width="180" height="270" fill="#eef1ec"/><g transform="translate(66,111) scale(2)" fill="none" stroke="#9aa59c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></g></svg>`
;(async()=>{
 const b=await chromium.launch({channel:'chromium',args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+__dirname+'/cam.y4m']})
 const c=await b.newContext({viewport:{width:432,height:768},deviceScaleFactor:2.5,isMobile:true,hasTouch:true,locale:'ko-KR',timezoneId:'Asia/Seoul',serviceWorkers:'block',permissions:['camera'],
  userAgent:'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36'})
 await c.route('**/*',r=>{const u=new URL(r.request().url())
  // no analytics or ads from capture visits
  if(u.pathname.startsWith('/api/analytics')||/analytics\.near-book|googlesyndication|doubleclick|googleads|google-analytics|adtrafficquality|fundingchoices/.test(u.host))return r.abort()
  // third-party book covers are replaced by a neutral placeholder
  const src=u.pathname==='/_next/image'?u.searchParams.get('url')||'':u.href
  if(/aladin\.co\.kr|pstatic\.net\/bookinfo|shopping-phinf|bookthumb|nl\.go\.kr|data4library|\/cover/i.test(src)&&r.request().resourceType()==='image')return r.fulfill({contentType:'image/svg+xml',body:cover})
  return r.continue()})
 const p=await c.newPage()
 const pages=[['01-home','/'],['02-search','/search?q='+encodeURIComponent('아몬드')],['03-book',null],['04-libraries','/libraries'],['05-scan','/scan'],['06-explore','/explore']]
 let book
 for(const [n,path] of pages){
  if(only.length&&!only.includes(n))continue
  await p.goto(B+(path||process.env.BOOK),{waitUntil:'load',timeout:45000})
  await p.waitForTimeout(5000)
  if(n==='02-search'){book=await p.$eval('a[href^="/book/"]',a=>a.getAttribute('href')).catch(()=>null);console.log('BOOK',book)}
  if(n==='03-book'){await p.getByText('주변 도서관 보유 현황').first().evaluate(e=>scrollTo(0,e.getBoundingClientRect().top+scrollY-68));await p.waitForTimeout(4000)}
  await p.screenshot({path:`${out}/${n}.png`})
  console.log(n,p.url(),await p.evaluate(()=>[...document.images].filter(i=>i.getBoundingClientRect().top<innerHeight&&i.getBoundingClientRect().width>40).map(i=>i.currentSrc.slice(0,80))))
  await p.waitForTimeout(2000)
 }
 await b.close()
})()
