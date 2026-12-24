"""Turns published country datasets into quiz topics for the question bank.

Each theme has a script (tools/bank/<name>.py) that lists metrics; this module
ranks the countries, rejects topics that would be unfair to play (ties at the
cut-off, big countries missing, duplicates) and writes public/js/bank/data/<theme>.js.

Downloads are kept in $BANK_CACHE (default tools/bank/.cache, not committed).
"""
import io, json, math, os, re, subprocess, unicodedata, zipfile
from dataclasses import dataclass, field
from pathlib import Path
import pandas as pd
import requests

HERE = Path(__file__).resolve().parent
GAME = HERE.parent.parent
DATA = GAME / 'public/js/bank/data'
CACHE = Path(os.environ.get('BANK_CACHE', HERE / '.cache'))
CACHE.mkdir(parents=True, exist_ok=True)
TARGET = 500


def fetch(url, name, **kw):
    """Download once; return the cached path."""
    path = CACHE / name
    if not path.exists():
        r = requests.get(url, timeout=600, headers={'User-Agent': 'Mozilla/5.0'}, **kw)
        r.raise_for_status()
        path.write_bytes(r.content)
    return path


# ---------- Countries and scopes ----------

NAMES = dict(re.findall(r"^  \['([A-Z]{2})', [\"'](.+?)[\"'](?=[,\]])", (GAME / 'public/js/countries.js').read_text('utf8'), re.M))
assert len(NAMES) == 197, len(NAMES)
INFO = {c['cca2']: c for c in json.loads(
    fetch('https://raw.githubusercontent.com/mledoze/countries/master/countries.json', 'countries.json').read_text('utf8'))}
ISO3 = {INFO[c]['cca3']: c for c in NAMES}
ISO3.update({'XKX': 'XK', 'UNK': 'XK', 'OWID_KOS': 'XK', 'KSV': 'XK'})


def _norm(s):
    s = unicodedata.normalize('NFD', str(s))
    return re.sub(r'[^a-z]+', ' ', ''.join(ch for ch in s if not unicodedata.combining(ch)).lower().replace('&', 'and')).strip()


_BY_NAME = {}
for _c in NAMES:
    for _n in [NAMES[_c], INFO[_c]['name']['common'], INFO[_c]['name']['official'], *INFO[_c]['altSpellings']]:
        if len(_n) > 2:
            _BY_NAME.setdefault(_norm(_n), _c)
for _n, _c in {
    'usa': 'US', 'united states of america': 'US', 'uk': 'GB', 'great britain': 'GB', 'congo': 'CG', 'dr congo': 'CD',
    'democratic republic of congo': 'CD', 'congo dem rep': 'CD', 'congo rep': 'CG', 'ivory coast': 'CI', 'cape verde': 'CV',
    'burma': 'MM', 'swaziland': 'SZ', 'macedonia': 'MK', 'turkiye': 'TR', 'viet nam': 'VN', 'iran islamic republic of': 'IR',
    'republic of korea': 'KR', 'korea south': 'KR', 'korea north': 'KP', 'korea rep': 'KR',
    'democratic people s republic of korea': 'KP', 'lao people s democratic republic': 'LA', 'syrian arab republic': 'SY',
    'russian federation': 'RU', 'republic of moldova': 'MD', 'united republic of tanzania': 'TZ', 'china mainland': 'CN',
    'china taiwan province of': 'TW', 'chinese taipei': 'TW', 'the gambia': 'GM', 'the bahamas': 'BS', 'czech republic': 'CZ',
    'netherlands kingdom of the': 'NL', 'east timor': 'TL', 'micronesia country': 'FM', 'holy see': 'VA',
    'bolivia plurinational state of': 'BO', 'venezuela bolivarian republic of': 'VE', 'micronesia federated states of': 'FM',
    'united kingdom of great britain and northern ireland': 'GB', 'state of palestine': 'PS', 'brunei darussalam': 'BN',
}.items():
    _BY_NAME[_n] = _c


def code_of(name):
    """ISO2 code for an ISO3 code or a country name as datasets write it, else None."""
    if name in ISO3:
        return ISO3[name]
    return _BY_NAME.get(_norm(name))


def _where(**kw):
    (key, want), = kw.items()
    return {c for c in NAMES if INFO[c][key] in (want if isinstance(want, (set, list, tuple)) else [want])}


