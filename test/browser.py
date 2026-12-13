"""Run with Python, Playwright and Chromium. No external requests needed."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import os

from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


root = Path(__file__).resolve().parents[1]
http = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(root)))
Thread(target=http.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:' + str(http.server_port) + '/'
errors = []


def fits(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    box = page.locator('#field').bounding_box()
    assert abs(box['width'] * 4 - box['height'] * 3) < 1, box
    for selector in ['.hud', '#field', '.controls']:
        box = page.locator(selector).bounding_box()
        assert box['y'] >= 0 and box['y'] + box['height'] <= page.viewport_size['height'] + 1, box


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    for w, h in [(320, 568), (375, 760), (740, 360), (1280, 800)]:
        page = browser.new_page(viewport={'width': w, 'height': h}, has_touch=True, is_mobile=w < 800)
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.set_default_timeout(4000)
        page.goto(url + '?route=scifi')
        assert '星間回廊' in page.inner_text('#routes [aria-pressed=true]')
        page.tap('#routes button:first-child')
        page.tap('#start')
        page.wait_for_function('elapsedTicks > 2 && INPUT.shot')
        fits(page)
        page.tap('#fire')
        page.wait_for_function('!INPUT.shot')
        page.keyboard.down('KeyZ')
        page.keyboard.down('KeyD')
        page.keyboard.down('Shift')
        page.wait_for_function('INPUT.slow && INPUT.shot && PLAYER.world.x >= 308')
        for key in ['KeyZ', 'KeyD', 'Shift']:
            page.keyboard.up(key)
        page.tap('#bomb')
        page.wait_for_function('GAME_STATS.bombs === 1 && pulseTicks === 0')
        page.tap('#pause')
        assert '一時停止' == page.inner_text('#result')
        frozen = page.evaluate('elapsedTicks')
        page.wait_for_timeout(100)
        assert page.evaluate('elapsedTicks') == frozen
        page.tap('#next')
        page.wait_for_function('CURRENT_STATE===STATE.PLAY')

        # Relative drag in CSS pixels on a scaled canvas, followed by pointer release.
        box = page.locator('#field').bounding_box()
        x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
        before = page.evaluate('PLAYER.world.x')
        session = page.context.new_cdp_session(page)
        for name, delta in [('touchStart', 0), ('touchMove', -35)]:
            session.send('Input.dispatchTouchEvent', {'type': name, 'touchPoints': [{'x': x+delta, 'y': y}]})
        page.wait_for_function('x => PLAYER.world.x < x-10', arg=before)
        session.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_function('INPUT.target === null')
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        page.wait_for_selector('#dialog')
        page.keyboard.press('Escape')
        page.wait_for_function('CURRENT_STATE===STATE.PLAY')
        page.evaluate('''() => {
            addScore(45670);
            GAME_STATS.lives = 1;
            PLAYER.grace = 0;
            playerHit();
        }''')
        page.wait_for_selector('#result:text("ゲームオーバー")')
        page.tap('#next')
        page.wait_for_function('GAME_STATS.lives === 3 && GAME_STATS.bombs === 2')
        page.keyboard.press('KeyP')
        page.tap('#menu')
        page.reload()
        assert int(page.inner_text('#best')) == 0
        page.tap('#routes button:first-child')
        assert int(page.inner_text('#best')) >= 45670
        page.keyboard.press('Digit4')
        page.wait_for_function("GameData.CurrentPack.lab")
        page.evaluate('''() => {
            STAGE.waveId=3; enterWave(); STAGE.timer=520;
        }''')
        page.wait_for_selector('#result:text("航路クリア")')
        page.tap('#menu')
        print(w, h, 'OK')
        page.close()

    page = browser.new_page()
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.add_init_script("""Object.defineProperty(window, 'localStorage', {
      get() { throw new Error('blocked storage'); }
    });""")
    page.goto(url)
    page.click('#sound')
    page.click('#start')
    page.wait_for_function('GAME_STATS.score > 0')
    page.click('#pause')
    page.click('#menu')
    assert int(page.inner_text('#best')) > 0
    page.goto(url + 'test/collision_test.html')
    assert page.inner_text('#result').startswith('PASS')
    browser.close()
http.shutdown()
assert not errors, errors
print('Storage fallback and collision test OK')
