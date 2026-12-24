"""List Our World in Data columns and coverage: python probe.py slug [slug ...]"""
import sys
import pandas as pd
import kit
for s in sys.argv[1:]:
    try:
        p = kit.fetch(f'https://ourworldindata.org/grapher/{s}.csv?csvType=full&useColumnShortNames=true', f'owid_{s}.csv')
        d = pd.read_csv(p); d.columns = [c.lower() if c.lower() in ('entity', 'code', 'year', 'day') else c for c in d.columns]
        d = d[d.code.isin(kit.ISO3)]
        t = d[d.year == d.year.max()] if 'year' in d else d
        print(s, f'{d.year.min()}-{d.year.max()}' if 'year' in d else 'daily', {c: int(d[d[c].notna()].code.nunique()) for c in d.columns[3:]}, 'last yr n', len(t))
    except Exception as e:
        print(s, 'ERR', repr(e)[:100])