AFRICA, ASIA, EUROPE = _where(region='Africa'), _where(region='Asia'), _where(region='Europe') | {'XK'}
AMERICAS, OCEANIA = _where(region='Americas'), _where(region='Oceania')
_SPLIT = 'Russia counts as Europe; Turkey and the Caucasus count as Asia.'


@dataclass
class Scope:
    id: str
    label: str          # shown after the title: "Forest cover · Africa"
    where: str          # ends the description: "... in Africa"
    codes: set
    note: str = ''      # membership note, used only when it affects the answer
    disputed: set = field(default_factory=set)


SCOPES = {s.id: s for s in [
    Scope('world', '', '', set(NAMES)),
    Scope('africa', 'Africa', 'in Africa', AFRICA),
    Scope('asia', 'Asia', 'in Asia', ASIA, _SPLIT, {'RU', 'TR', 'GE', 'AM', 'AZ'}),
    Scope('europe', 'Europe', 'in Europe', EUROPE, _SPLIT, {'RU', 'TR', 'GE', 'AM', 'AZ'}),
    Scope('americas', 'the Americas', 'in the Americas', AMERICAS),
]}

# Players would expect these in most lists, so say so when a dataset lacks them.
NOTABLE = ('US CN IN JP DE GB FR IT BR CA RU KR AU ES MX ID TR NL SA CH PL TW BE SE AR IE AT TH IL AE SG NO VN PH MY DK '
           'BD IR PK CO EG NG ZA RO CL CZ FI PT PE KZ GR NZ IQ UA ET CD MM KE TZ SD UG DZ MA UZ KP SY YE VE CU AF').split()


# ---------- Formatting ----------

def _num(v, places):
    s = f'{abs(v):,.{places}f}'
    return ('−' if v < 0 and float(s.replace(',', '')) else '') + s


def _human(v, extra=0):
    for size, word in ((1e12, ' trillion'), (1e9, ' billion'), (1e6, ' million')):
        if abs(v) >= size:
            q = v / size
            return _num(q, (0 if abs(q) >= 100 else 1 if abs(q) >= 10 else 2) + extra) + word
    return _num(v, extra if abs(v) >= 100 or float(v).is_integer() else 1 + extra)


def render(fmt, v, extra=0):
    """'{h}' = 1.23 million style, '{0}'/'{1}'/'{2}' = fixed decimals."""
    if callable(fmt):
        return fmt(v)
    out = re.sub(r'\{(h|\d)\}', lambda m: _human(v, extra) if m[1] == 'h' else _num(v, int(m[1]) + extra), fmt)
    if out.startswith('$−'):
        out = '−$' + out[2:]
    # "1 match", not "1 matches": write the unit as "match(es)" / "win(s)".
    return re.sub(r'\((e?s)\)', '' if v == 1 else r'\1', out)


# ---------- Metrics ----------

@dataclass
class Metric:
    title: str                 # "Forest cover"
    what: str                  # completes "Highest ... in Africa."
    values: dict               # ISO2 -> number
    fmt: object
    source: str                # "FAO, 2022"
    adj: tuple = ('Highest', 'Lowest')
    dirs: str = 'both'         # 'top' | 'bottom' | 'both'
    scopes: tuple = ('world', 'africa', 'asia', 'europe', 'americas')
    note: str = ''             # extra sentence for the description
    family: str = ''           # metrics that nearly repeat each other (e.g. the same thing in two years)
    max_missing: int = 6       # reject a scope lacking more NOTABLE countries than this
    missing_note: bool = True  # False when absence means zero (e.g. medals)
    min_pool: int = 18         # countries with data a scope needs
    ties: int = 2              # longest allowed run of equal displayed values


def slug(text):
    text = unicodedata.normalize('NFD', text)
    text = re.sub('[\u0300-\u036f]', '', text).lower()
    return re.sub(r'^-|-$', '', re.sub(r'[^a-z0-9]+', '-', text))


