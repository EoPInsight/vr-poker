import asyncio, sys, os
from playwright.async_api import async_playwright
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NM=os.path.join(ROOT,'node_modules')
async def route(r):
    u=r.request.url
    if 'cdn.jsdelivr.net/npm/three@0.170.0/' in u:
        path=u.split('three@0.170.0/')[1]
        await r.fulfill(path=os.path.join(NM,'three',path), content_type='application/javascript')
    elif 'webxr-input-profiles' in u: await r.abort()
    else: await r.continue_()
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-gl=swiftshader','--enable-unsafe-swiftshader','--no-sandbox'])
        ctx=await b.new_context(viewport={'width':1100,'height':700})
        await ctx.route('**/*', route)
        errs=[]
        pages=[]
        for i in range(2):
            pg=await ctx.new_page(); pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            await pg.goto('http://localhost:8765/?local=1&code=1234'); pages.append(pg)
        h,g=pages
        await h.fill('#name','원준'); await h.click('#btn-host')
        await g.fill('#name','형'); await g.fill('#code','1234'); await g.click('#btn-join')
        await asyncio.sleep(1.5)
        get=lambda pg: pg.evaluate('JSON.parse(JSON.stringify(window.__vrpoker.view))')
        vh=await get(h); vg=await get(g)
        print('host view', vh['phase'], vh['players'][0]['hole'], vh['players'][1]['hole'], 'toAct', vh['toAct'])
        print('guest view', vg['phase'], vg['players'][0]['hole'], vg['players'][1]['hole'])
        # 몇 판 자동 진행: 차례인 쪽이 콜/체크
        for step in range(60):
            for pg in pages:
                v=await get(pg)
                if v['phase'] in ('handover','gameover'):
                    await pg.evaluate("window.__vrpoker.press('next')"); await asyncio.sleep(0.3); break
                if v['legal']['can']:
                    btn = 'call' if step%5 else ('raise' if v['legal']['canRaise'] else 'call')
                    await pg.evaluate(f"window.__vrpoker.press('{btn}')"); await asyncio.sleep(0.3); break
        vh=await get(h); print('after', vh['handNo'], 'hands', [p['stack'] for p in vh['players']], vh['phase'])
        # 쇼다운 장면 찍기
        for _ in range(40):
            v=await get(h)
            if v['phase']=='handover' and v['result'] and v['result']['type']=='showdown': break
            for pg in pages:
                v=await get(pg)
                if v['phase'] in ('handover','gameover'): await pg.evaluate("window.__vrpoker.press('next')"); await asyncio.sleep(0.3); break
                if v['legal']['can']: await pg.evaluate("window.__vrpoker.press('call')"); await asyncio.sleep(0.3); break
        await asyncio.sleep(1)
        await h.screenshot(path='/tmp/host.png'); await g.screenshot(path='/tmp/guest.png')
        # 다음 판 시작 후 내 차례 화면
        await h.evaluate("window.__vrpoker.press('next')"); await asyncio.sleep(1)
        await g.screenshot(path='/tmp/guest2.png')
        print('errors', errs[:10])
        await b.close()
asyncio.run(main())
