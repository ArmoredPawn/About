"""Geography topics: capitals, cities, borders, coasts, terrain, land use and airports."""
import html, json, re, zipfile
from functools import lru_cache
import numpy as np
import pandas as pd
from kit import INFO, ISO3, Metric, NAMES, SCOPES, Scope, build, code_of, fetch, latest, wb

M = []
ALL = ('world', 'africa', 'asia', 'europe', 'americas')
REGIONAL = ALL[1:]
LANDLOCKED = {c for c in NAMES if INFO[c]['landlocked']}
# No land borders, or sharing an island with another country (Australia counts as a continent).
ISLANDS = {c for c in NAMES if not INFO[c]['landlocked'] and not INFO[c]['borders'] and c != 'AU'} | {
    'GB', 'IE', 'HT', 'DO', 'ID', 'TL', 'PG', 'BN', 'CY'}

# ---------- Data loaders (nature.py and regions.py use some of these too) ----------

CIA = 'CIA World Factbook, 2026'
NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'


@lru_cache(None)
def factbook():
    """ISO2 -> the country's final CIA World Factbook page."""
    path = fetch('https://codeload.github.com/factbook/factbook.json/zip/refs/heads/master', 'factbook.zip')
    out = {}
    with zipfile.ZipFile(path) as z:
        for n in z.namelist():
            if not re.search(r'/[a-z-]+/[a-z]{2}\.json$', n):
                continue
            d = json.loads(z.read(n))
            forms = d.get('Government', {}).get('Country name', {})
            for form in ('conventional short form', 'conventional long form'):
                name = html.unescape(re.split(r'<|\(|;(?! ?d)', html.unescape(forms.get(form, {}).get('text', '')))[0]).strip()
                code = 'DO' if name == 'The Dominican' else code_of(name) if name and name != 'none' else None
                if code:
                    out.setdefault(code, d)
                    break
    assert len(out) == 196, sorted(set(NAMES) - set(out))  # Palestine is split between two pages
    return out


def fb(*path):
    """First number in a Factbook field, e.g. fb('Geography', 'Coastline')."""
    out = {}
    for c, d in factbook().items():
        for key in path:
            d = d.get(key, {}) if isinstance(d, dict) else {}
        m = re.match(r'[^0-9-]*(-?[\d,]*\.?\d+)( million)?', d.get('text', '')) if d else None
        if m:
            out[c] = float(m[1].replace(',', '')) * (1e6 if m[2] else 1)
    return out


@lru_cache(None)
def fao(name):
    """A FAOSTAT bulk file with an ISO2 column (mainland China, not the wider "China" total)."""
    path = fetch(f'https://bulks-faostat.fao.org/production/{name}_E_All_Data_(Normalized).zip', f'faostat_{name}.zip')
    with zipfile.ZipFile(path) as z:
        df = pd.read_csv(z.open(next(n for n in z.namelist() if 'All_Data' in n)), encoding='utf-8', low_memory=False)
    m49 = {INFO[c]['ccn3']: c for c in NAMES if INFO[c].get('ccn3')}
    df['c'] = df['Area Code (M49)'].astype(str).str.strip("'").str.zfill(3).map(m49)
    return df[df.c.notna()]


def fao_frame(name, item, element, **where):
    d = fao(name)
    d = d[(d.Item == item) & (d.Element == element)] if item else d[d.Element == element]
    for k, v in where.items():
        d = d[d[k] == v]
    return d.pivot_table(index='c', columns='Year', values='Value', aggfunc='first')


@lru_cache(None)
def geonames():
    """Towns of 500+ people and all capitals, without districts of bigger cities."""
    cols = 'id name ascii alt lat lon fc fcode c cc2 a1 a2 a3 a4 pop elev dem tz mod'.split()
    with zipfile.ZipFile(fetch('https://download.geonames.org/export/dump/cities500.zip', 'geonames_cities500.zip')) as z:
        d = pd.read_csv(z.open('cities500.txt'), sep='\t', names=cols, keep_default_na=False, low_memory=False, quoting=3)
    return d[~d.fcode.isin(['PPLX', 'PPLQ', 'PPLH', 'PPLW', 'PPLCH'])]


@lru_cache(None)
def population():
    path = fetch('https://download.geonames.org/export/dump/countryInfo.txt', 'geonames_countryInfo.txt')
    rows = [l.split('\t') for l in path.read_text('utf8').splitlines() if l and l[0] != '#']
    pop, _ = latest(wb('SP.POP.TOTL'))
    return {r[0]: float(r[7]) for r in rows if r[0] in NAMES} | pop