def topic(m, scope, direction):
    """Build one topic, or return the reason it was rejected."""
    vals = {c: float(v) for c, v in m.values.items() if c in NAMES and v is not None and math.isfinite(float(v))}
    pool = {c: v for c, v in vals.items() if c in scope.codes}
    if len(pool) < m.min_pool:
        return 'few countries'
    missing = [c for c in NOTABLE if c in scope.codes and c not in pool]
    expected = sum(c in scope.codes for c in NOTABLE)
    if m.missing_note and len(missing) > (m.max_missing if scope.id == 'world' else min(m.max_missing, max(2, expected * 0.3))):
        return 'big gaps'
    top = direction == 'top'
    key = lambda c: (-pool[c] if top else pool[c], NAMES[c])
    order = sorted(pool, key=key)
    ten, eleventh = order[:10], order[10]
    if math.isclose(pool[ten[9]], pool[eleventh], rel_tol=1e-9):
        return 'tie at the cut-off'
    if top and pool[ten[9]] <= 0 and pool[ten[0]] > 0:
        return 'zeros in the top 10'
    best = None
    for extra in ((0, 1, 2) if not callable(m.fmt) else (0,)):
        shown = [render(m.fmt, pool[c], extra) for c in ten]
        run = longest = 1
        for a, b in zip(shown, shown[1:]):
            run = run + 1 if a == b else 1
            longest = max(longest, run)
        if best is None or longest < best[0]:
            best = (longest, shown)
        if longest == 1 or len({pool[c] for c in ten}) == len(set(shown)):
            break
    if best[0] > m.ties:
        return 'too many ties'
    title = m.title + (f' · {scope.label}' if scope.label else '')
    desc = f'{m.adj[0 if top else 1]} {m.what}{" " + scope.where if scope.where else ""}.'
    if m.note:
        desc += ' ' + m.note
    if scope.disputed:
        cut = pool[ten[9]]
        if any(c in ten or (c in vals and c not in scope.codes and (vals[c] >= cut if top else vals[c] <= cut)) for c in scope.disputed):
            desc += ' ' + scope.note
    if m.missing_note and missing:
        names = [NAMES[c] for c in missing]
        text = ' No data for ' + (names[0] if len(names) == 1 else ', '.join(names[:-1]) + ' or ' + names[-1]) + '.'
        if len(desc + text) > 200:
            return 'description too long'
        desc += text
    for label, text, limit in (('title', title, 60), ('description', desc, 200), ('source', m.source, 80)):
        if len(text) > limit:
            return f'{label} too long: {text}'
    if any(len(s) > 40 for s in best[1]):
        return 'value too long'
    return {'title': title, 'dir': direction, 'desc': desc, 'source': m.source, 'codes': ten, 'values': best[1],
            'scope': scope.id, 'family': m.family or m.title}


def taken_ids(theme):
    """Ids already used by the hand-written rounds and the other generated themes."""
    files = [p for p in (GAME / 'public/js/bank').glob('*.js') if p.name != 'index.js']
    ids = set()
    for p in files:
        for t, d in re.findall(r"title: '(.+?)',\s+direction: '(\w+)'", p.read_text('utf8')):
            ids.add(f'{d}-{slug(t)}')
    for p in DATA.glob('*.js'):
        if p.stem != theme:
            for line in p.read_text('utf8').splitlines():
                if line.startswith('['):
                    t, d, *_ = json.loads(line.rstrip(','))
                    ids.add(f'{d}-{slug(t)}')
    return ids


def build(theme, metrics, target=TARGET, verbose=True):
    """Pick `target` topics: every world list first, then regional ones spread evenly over metrics."""
    for m in metrics:
        assert not (m.adj[0] == 'Most' and m.what.startswith('number of')), f'"Most number of": {m.title}'
    ids, picked, reasons = taken_ids(theme), [], {}
    by_family = {}

    def attempt(m, sid, d):
        if len(picked) >= target or sid not in m.scopes or m.dirs not in ('both', d):
            return
        t = topic(m, SCOPES[sid], d)
        if isinstance(t, dict):
            tid = f"{d}-{slug(t['title'])}"
            twins = by_family.setdefault((t['family'], sid, d), [])
            if tid in ids:
                t = 'already in the bank'
            elif any(tuple(t['codes']) == tuple(p['codes']) for p in picked):
                t = 'same answers as another topic'
            elif any(len(set(t['codes']) & set(p['codes'])) >= 9 for p in twins):
                t = 'nearly repeats another topic'
        if isinstance(t, str):
            reasons.setdefault(t, []).append(f'{m.title} [{sid} {d}]')
            return
        ids.add(tid)
        twins.append(t)
        picked.append(t)

    for sid in ['world']:
        for d in ('top', 'bottom'):
            for m in metrics:
                attempt(m, sid, d)
    n_world = len(picked)
    for step in range(2 * max(len(m.scopes) for m in metrics)):
        for i, m in enumerate(metrics):
            combos = [(s, d) for d in ('top', 'bottom') for s in m.scopes if s != 'world']
            if step < len(combos):
                # Rotate so each metric starts with a different region and direction.
                attempt(m, *combos[(i * 5 + step * 3) % len(combos)] if len(combos) % 3 else combos[(i * 5 + step) % len(combos)])
    if verbose:
        print(f'{theme}: {len(picked)} topics from {len(metrics)} metrics ({n_world} worldwide)')
        for r, items in sorted(reasons.items(), key=lambda x: -len(x[1])):
            print(f'  {len(items):4} {r}: {", ".join(items[:4])}')
    DATA.mkdir(exist_ok=True)
    rows = [json.dumps([t['title'], t['dir'], t['desc'], t['source'],
                        '|'.join(f'{c} {v}' for c, v in zip(t['codes'], t['values']))], ensure_ascii=False) for t in picked]
    (DATA / f'{theme}.js').write_text(
        f'// Generated by tools/bank from public datasets; edit the metrics there, not this file.\n'
        f'// [title, direction, description, source, "code value|..." in rank order]\nexport default [\n'
        + ',\n'.join(rows) + ',\n];\n', 'utf8', newline='\n')
    if len(picked) < target:
        raise SystemExit(f'{theme}: only {len(picked)} of {target} topics; add metrics')
    return picked


