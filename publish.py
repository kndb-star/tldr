import argparse
import html
import re
import subprocess
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent

def inline(text):
    text = html.escape(text)
    text = re.sub(r'\[([^\]]+)\]\((https?://[^\s)]+)\)', r'<a href="\2" rel="noopener noreferrer">\1 ↗</a>', text)
    text = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', text)
    text = re.sub(r'(?<!\*)\*([^*]+)\*', r'<em>\1</em>', text)
    return text

def render(markdown):
    blocks = []
    for line in markdown.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith('#'):
            continue
        if line.startswith(('- ', '* ')):
            blocks.append('<article>' + inline(line[2:]) + '</article>')
        else:
            blocks.append('<p class="note">' + inline(line) + '</p>')
    if not blocks:
        raise ValueError('Briefing is empty')
    return '''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Morning Briefing</title><style>
:root{color-scheme:light; font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#182333;background:#f5f3ed}body{margin:0}main{max-width:760px;margin:0 auto;padding:70px 24px 90px}.eyebrow{font-size:.75rem;letter-spacing:.18em;text-transform:uppercase;color:#526a62;font-weight:700}h1{font-family:Georgia,serif;font-size:clamp(2.8rem,8vw,5rem);line-height:1;letter-spacing:-.04em;margin:16px 0 22px}.intro{color:#61706d;font-size:1.1rem}section{margin-top:46px;border-top:1px solid #ccd3cc}article{padding:25px 0;line-height:1.7;font-size:1.05rem;border-bottom:1px solid #ccd3cc}strong{color:#172d28}a{color:#12634f;text-underline-offset:3px}.note{color:#65726e;line-height:1.6}footer{margin-top:45px;color:#78827d;font-size:.85rem}</style></head><body><main><div class="eyebrow">A daily perspective</div><h1>Morning<br>Briefing<span style="color:#b0774c">.</span></h1><div class="intro">The tech stories that matter, in a few minutes.</div><section>''' + '\n'.join(blocks) + '''</section><footer>Sources are linked with each story. Times are shown as reported in the briefing.</footer></main></body></html>'''

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('input', type=Path)
    parser.add_argument('--push', action='store_true')
    args = parser.parse_args()
    text = args.input.read_text(encoding='utf-8')
    (ROOT / 'index.html').write_text(render(text), encoding='utf-8')
    if args.push:
        subprocess.run(['git','add','index.html'], cwd=ROOT, check=True)
        result = subprocess.run(['git','diff','--cached','--quiet'], cwd=ROOT)
        if result.returncode == 1:
            subprocess.run(['git','-c','user.name=Morning Briefing','-c','user.email=morning-briefing@users.noreply.github.com','commit','-m', 'Update morning briefing'], cwd=ROOT, check=True)
        elif result.returncode != 0:
            raise RuntimeError('Unable to inspect staged changes')
        subprocess.run(['git','push','origin','main'], cwd=ROOT, check=True)
    print('Briefing rendered' + (' and pushed' if args.push else ''))

if __name__ == '__main__':
    main()