@lru_cache(None)
def capitals():
    """ISO2 -> GeoNames row of the capital."""
    g = geonames()
    out = {r.c: r for r in g[g.fcode == 'PPLC'].itertuples() if r.c in NAMES}
    # No capital is flagged for the first two because Jerusalem's status is disputed.
    # Equatorial Guinea's government is still moving from Malabo to the new Ciudad de la Paz.
    for c, name in (('IL', 'Jerusalem'), ('PS', 'Ramallah'), ('GQ', 'Malabo')):
        out[c] = next(g[(g.c == c) & (g.name == name)].itertuples())
    assert len(out) == 197
    return out


def km(a, b):
    """Great-circle distance; b may hold arrays."""
    la1, lo1, la2, lo2 = (np.radians(x) for x in (a[0], a[1], b[0], b[1]))
    h = np.sin((la2 - la1) / 2) ** 2 + np.cos(la1) * np.cos(la2) * np.sin((lo2 - lo1) / 2) ** 2
    return 12742 * np.arcsin(np.sqrt(h))


@lru_cache(None)
def outlines():
    """ISO2 -> (lat, lon) arrays of every point on the country's outline, from Natural Earth."""
    d = json.loads(fetch(NE + 'ne_10m_admin_0_countries.geojson', 'ne_admin0_10m.geojson').read_text('utf8'))
    # Leave out far-flung islands and overseas regions, so France means France in Europe. (south, north, west, east)
    keep = {'FR': (40, 52, -6, 10), 'NO': (57, 72, 0, 40), 'NL': (50, 54, 3, 8), 'ES': (35, 45, -10, 5), 'PT': (36, 43, -10, -6),
            'EC': (-6, 2, -82, -74), 'CL': (-57, -17, -77, -66), 'NZ': (-48, -34, 166, 180), 'AU': (-44, -9, 112, 154), 'ZA': (-36, -22, 16, 33), 'US': (24, 72, -180, 180),
            'BR': (-34, 6, -75, -34.5)}
    rings = {}
    for f in d['features']:
        p, g = f['properties'], f['geometry']
        c = {'Somaliland': 'SO', 'Northern Cyprus': 'CY'}.get(p['ADMIN'], p['ISO_A2_EH'])
        for poly in ([g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']):
            ring = np.array(poly[0], float)
            s, n, w_, e = keep.get(c, (-90, 90, -180, 180))
            hawaii = c == 'US' and ring[:, 1].mean() < 30 and abs(ring[:, 0].mean()) > 140
            if c in NAMES and s <= ring[:, 1].mean() <= n and w_ <= ring[:, 0].mean() <= e and not hawaii:
                rings.setdefault(c, []).append(ring)
    return {c: (np.concatenate(r)[:, 1], np.concatenate(r)[:, 0]) for c, r in rings.items()}


@lru_cache(None)
def segments(name):
    d = json.loads(fetch(NE + f'ne_10m_{name}.geojson', f'ne_10m_{name}.geojson').read_text('utf8'))
    lines = []
    for f in d['features']:
        g = f['geometry']
        if g:
            lines += [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
    lines = [np.array(l, float)[:, :2] for l in lines]
    a, b = np.concatenate([l[:-1] for l in lines]), np.concatenate([l[1:] for l in lines])
    return a[:, 0], a[:, 1], b[:, 0], b[:, 1]


def nearest(point, segs):
    """Distance in km from a point to the closest line segment (flat map centred on the point)."""
    lat, lon = point
    k = np.cos(np.radians(lat)) * 111.32
    ax, ay, bx, by = segs
    wrap = lambda x: (x - lon + 180) % 360 - 180
    ax, bx, ay, by = wrap(ax) * k, wrap(bx) * k, (ay - lat) * 110.57, (by - lat) * 110.57
    ok = np.abs(ax - bx) < 5000
    ax, ay, dx, dy = ax[ok], ay[ok], (bx - ax)[ok], (by - ay)[ok]
    t = np.clip(-(ax * dx + ay * dy) / np.maximum(dx * dx + dy * dy, 1e-12), 0, 1)
    x, y = ax + t * dx, ay + t * dy
    i = np.argmin(x * x + y * y)
    return float(km(point, (lat + y[i] / 110.57, lon + x[i] / k)))


@lru_cache(None)
def un_cities():
    path = fetch('https://population.un.org/wup/assets/Download/Cities/WUP2025-DB-DEGURBA-Cities-Population-Surface-Data.csv.gz', 'wup2025_cities.csv.gz')
    d = pd.read_csv(path, low_memory=False, keep_default_na=False, na_values=[''])
    d = d.rename(columns={'ISO2_Code': 'c', 'PWCent_Latitude': 'lat', 'PWCent_Longitude': 'lon'})
    return d[d.c.isin(NAMES)]


@lru_cache(None)
def airports():
    d = pd.read_csv(fetch('https://davidmegginson.github.io/ourairports-data/airports.csv', 'ourairports_airports.csv'), keep_default_na=False)
    d = d.rename(columns={'iso_country': 'c'})
    d['m'] = pd.to_numeric(d.elevation_ft, errors='coerce') * 0.3048
    return d[d.c.isin(NAMES) & (d.type != 'closed')]


def ratio(a, b, k=1):
    return {c: k * a[c] / b[c] for c in a if b.get(c)}


# ---------- Metrics ----------

for _id, _label, _where, _codes in [
        ('landlocked', 'landlocked countries', 'among landlocked countries', LANDLOCKED),
        ('islands', 'island countries', 'among island countries', ISLANDS),
        ('coastal', 'countries with a coast', 'among countries with a coast', set(NAMES) - LANDLOCKED)]:
    SCOPES[_id] = Scope(_id, _label, _where, _codes)

LL, IS = REGIONAL + ('landlocked',), REGIONAL + ('islands',)
ALL_LL, ALL_IS, EVERY = ALL + ('landlocked',), ALL + ('islands',), ALL + ('landlocked', 'islands')
LONG, BIG, FAR = ('Longest', 'Shortest'), ('Largest', 'Smallest'), ('Furthest from', 'Closest to')
MOST, POPULOUS = ('Most', 'Fewest'), ('Most populous', 'Least populous')
NORTH = ('Furthest north,', 'Furthest south,')
FULL = dict(missing_note=False)  # every country that qualifies is covered


def add(title, what, values, fmt, source, **kw):
    M.append(Metric(title, what, values, fmt, source, **kw))


def w(code, title, what, fmt, src, since=2015, **kw):
    vals, when = latest(wb(code), since)
    add(title, what, vals, fmt, f'{src} via World Bank, {when}', **kw)


def lat_text(v):
    return f'{abs(v):.2f}° {"N" if v >= 0 else "S"}'


def lon_text(v):
    return f'{abs(v):.2f}° {"E" if v >= 0 else "W"}'


def people_text(v):
    return f'{v / 1e6:.2f} million' if v >= 1e6 else f'{v:,.0f}'


def cities_text(v):
    return f'{v:,.0f} {"city" if v == 1 else "cities"}'


def borders_and_coast():
    F = lambda *p: fb('Geography', *p)
    pop, area = population(), F('Area', 'total ')
    coast = {c: v for c, v in F('Coastline').items() if c not in LANDLOCKED}
    # Cuba and Cyprus only border foreign military bases.
    border = {c: v for c, v in F('Land boundaries', 'total').items() if v > 0 and c not in ('CU', 'CY')}
    add('Coastline length', 'coastlines', coast, '{0} km', CIA, adj=LONG, scopes=IS, **FULL)
    add('Land border length', 'total land borders', border, '{0} km', CIA, adj=LONG, scopes=LL, **FULL)
    add('Coastline for the country’s size', 'coastlines compared with the country’s area', ratio(coast, area, 1000), '{1} km per 1,000 km²', CIA,
        adj=LONG, scopes=ALL_IS, **FULL)
    add('Coastline per person', 'coastlines per person', ratio(coast, pop, 1000), '{1} m per person', CIA, adj=LONG, scopes=ALL_IS, **FULL)
    add('Coast as a share of all borders', 'share of the outer edge that is coast, among countries with both a coast and a land border',
        {c: 100 * coast[c] / (coast[c] + border[c]) for c in coast if c in border}, '{1}%', CIA, scopes=('world',), **FULL)

    single, average = {}, {}
    for c, d in factbook().items():
        text = d['Geography'].get('Land boundaries', {}).get('border countries', {}).get('text', '')
        found = [float(x.replace(',', '')) for x in re.findall(r'(\d[\d,]*(?:\.\d+)?) km', re.sub(r'\(.*?\)', '', text))]
        if found and c in border:
            single[c], average[c] = max(found), sum(found) / len(found)
    add('Longest border with one neighbour', 'land border with a single neighbour', single, '{0} km', CIA, adj=LONG, dirs='top', scopes=ALL_LL, **FULL)
    add('Average length per land border', 'average length of the border with each neighbour', average, '{0} km', CIA, adj=LONG, scopes=ALL_LL, **FULL)
    add('Land border for the country’s size', 'land borders compared with the country’s area', ratio(border, area, 1000), '{1} km per 1,000 km²', CIA,
        adj=LONG, scopes=ALL_LL, **FULL)

    near = {c: [ISO3[b] for b in INFO[c]['borders'] if b in ISO3] for c in NAMES}
    near = {c: n for c, n in near.items() if n}
    size = {c: INFO[c]['area'] for c in NAMES}
    MLE = 'mledoze countries dataset'
    add('Number of neighbouring countries', 'countries sharing a land border', {c: len(n) for c, n in near.items()}, '{0} neighbour(s)',
        MLE, adj=MOST, scopes=ALL_LL, dirs='top', ties=6, **FULL)
    around = {c: sum(pop[x] for x in n) for c, n in near.items()}
    add('People living in neighbouring countries', 'combined population of all land neighbours', around, '{h}', f'{MLE} and World Bank', scopes=ALL_LL, **FULL)
    add('Area of neighbouring countries', 'combined area of all land neighbours', {c: sum(size[x] for x in n) for c, n in near.items()},
        '{h} km²', MLE, adj=BIG, scopes=ALL_LL, **FULL)
    add('Outnumbered by the neighbours', 'number of people in neighbouring countries for each resident', ratio(around, pop), '{1} per resident',
        f'{MLE} and World Bank', scopes=ALL_LL, **FULL)

    water = F('Area', 'water')
    add('Inland water area', 'area of lakes, rivers and reservoirs', water, '{h} km²', CIA, adj=BIG, dirs='top', scopes=ALL_LL, **FULL)
    add('Share of the country that is water', 'share of the area covered by lakes, rivers and other inland water', ratio(water, area, 100), '{1}%', CIA,
        dirs='top', scopes=ALL_LL, **FULL)


def terrain():
    def height(field):
        out = {}
        for c, d in factbook().items():
            text = d['Geography'].get('Elevation', {}).get(field, {}).get('text', '')
            m = re.search(r'(-?\d[\d,]*(?:\.\d+)?) ?m\b', text) or re.search(r'(-?\d[\d,]{2,})\s*$', text)
            if m:
                out[c] = float(m[1].replace(',', ''))
        return out

    peak, mean, low = height('highest point'), height('mean elevation'), height('lowest point')
    add('Highest point', 'elevation of the tallest peak', peak, '{0} m', CIA, scopes=IS + ('landlocked',), max_missing=3)
    add('Average elevation', 'average height above sea level', mean, '{0} m', CIA, scopes=LL, max_missing=12)
    add('Highest peak above the average elevation', 'gap between the highest peak and the average elevation',
        {c: peak[c] - mean[c] for c in peak if c in mean}, '{0} m', CIA, adj=BIG, max_missing=12)
    add('Lowest point', 'level reached by the lowest point', low, '{0} m', CIA, scopes=('landlocked',), **FULL)
    add('Highest and lowest point gap', 'difference in height between the highest and lowest points',
        {c: peak[c] - low[c] for c in peak if c in low}, '{0} m', CIA, adj=BIG, scopes=ALL_LL, max_missing=6)

    kw = dict(dirs='top', scopes=ALL_IS, max_missing=8)
    w('AG.LND.EL5M.ZS', 'Land below 5 metres', 'share of land less than 5 metres above sea level', '{1}%', 'CIESIN', **kw)
    w('EN.POP.EL5M.ZS', 'People living below 5 metres', 'share of people living less than 5 metres above sea level', '{1}%', 'CIESIN', **kw)
    share, when = latest(wb('AG.LND.EL5M.ZS'))
    land, _ = latest(wb('AG.LND.TOTL.K2'))
    add('Area of low-lying land', 'area of land less than 5 metres above sea level', {c: v * land[c] / 100 for c, v in share.items() if c in land},
        '{h} km²', f'CIESIN via World Bank, {when}', adj=BIG, **kw)
    share, when = latest(wb('EN.POP.EL5M.ZS'))
    add('Number of people below 5 metres', 'number of people living less than 5 metres above sea level',
        {c: v * population()[c] / 100 for c, v in share.items()}, people_text, f'CIESIN via World Bank, {when}', **kw)


def extremes():
    points, SRC = outlines(), 'Natural Earth'
    kw = dict(note='Distant islands and overseas regions are not counted.', scopes=EVERY, **FULL)
    north, south = {c: p[0].max() for c, p in points.items()}, {c: p[0].min() for c, p in points.items()}
    add('Northernmost point', 'measured at the northernmost point of each country', north, lat_text, SRC, adj=NORTH, **kw)
    add('Southernmost point', 'measured at the southernmost point of each country', south, lat_text, SRC, adj=NORTH, **kw)
    add('North to south extent', 'distance from the northernmost to the southernmost point', {c: (north[c] - south[c]) * 111.2 for c in north},
        '{0} km', SRC, adj=LONG, **kw)
    span = {}
    for c, (_, lon) in points.items():
        s = np.sort(np.unique(lon))
        span[c] = 360 - np.append(np.diff(s), s[0] + 360 - s[-1]).max()  # the widest gap is the way round the back
    add('East to west extent', 'spread of longitude from the westernmost to the easternmost point', span, '{1}°', SRC, adj=('Widest', 'Narrowest'), **kw)
    add('Furthest point from the capital', 'distance from the capital to the furthest point of the country',
        {c: float(km((r.lat, r.lon), points[c]).max()) for c, r in capitals().items()}, '{0} km', f'{SRC} and GeoNames', adj=LONG, **kw)


def capital_topics():
    SRC, caps = 'GeoNames', {c: (r.lat, r.lon) for c, r in capitals().items()}
    add('Capital city latitude', 'of all the capital cities', {c: p[0] for c, p in caps.items()}, lat_text, SRC, adj=('Furthest north', 'Furthest south'),
        scopes=IS + ('landlocked',), **FULL)
    add('Capital city longitude', 'of all the capital cities', {c: p[1] for c, p in caps.items()}, lon_text, SRC, adj=('Furthest east', 'Furthest west'),
        scopes=('world', 'africa', 'asia', 'americas', 'landlocked'), **FULL)
    add('Capital city elevation', 'capital cities above sea level', {c: r.dem for c, r in capitals().items()}, '{0} m', SRC, scopes=IS + ('landlocked',), dirs='top', **FULL)

    others = {c: sorted((float(km(caps[c], caps[o])), o) for o in caps if o != c) for c in caps}
    add('Distance to the nearest other capital', 'distance from the capital to the nearest foreign capital', {c: v[0][0] for c, v in others.items()},
        '{0} km', SRC, adj=LONG, scopes=EVERY, **FULL)
    add('Average distance to all other capitals', 'average distance from the capital to every other capital',
        {c: sum(d for d, _ in v) / len(v) for c, v in others.items()}, '{0} km', SRC, adj=LONG, **FULL)
    for r in (1000, 2000, 5000):
        add(f'Foreign capitals within {r:,} km', f'foreign capitals within {r:,} km of its own', {c: sum(d <= r for d, _ in v) for c, v in others.items()},
            '{0} capital(s)', SRC, adj=MOST, dirs='both' if r == 5000 else 'top', ties=4, scopes=('world',), **FULL)
    near = {c: [others_d for others_d, o in others[c] if INFO[o]['cca3'] in INFO[c]['borders'] or (o == 'XK' and 'UNK' in INFO[c]['borders'])] for c in caps}
    near = {c: n for c, n in near.items() if n}
    add('Furthest neighbouring capital', 'distance to the furthest capital of a land neighbour', {c: max(n) for c, n in near.items()}, '{0} km', SRC,
        adj=LONG, scopes=ALL_LL, **FULL)
    add('Closest neighbouring capital', 'distance to the closest capital of a land neighbour', {c: min(n) for c, n in near.items()}, '{0} km', SRC,
        adj=LONG, scopes=ALL_LL, dirs='top', **FULL)

    BOTH, coast, border = 'GeoNames and Natural Earth', segments('coastline'), segments('admin_0_boundary_lines_land')
    sea = {c: nearest(p, coast) for c, p in caps.items()}
    add('Capital distance from the sea', 'distance from the capital to the nearest sea coast', sea, '{0} km', BOTH, adj=LONG, dirs='top',
        scopes=ALL_LL + ('coastal',), **FULL)
    add('Capital closest to the sea', 'distance from the capital to the nearest sea coast', sea, '{0} km', BOTH, adj=LONG, dirs='bottom', scopes=('landlocked',), **FULL)
    add('Capital distance from a foreign border', 'distance from the capital to the nearest land border', {c: nearest(caps[c], border) for c in near},
        '{1} km', BOTH, adj=LONG, scopes=ALL_LL, **FULL)

    regional = {'London': 'africa', 'Paris': 'africa', 'New York': 'europe', 'Tokyo': 'asia', 'Rome': 'africa', 'Dubai': 'asia', 'Moscow': 'europe',
                'Mumbai': 'asia', 'Miami': 'americas', 'Singapore': 'asia', 'Istanbul': 'europe', 'Los Angeles': 'americas', 'Cairo': 'africa'}
    g = geonames()
    for city, cc in [('London', 'GB'), ('Paris', 'FR'), ('New York', 'US'), ('Tokyo', 'JP'), ('Sydney', 'AU'), ('Rome', 'IT'), ('Cairo', 'EG'),
                     ('Moscow', 'RU'), ('Dubai', 'AE'), ('Singapore', 'SG'), ('Rio de Janeiro', 'BR'), ('Mumbai', 'IN'), ('Cape Town', 'ZA'),
                     ('Los Angeles', 'US'), ('Istanbul', 'TR'), ('Beijing', 'CN'), ('Mexico City', 'MX'), ('Nairobi', 'KE'), ('Honolulu', 'US'),
                     ('Lagos', 'NG'), ('Buenos Aires', 'AR'), ('Miami', 'US'), ('Reykjavik', 'IS'), ('Kathmandu', 'NP'), ('Auckland', 'NZ'),
                     ('Bangkok', 'TH'), ('Vancouver', 'CA'), ('Jerusalem', 'IL'), ('Lima', 'PE'), ('Casablanca', 'MA'), ('Manila', 'PH'),
                     ('Panama City', 'PA'), ('Anchorage', 'US'), ('Hong Kong', 'HK'), ('Tashkent', 'UZ'), ('Perth', 'AU')]:
        r = g[(g.c == cc) & g.name.isin([city, city + ' City', 'Reykjavík' if cc == 'IS' else city])].sort_values('pop').iloc[-1]
        add(f'Capital distance from {city}', f'{city}, measured from each capital city',
            {c: float(km((r.lat, r.lon), p)) for c, p in caps.items() if c != cc}, '{0} km', SRC, adj=FAR,
            note=f'{"The " if cc in ("GB", "US", "AE", "PH") else ""}{NAMES[cc]} itself is not counted.' if cc in NAMES else '',
            scopes=('world',) + ((regional[city],) if city in regional else ()), family='distance', **FULL)


def city_topics():
    d, UN = un_cities(), 'UN World Urbanization Prospects 2025'
    now, pop = d[(d.Year == 2025) & (d.Pop >= 50)], population()
    size = {c: g.sort_values('Pop', ascending=False) for c, g in now.groupby('c')}
    nth = lambda n: {c: g.Pop.iloc[n - 1] * 1000 for c, g in size.items() if len(g) >= n}
    first, second = nth(1), nth(2)
    big = dict(adj=POPULOUS, dirs='top', note='A city here includes its built-up surroundings.')
    add('Largest city population', 'cities, counting only the largest in each country', first, people_text, UN, scopes=EVERY, **big)
    add('Second-largest city population', 'second-largest cities', second, people_text, UN, scopes=ALL_LL, **big, **FULL)
    add('Third-largest city population', 'third-largest cities', nth(3), people_text, UN, **big, **FULL)
    add('Tenth-largest city population', 'tenth-largest cities', nth(10), people_text, UN, **big, **FULL)
    add('Share living in the largest city', 'share of the population living in the largest city', 
        {c: v for c, v in ratio(first, pop, 100).items() if v <= 100}, '{1}%', UN, scopes=EVERY)
    add('How far the biggest city leads', 'number of times larger the biggest city is than the second', ratio(first, second), '{1} times', UN, dirs='top', scopes=ALL_LL, **FULL)
    for n, label in ((100, '100,000'), (500, '500,000'), (1000, '1 million'), (5000, '5 million')):
        add(f'Cities of over {label} people', f'cities with more than {label} people', {c: int((g.Pop > n).sum()) for c, g in size.items()}, cities_text, UN,
            adj=MOST, dirs='top', scopes=ALL_LL if n < 1000 else ALL, ties=4, **FULL)
    per = {c: 1e6 * len(g) / pop[c] for c, g in size.items() if pop[c] >= 1e6}
    add('Cities for the population', 'cities of over 50,000 people for every million residents', per, '{2} per million', UN, adj=MOST,
        note='Only countries with over 1 million people.', **FULL)
    million = {c: 1e5 * g.Pop[g.Pop > 1000].sum() / pop[c] for c, g in size.items() if (g.Pop > 1000).any()}
    add('People living in cities of over 1 million', 'share of people living in cities of over 1 million', {c: v for c, v in million.items() if v <= 100},
        '{1}%', UN, dirs='top', **FULL)
    add('Total area of cities', 'combined area of all cities', {c: g.AREA_km2.sum() for c, g in size.items()}, '{h} km²', UN, adj=BIG, dirs='top', scopes=ALL_LL)
    add('Largest city by area', 'cities by area', {c: g.AREA_km2.max() for c, g in size.items()}, '{h} km²', UN, adj=BIG, scopes=ALL_LL, dirs='top')
    add('City crowding', 'average number of people per km² in cities', {c: 1000 * g.Pop.sum() / g.AREA_km2.sum() for c, g in size.items()}, '{0} per km²', UN, scopes=ALL_LL)
    add('City building space per person', 'area of buildings per person in cities', {c: 1000 * g.BU_km2.sum() / g.Pop.sum() for c, g in size.items()},
        '{1} m²', UN, adj=BIG)
    large = now[now.Pop >= 100].groupby('c').lat
    add('Northernmost large city', 'measured by the northernmost city of over 100,000 people', large.max().to_dict(), lat_text, UN,
        adj=NORTH, dirs='top', scopes=('world', 'europe', 'asia', 'americas'), **FULL)
    add('Southernmost large city', 'measured by the southernmost city of over 100,000 people', large.min().to_dict(), lat_text, UN,
        adj=NORTH, dirs='bottom', scopes=('world', 'africa', 'asia', 'americas'), **FULL)
    add('Distance between the two largest cities', 'distance between the two largest cities',
        {c: float(km((g.lat.iloc[0], g.lon.iloc[0]), (g.lat.iloc[1], g.lon.iloc[1]))) for c, g in size.items() if len(g) > 1},
        '{0} km', UN, adj=LONG, dirs='top', scopes=ALL_LL, **FULL)

    # The UN flags several cities per country (Dar es Salaam as well as Dodoma), so match the capital by position.
    # Naypyidaw is so spread out that the UN's method finds only a small town there.
    cap, elsewhere = {}, {c: g.Pop.iloc[0] * 1000 for c, g in size.items() if c == 'AU'}  # Canberra is not in the UN's list
    for c, g in size.items():
        flagged = g[g.Capital != 0]
        away = km((capitals()[c].lat, capitals()[c].lon), (flagged.lat.to_numpy(), flagged.lon.to_numpy()))
        if len(away) and away.min() < 30 and c != 'MM':
            cap[c] = flagged.iloc[int(away.argmin())]
            rest = g.Pop[g.City_Code != cap[c].City_Code]
            if len(rest):
                elsewhere[c] = rest.max() * 1000
    cap = pd.DataFrame(cap.values(), index=cap.keys())
    main = (cap.Pop * 1000).to_dict()
    add('Capital city population', 'capital cities', main, people_text, UN, scopes=EVERY, **big)
    add('Share living in the capital', 'share of the population living in the capital city', 
        {c: v for c, v in ratio(main, pop, 100).items() if v <= 100}, '{1}%', UN, scopes=EVERY)
    add('Capital city density', 'average number of people per km² in the capital', cap.Pop_density.to_dict(), '{0} per km²', UN, scopes=ALL_LL)
    add('Capitals outgrown by another city', 'number of times larger the biggest city is than the capital',
        {c: first[c] / main[c] for c in main if first[c] > main[c] * 1.001}, '{1} times', UN, dirs='top', scopes=ALL, **FULL)
    add('Largest city that is not the capital', 'cities that are not the capital', elsewhere, people_text, UN, scopes=ALL_LL, **big, **FULL)
    for y, what in ((1975, 'cities in 1975, counting only the largest in each country'), (2050, 'cities projected for 2050, counting only the largest in each country')):
        add(f'Largest city population in {y}', what, (d[d.Year == y].groupby('c').Pop.max() * 1000).to_dict(), people_text, UN, **big)


def land_use():
    def f(item, element, title, what, fmt, k=1, **kw):
        vals, when = latest(fao_frame('Inputs_LandUse', item, element), 2018)
        # Tuvalu is reported as 100% cropland, and one or two others as 100% irrigated, clearly artefacts.
        add(title, what, {c: v * k for c, v in vals.items() if c != 'TV' and v != 100}, fmt, f'FAO, {when}', **kw)

    area = dict(k=10, adj=BIG, dirs='top')
    f('Agricultural land', 'Share in Land area', 'Farmland as a share of land', 'share of land used for farming', '{1}%', scopes=EVERY)
    f('Agricultural land', 'Area', 'Farmland area', 'area of farmland', '{h} km²', scopes=ALL_LL, **area)
    f('Cropland', 'Share in Land area', 'Cropland as a share of land', 'share of land used for growing crops', '{1}%', scopes=EVERY)
    f('Cropland', 'Area', 'Cropland area', 'area of cropland', '{h} km²', scopes=ALL_LL, **area)
    f('Cropland', 'Area per capita', 'Cropland per person', 'area of cropland per person', '{0} m²', 10000, adj=BIG)
    f('Land area equipped for irrigation', 'Area', 'Irrigated land area', 'area of land equipped for irrigation', '{h} km²', scopes=ALL_LL, **area)
    f('Land area equipped for irrigation', 'Share in Cropland', 'Share of cropland irrigated', 'share of cropland equipped for irrigation', '{1}%', dirs='top')
    f('Permanent meadows and pastures', 'Area', 'Pasture area', 'area of permanent meadows and pastures', '{h} km²', scopes=ALL_LL, **area)
    f('Permanent meadows and pastures', 'Share in Land area', 'Pasture as a share of land', 'share of land that is permanent meadow or pasture', '{1}%', scopes=ALL_LL)
    f('Permanent crops', 'Area', 'Orchards and plantations', 'area of permanent crops such as fruit trees, vines and coffee', '{h} km²', **area)
    f('Permanent crops', 'Share in Land area', 'Orchards and plantations share', 'share of land under permanent crops such as fruit trees and vines', '{1}%',
      dirs='top', scopes=ALL_IS)
    urban, when = latest(fao_frame('Environment_LandCover', 'Artificial surfaces (including urban and associated areas)', 'Area from CCI_LC'), 2018)
    add('Built-up land area', 'area covered by towns, roads and other built-up land', {c: v * 10 for c, v in urban.items()}, '{h} km²',
        f'FAO satellite data, {when}', adj=BIG, dirs='top', scopes=ALL_LL)
    land, _ = latest(wb('AG.LND.TOTL.K2'))
    add('Built-up share of land', 'share of land covered by towns, roads and other built-up land', ratio(urban, land, 1000), '{1}%',
        f'FAO satellite data, {when}', dirs='top', scopes=EVERY)


def transport():
    a, SRC, pop = airports(), 'OurAirports, 2026', population()
    served = a[(a.scheduled_service == 'yes') & a.type.isin(['large_airport', 'medium_airport', 'small_airport'])]
    n = served.groupby('c').size().to_dict()
    add('Airports with scheduled flights', 'airports with scheduled flights', n, '{0} airport(s)', SRC, adj=MOST, dirs='top', scopes=EVERY, ties=4, **FULL)
    add('Airports for the population', 'airports with scheduled flights per million people', {c: 1e6 * v / pop[c] for c, v in n.items() if pop[c] >= 1e6},
        '{1} per million', SRC, adj=MOST, scopes=ALL_LL, note='Only countries with over 1 million people.', **FULL)
    add('Number of heliports', 'heliports', a[a.type == 'heliport'].groupby('c').size().to_dict(), '{0} heliport(s)', SRC, adj=MOST, dirs='top', **FULL)
    add('Number of seaplane bases', 'seaplane bases', a[a.type == 'seaplane_base'].groupby('c').size().to_dict(), '{0} base(s)', SRC, adj=MOST, dirs='top',
        scopes=('world',), **FULL)
    add('Highest airport', 'airports with scheduled flights', served.groupby('c').m.max().to_dict(), '{0} m', SRC, scopes=EVERY, dirs='top', **FULL)
    add('Northernmost airport', 'measured by the northernmost airport with scheduled flights', served.groupby('c').latitude_deg.max().to_dict(), lat_text, SRC,
        adj=NORTH, dirs='top', scopes=('world', 'asia', 'americas'), **FULL)
    r = pd.read_csv(fetch('https://davidmegginson.github.io/ourairports-data/runways.csv', 'ourairports_runways.csv'), keep_default_na=False)
    r['c'] = r.airport_ident.map(served.set_index('ident').c)
    r['m'] = pd.to_numeric(r.length_ft, errors='coerce') * 0.3048
    r = r[r.c.notna() & (r.closed.astype(str) == '0') & (r.m < 6000) & r.surface.str.contains('ASP|CON|PEM|BIT|PAVED', case=False)]
    add('Longest runway', 'length of the longest paved runway at any airport with scheduled flights', r.groupby('c').m.max().to_dict(), '{0} m', SRC, adj=('Greatest', 'Smallest'), scopes=EVERY, **FULL)
    rail = {c: v for c, v in fb('Transportation', 'Railways', 'total').items() if v > 0}
    add('Railway network length', 'railway networks', rail, '{0} km', CIA, adj=LONG, scopes=ALL_LL, **FULL)
    add('Railway density', 'length of railway compared with the country’s area', ratio(rail, {c: INFO[c]['area'] for c in NAMES}, 1000), '{1} km per 1,000 km²',
        CIA, adj=('Greatest', 'Smallest'), scopes=ALL_LL, **FULL)
    add('Number of ports', 'sea and river ports', fb('Transportation', 'Ports', 'total ports'), '{0} port(s)', CIA, adj=MOST, dirs='top', scopes=ALL_IS, ties=4, **FULL)


if __name__ == '__main__':
    for part in (borders_and_coast, terrain, extremes, city_topics, capital_topics, land_use, transport):
        part()
    build('geography', M)