# ---------- Common datasets ----------

def latest(frame, since=2015, share=0.85):
    """frame: rows = ISO2, columns = int years. Returns ({code: value}, 'year or range').

    Uses the newest single year with good coverage; otherwise each country's newest value.
    """
    f = frame[[y for y in frame.columns if y >= since]].dropna(how='all')
    if f.empty:
        return {}, str(since)
    counts = f.notna().sum()
    for y in sorted(f.columns, reverse=True):
        if counts[y] >= share * len(f):
            return f[y].dropna().to_dict(), str(y)
    used = f.notna().any()
    used = [y for y in f.columns if used[y]]
    return f.ffill(axis=1).iloc[:, -1].dropna().to_dict(), f'latest {used[0]}–{used[-1]}'


def _wb_file(name, zip_name, member):
    pkl = CACHE / f'{name}.pkl'
    if pkl.exists():
        return pd.read_pickle(pkl)
    path = fetch(f'https://databank.worldbank.org/data/download/{zip_name}', f'{name}.zip')
    with zipfile.ZipFile(path) as z:
        inner = next(n for n in z.namelist() if re.search(member, n))
        df = pd.read_csv(io.BytesIO(z.read(inner)), encoding='utf-8-sig')
    df['c'] = df['Country Code'].map(ISO3)
    df = df[df['c'].notna()]
    years = [c for c in df.columns if re.fullmatch(r'\d{4}', c)]
    out = df.set_index(['Indicator Code', 'c'])[years].astype('float32').dropna(how='all').sort_index()
    out.columns = [int(y) for y in years]
    out.to_pickle(pkl)
    df[['Indicator Code', 'Indicator Name']].drop_duplicates().to_csv(CACHE / f'{name}_names.csv', index=False)
    return out


_WB = {'WDI': ('WDI_CSV.zip', r'WDICSV\.csv$'), 'hnp': ('HNP_Stats_CSV.zip', r'HNP_StatsCSV\.csv$|HNP_StatsData\.csv$'),
       'edstats': ('EdStats_CSV.zip', r'EdStats(CSV|Data)\.csv$'), 'gender': ('Gender_Stats_CSV.zip', r'Gender_Stats(CSV|Data)\.csv$')}
_loaded = {}


def wb(code, db='WDI'):
    """World Bank series as a frame: rows = ISO2, columns = years."""
    if db not in _loaded:
        _loaded[db] = _wb_file(db, *_WB[db])
    return _loaded[db].loc[code]


def owid(slug_, column=None):
    """Our World in Data grapher series as a frame: rows = ISO2, columns = years."""
    path = fetch(f'https://ourworldindata.org/grapher/{slug_}.csv?csvType=full&useColumnShortNames=true', f'owid_{slug_}.csv')
    df = pd.read_csv(path)
    df.columns = [c.lower() if c.lower() in ('entity', 'code', 'year', 'day') else c for c in df.columns]
    df['c'] = df['code'].map(ISO3)
    df = df[df['c'].notna()]
    column = column or [c for c in df.columns if c not in ('entity', 'code', 'year', 'c', 'owid_region', 'world_region_according_to_owid')][0]
    out = df.pivot_table(index='c', columns='year', values=column, aggfunc='first')
    out.columns = [int(y) for y in out.columns]
    return out
