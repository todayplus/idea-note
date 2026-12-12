"""웹앱(index.html·js·css)으로 크롬·웨일 확장앱을 만든다.

    python3 extension/build.py

결과: extension/chrome/, extension/whale/ (압축해제 로드용), extension/dist/*.zip (내려받기·스토어 업로드용)
      zip은 버전 이름(idea-note-chrome-1.0.0.zip)과 고정 이름(idea-note-chrome.zip) 두 가지 —
      홈페이지에는 고정 이름으로 연결하면 버전을 올려도 링크가 끊기지 않는다(둘 다 커밋).
버전은 js/config.js의 APP_VERSION 한 곳에서 바꾼다. 이 스크립트가 웹앱 sw.js의 캐시 버전도 맞춰 준다.
웹앱을 고친 뒤 이 스크립트를 다시 돌리면 확장앱도 같은 내용으로 바뀐다.
"""
import json
import re
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent   # extension/
APP = ROOT.parent                        # 저장소 루트(웹앱)
SHARED = ROOT / 'shared'
SLUG = 'idea-note'
VERSION = re.search(r"APP_VERSION\s*=\s*'([0-9.]+)'", (APP / 'js' / 'config.js').read_text(encoding='utf-8')).group(1)

NAME = '아이디어노트'
DESC = '떠오른 아이디어를 바로 적어 구글 드라이브에 .md 파일로 저장합니다. 선택한 글·링크·페이지를 우클릭으로 저장하고 대시보드로 관리하세요.'
ICONS = {s: f'icons/icon-{s}.png' for s in (16, 32, 48, 128)}

# 확장앱 ID 고정용 공개키 — 크롬·웨일 모두 ID가 gbckklpejlkapcppoobijiiocdfdkpap로 같아져서
# 구글 OAuth '승인된 리디렉션 URI'를 https://gbckklpejlkapcppoobijiiocdfdkpap.chromiumapp.org/ 하나만 등록하면 된다.
# (스토어에 올릴 때는 key를 빼고 올리고, 스토어가 준 새 ID의 리디렉션 URI를 추가 등록한다.)
KEY = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA2T3tmhXKhzRkx5hL6TtdkHYAjiDAuvkHgTubw8/uXkKplT2su0yKCyLruUQ2yqE+HkhfhHN9k37/Is6yKt7zqBFG8FGVo0Ly2t4LbKPBSLvj7eUm8zlkYzsLyhv8CVis5WBfL6RwBigAi8bOYSBEiIxFUrgyQ378kUdtl/Oy/TxXzPv+bbsQpT2YV87fMpbOtC1IO77gA+g7UWIjTU5gdN1QCjStvMMQvialMaRcQyOrk2X8GnCgzaILCi8DrC4TfsheYhXYN3rytltNzjbaYSHpFGY2xynGJFy2DODR78pg814+WuWp31HxNTSwbLMhb+rkGhWsYrqCSyrgnkG2nQIDAQAB'
EXT_ID = 'gbckklpejlkapcppoobijiiocdfdkpap'


def app_page(mode):
    html = (APP / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'\n<link rel="manifest"[^>]*>', '', html)
    html = re.sub(r'\n<link rel="apple-touch-icon"[^>]*>', '', html)
    html = html.replace('<html lang="ko">', f'<html lang="ko" data-mode="{mode}">', 1)
    assert not re.search(r'<script(?![^>]*\bsrc=)', html), '확장앱은 인라인 스크립트를 쓸 수 없습니다'
    return html


def manifest(target):
    m = {
        'manifest_version': 3,
        'name': NAME,
        'short_name': NAME,
        'version': VERSION,
        'description': DESC,
        'key': KEY,
        'icons': {str(k): v for k, v in ICONS.items()},
        'action': {
            'default_popup': 'popup.html',
            'default_title': '아이디어노트 — 빠른 메모 (Alt+Shift+M)',
            'default_icon': {'16': ICONS[16], '32': ICONS[32], '48': ICONS[48]},
        },
        'background': {'service_worker': 'background.js', 'type': 'module'},
        'permissions': ['identity', 'storage', 'contextMenus', 'activeTab', 'alarms', 'notifications'],
        'host_permissions': ['https://www.googleapis.com/*', 'https://oauth2.googleapis.com/*'],
        'commands': {
            '_execute_action': {'suggested_key': {'default': 'Alt+Shift+M'}, 'description': '빠른 메모 열기'},
        },
    }
    if target == 'chrome':
        # 크롬: 주소창 옆 아이콘(팝업) + 옆 패널(웹앱 전체를 좁은 화면으로)
        m['permissions'].append('sidePanel')
        m['side_panel'] = {'default_path': 'panel.html'}
        m['minimum_chrome_version'] = '116'
    return m


def sync_web_version():
    sw = APP / 'sw.js'
    s = sw.read_text(encoding='utf-8')
    s2 = re.sub(r"const VERSION = '[^']*';", f"const VERSION = '{VERSION}';", s, count=1)
    if s2 != s:
        sw.write_text(s2, encoding='utf-8')
        print(f'sw.js 캐시 버전 -> {VERSION}')
    missing = [p.name for p in sorted((APP / 'js').glob('*.js')) if f"'./js/{p.name}'" not in s2]
    if missing:
        print('주의: sw.js ASSETS에 빠진 파일(오프라인에서 안 열릴 수 있음):', ', '.join(missing))


def build():
    sync_web_version()
    dist = ROOT / 'dist'
    if dist.exists():
        shutil.rmtree(dist)
    dist.mkdir()
    for target in ('chrome', 'whale'):
        out = ROOT / target
        if out.exists():
            shutil.rmtree(out)
        out.mkdir()
        (out / 'app.html').write_text(app_page('tab'), encoding='utf-8')
        if target == 'chrome':
            (out / 'panel.html').write_text(app_page('panel'), encoding='utf-8')
        shutil.copytree(APP / 'js', out / 'js')
        shutil.copytree(APP / 'css', out / 'css')
        (out / 'icons').mkdir()
        for path in ICONS.values():
            shutil.copy(APP / path, out / path)
        for f in ('popup.html', 'popup.css', 'popup.js', 'background.js'):
            shutil.copy(SHARED / f, out / f)
        (out / 'manifest.json').write_text(json.dumps(manifest(target), ensure_ascii=False, indent=2), encoding='utf-8')
        zpath = dist / f'{SLUG}-{target}-{VERSION}.zip'
        with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED) as z:
            for f in sorted(out.rglob('*')):
                if f.is_file():
                    z.write(f, f.relative_to(out).as_posix())
        # 홈페이지(todayplus.github.io)에는 버전 번호 없는 고정 이름 zip을 건다
        shutil.copyfile(zpath, dist / f'{SLUG}-{target}.zip')
        print(f'{target}: {out.relative_to(APP)}  ->  {zpath.name} ({zpath.stat().st_size // 1024} KB)')
    print(f'확장앱 ID: {EXT_ID}')
    print(f'OAuth 승인된 리디렉션 URI: https://{EXT_ID}.chromiumapp.org/')


if __name__ == '__main__':
    build()
