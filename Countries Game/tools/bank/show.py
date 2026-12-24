"""Print random topics to eyeball: python show.py health 20 [text filter]"""
import json, random, sys
import kit
sys.stdout.reconfigure(encoding='utf8')
rows = [json.loads(l.rstrip(',')) for l in (kit.DATA / f'{sys.argv[1]}.js').read_text('utf8').splitlines() if l.startswith('[')]
if len(sys.argv) > 3:
    rows = [r for r in rows if sys.argv[3].lower() in r[0].lower()]
for t, d, desc, src, a in random.sample(rows, min(int(sys.argv[2]), len(rows))):
    print(f'{d.upper()} {t} | {desc} | {src}\n   ', ', '.join(f"{kit.NAMES[x[:2]]} {x[3:]}" for x in a.split('|')))
