"""Sport topics: Olympics, football, athletics, chess, cricket, tennis, Formula One and more.

Only today's countries can be answers. Medals and results of the USSR, East Germany, Yugoslavia and other former
states are left out, and the description says so whenever one of them would have made the list. West Germany counts
as Germany. England stands for the United Kingdom in football, cricket and rugby.
"""
import json, re, zipfile
from collections import Counter, defaultdict
import numpy as np
import pandas as pd
import kit
from kit import CACHE, INFO, NAMES, SCOPES, Metric, build, code_of, fetch, wb

(CACHE / 'sport').mkdir(exist_ok=True)
GH = 'https://raw.githubusercontent.com'
TT = f'{GH}/rfordatascience/tidytuesday/main/data'
TM = 'https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data'


def get(name, url):
    return fetch(url, f'sport/{name}')


def csv(name, url, **kw):
    return pd.read_csv(get(name, url), low_memory=False, **kw)


def derived(name, make):
    """Keep slow summaries (medal table, cricket scorecards, powerlifting) next to the downloads."""
    path = CACHE / 'sport' / f'derived_{name}.pkl'
    if not path.exists():
        make().to_pickle(path)
    return pd.read_pickle(path)


# ---------- Country codes ----------

IOC = {INFO[c]['cioc']: c for c in NAMES if INFO[c].get('cioc')}
IOC.update({'FRG': 'DE', 'ROC': 'RU', 'SSD': 'SS', 'LIB': 'LB', 'PRY': 'PY', 'SIN': 'SG', 'SVN': 'SI', 'MAL': 'MY', 'UAR': 'EG',
            'YAR': 'YE', 'YMD': 'YE', 'RHO': 'ZW', 'VNM': 'VN', 'ENG': 'GB', 'SCO': 'GB', 'WLS': 'GB', 'WAL': 'GB', 'NIR': 'GB',
            'IRE': 'IE', 'MNC': 'MC', 'SPA': 'ES', 'TRI': 'TT'})
# Former or shared teams that are never answers, with the word used in descriptions.
GONE = {'URS': 'Soviet', 'EUN': 'Unified Team', 'GDR': 'East German', 'YUG': 'Yugoslav', 'TCH': 'Czechoslovak',
        'SCG': 'Serbia and Montenegro', 'ANZ': 'Australasian', 'BOH': 'Bohemian', 'WIN': 'West Indies'}
GONE_FROM = {'ANZ': '', 'WIN': 'americas'}      # the others were in Europe
HOME = {'SCO', 'WAL', 'NIR'}
PAST = {'Soviet Union': 'URS', 'USSR': 'URS', 'East Germany': 'GDR', 'German DR': 'GDR', 'Yugoslavia': 'YUG', 'Czechoslovakia': 'TCH',
        'Serbia and Montenegro': 'SCG', 'West Indies': 'WIN', 'West Germany': 'DE', 'W Germany': 'DE', 'Zaire': 'CD',
        'United Arab Republic': 'EG', 'S Korea': 'KR', 'N Korea': 'KP', 'S Africa': 'ZA', 'Korea': 'KR', 'D.R.': 'DO',
        'Dutch East Indies': 'ID', 'Bosnia-Herzegovina': 'BA', 'Southern Sudan': 'SS', 'St. Kitts & Nevis': 'KN', 'St. Lucia': 'LC',
        'St. Vincent & Grenadinen': 'VC', 'St. Vincent & Grenadines': 'VC', 'Swaziland': 'SZ', "Cote d'Ivorie": 'CI'}


def ioc(code):
    code = str(code).upper()
    return IOC.get(code) or (code if code in GONE else None)


def team(name):
    """A national side: England is the UK; the other home nations keep their own codes, so they are left out."""
    home = {'England': 'GB', 'Scotland': 'SCO', 'Wales': 'WAL', 'Northern Ireland': 'NIR'}
    return home.get(name) or PAST.get(name) or code_of(name)


def person(name):
    """A person's nationality: all four home nations are the UK. For dual citizens the first one counts."""
    name = str(name).split('/')[0].rstrip('?')
    if name in ('England', 'Scotland', 'Wales', 'Northern Ireland', 'N.Ireland'):
        return 'GB'
    return PAST.get(name) or code_of(name)


# ---------- Building metrics ----------

GROUPS = defaultdict(list)
MOST, HIGH = ('Most', 'Fewest'), ('Highest', 'Lowest')
WORLD, REGIONS = ('world',), ('world', 'africa', 'asia', 'europe', 'americas')


def regional(what):
    """Word a description so that the kit can end it with "in Africa"."""
    m = re.fullmatch(r'(.+) by a (men|women)’s national football team(, .+| (?:in|from) .+)', what)
    if m:
        return f'{m[1]}{m[3]}, by {m[2]}’s national football teams'
    return what + ', among countries' if ', ' in what else what


def add(group, title, what, vals, fmt, src, adj=MOST, dirs='top', scopes=WORLD, count=True, note='', uk=False, frg=False,
        ussr=False, ties=3, fam=None, min_pool=18):
    """Make one Metric per scope and direction, so each description carries only the notes its own ten need.

    count: countries absent from the data score zero. uk: these are national sides, where England is the UK.
    frg / ussr: the period includes West Germany (as Germany) / the source files the USSR under Russia.
    """
    vals = {k: float(v) for k, v in dict(vals).items() if isinstance(k, str) and pd.notna(v)}
    known = {c: v for c, v in vals.items() if c in NAMES}
    if count:
        known = {**dict.fromkeys(NAMES, 0.0), **known}
    for sid in scopes:
        for d in (('top', 'bottom') if dirs == 'both' else (dirs,)):
            sign = -1 if d == 'top' else 1
            ten = sorted((c for c in known if c in SCOPES[sid].codes), key=lambda c: sign * known[c])[:10]
            if len(ten) < 10:
                continue
            beats = {k for k in vals if k not in NAMES and sign * vals[k] <= sign * known[ten[9]]}
            left_out = bool(sid in ('world', 'europe') and beats & HOME)
            england = uk and ('GB' in ten or left_out)
            ru, de = ussr and 'RU' in ten, frg and 'DE' in ten
            gone = [w for k, w in GONE.items() if k in beats and (sid == 'world' or GONE_FROM.get(k, 'europe') == sid)]
            text = what if sid == 'world' else regional(what)
            for brief in (False, True):
                notes = [note] if note else []
                if england:
                    notes.append(('England counts as the UK' if brief else 'England counts as the United Kingdom')
                                 + ('; other home nations are left out.' if left_out else '.'))
                if ru or de:
                    parts = ['the USSR as Russia'] * ru + ['West Germany as Germany'] * de
                    full = ['Russia includes the USSR'] * ru + ['Germany includes West Germany'] * de
                    notes.append((' and '.join(parts)[0].upper() + ' and '.join(parts)[1:]).replace(' as ', ' counts as ', 1) + '.' if brief else ' and '.join(full) + '.')
                if gone:
                    names = 'Former countries’' if brief and len(gone) > 1 and 'West Indies' not in gone else (', '.join(gone[:-1]) + ' and ' if gone[1:] else '') + gone[-1]
                    notes.append(names + ' results are not counted.')
                extra = len(SCOPES[sid].where) + (len(SCOPES[sid].note) + 1 if SCOPES[sid].note else 0)
                if len(f'{adj[0]} {text} . {" ".join(notes)}') + extra <= 200:
                    break
            GROUPS[group].append(Metric(title, text, known, fmt, src, adj=adj, dirs=d, scopes=(sid,), note=' '.join(notes),
                                        family=fam or group, missing_note=False, min_pool=min_pool, ties=ties))


def size(frame, by='c'):
    return frame.groupby(by).size()


# ---------- Olympics ----------

oly = csv('oly_results.csv', f'{GH}/KeithGalli/Olympics-Dataset/master/clean-data/results.csv')
# "(Olympic)" leaves out the Youth Olympic Games and other side events, which the file mixes in.
oly = oly[oly.year.notna() & oly.noc.notna() & oly.medal.notna() & oly.event.fillna('').str.contains('(Olympic)', regex=False) & (oly.discipline != 'Art Competitions')].copy()
oly['year'] = oly.year.astype(int)
oly['sport'] = oly.discipline.str.extract('(Cycling|Equestrian|Canoe)')[0].fillna(oly.discipline.str.replace(r' \(.*', '', regex=True))
# The file misses some athletes who made their debut in 2020 or 2022, so stop before those Games.
oly = oly[((oly.type == 'Summer') & (oly.year <= 2016)) | ((oly.type == 'Winter') & (oly.year <= 2018))]


def medal_table():
    """One row per medal: a relay, crew or squad counts once however many athletes were in it."""
    # Riders have "horse" or, in team events, "horse / country" in the team column.
    horse, slash = oly.sport.eq('Equestrian'), oly.team.fillna('').str.contains(' / ')
    m = oly.assign(team=oly.team.where(~horse, oly.team.where(slash).str.replace(r'.* / ', '', regex=True)))
    # Partners are sometimes filed under different cycling disciplines; only riding events need theirs to be told apart.
    m['discipline'] = m.discipline.where(horse, '')
    cols = ['year', 'type', 'sport', 'event', 'noc', 'medal', 'discipline']
    rows = []
    for key, d in m[m.team.notna()].groupby(cols):
        sides = d.team.unique()
        # In doubles the column holds the partner's name, so two rows make one medal.
        pairs = any(t in set(d['as']) for t in sides) or len(sides) == len(d)
        rows.append((*key, max(1, round(len(d) / 2)) if pairs else len(sides)))
    return pd.concat([m.loc[m.team.isna(), cols].assign(n=1), pd.DataFrame(rows, columns=[*cols, 'n'])], ignore_index=True)


MED = derived('medals', medal_table)
MED['c'] = MED.noc.map(ioc)
MED = MED[MED.c.notna()]
OSRC = 'Olympedia via Olympics Dataset'
S_SPAN, W_SPAN = '1896–2016', '1924–2018'
M_, G_ = '{0} medal(s)', '{0} gold medal(s)'


def medals(q):
    return q.groupby('c').n.sum()


SUMMER = {'Athletics': 'athletics', 'Swimming': 'swimming', 'Artistic Gymnastics': 'artistic gymnastics', 'Rowing': 'rowing', 'Cycling': 'cycling',
          'Boxing': 'boxing', 'Wrestling': 'wrestling', 'Weightlifting': 'weightlifting', 'Judo': 'judo', 'Fencing': 'fencing',
          'Shooting': 'shooting', 'Sailing': 'sailing', 'Equestrian': 'equestrian', 'Canoe': 'canoeing', 'Tennis': 'tennis',
          'Football': 'football', 'Basketball': 'basketball', 'Volleyball': 'volleyball', 'Handball': 'handball', 'Hockey': 'hockey',
          'Water Polo': 'water polo', 'Diving': 'diving', 'Archery': 'archery', 'Table Tennis': 'table tennis', 'Badminton': 'badminton',
          'Taekwondo': 'taekwondo', 'Triathlon': 'triathlon', 'Modern Pentathlon': 'modern pentathlon', 'Beach Volleyball': 'beach volleyball',
          'Rhythmic Gymnastics': 'rhythmic gymnastics', 'Artistic Swimming': 'artistic swimming'}
WINTER = {'Alpine Skiing': 'alpine skiing', 'Cross Country Skiing': 'cross-country skiing', 'Biathlon': 'biathlon', 'Figure Skating': 'figure skating',
          'Speed Skating': 'speed skating', 'Ice Hockey': 'ice hockey', 'Ski Jumping': 'ski jumping', 'Snowboarding': 'snowboarding',
          'Freestyle Skiing': 'freestyle skiing', 'Short Track Speed Skating': 'short track speed skating', 'Bobsleigh': 'bobsleigh', 'Luge': 'luge',
          'Curling': 'curling', 'Nordic Combined': 'Nordic combined', 'Skeleton': 'skeleton'}
for season, sports in (('Summer', SUMMER), ('Winter', WINTER)):
    for key, name in sports.items():
        sport = MED[(MED.type == season) & (MED.sport == key)]
        in_ = 'equestrian events' if name == 'equestrian' else name
        # Often two countries tie for tenth place, so offer shorter periods too; the first playable one is used.
        for since in (sport.year.min(), 1948, 1960, 1992, 2000, 1972, 1980):
            q = sport[sport.year >= since]
            lab, span = '' if since == sport.year.min() else f' since {since}', f'{q.year.min()}–{q.year.max()}'
            o = dict(frg=1950 < since < 1990 or since == sport.year.min() < 1990, fam=key)
            if since < sport.year.min():
                continue
            add('olympic sports', f'Olympic {name} medals{lab}', f'medals won in {in_} at the {season} Olympics, {span}', medals(q), M_, OSRC, **o)
            add('olympic sports gold', f'Olympic {name} gold medals{lab}', f'gold medals won in {in_} at the {season} Olympics, {span}', medals(q[q.medal == 'Gold']), G_, OSRC, **o)

for season, span in (('Summer', S_SPAN), ('Winter', W_SPAN)):
    q = MED[MED.type == season]
    r = REGIONS if season == 'Summer' else ('world', 'europe')
    add('olympics', f'{season} Olympic medals of all time', f'medals won at the {season} Olympics, {span}', medals(q), M_, OSRC, frg=True, scopes=r)
    add('olympics', f'{season} Olympic gold medals of all time', f'gold medals won at the {season} Olympics, {span}', medals(q[q.medal == 'Gold']), G_, OSRC, frg=True, scopes=r)
    for sex in ('Women', 'Men'):
        s, low = q[q.event.str.contains(f', {sex}')], sex.lower()
        add('olympics', f'{season} Olympic medals won by {low}', f'medals won in {low}’s events at the {season} Olympics, {span}', medals(s), M_, OSRC, frg=True, scopes=r[:3])
        add('olympics', f'{season} Olympic golds won by {low}', f'gold medals won in {low}’s events at the {season} Olympics, {span}', medals(s[s.medal == 'Gold']), G_, OSRC, frg=True)
    for colour in ('silver', 'bronze'):
        add('olympics', f'{season} Olympic {colour} medals', f'{colour} medals won at the {season} Olympics, {span}', medals(q[q.medal == colour.capitalize()]), '{0} ' + colour + ' medal(s)', OSRC, frg=True)
    for a, b in ((1992, 2018), (1948, 1988), (1896, 1936)):
        s = q[q.year.between(a, b)]
        a, b = s.year.min(), s.year.max()
        add('olympics', f'{season} Olympic medals, {a}–{b}', f'medals won at the {season} Olympics between {a} and {b}', medals(s), M_, OSRC, frg=1945 < a < 1990)
    add('olympics', f'{season} Olympic medals per person', f'{season} Olympic medals per million people, {span}, based on the 2016 population',
        (medals(q) / wb('SP.POP.TOTL')[2016] * 1e6).dropna(), '{1} per million', OSRC + ' and World Bank', frg=True, scopes=('world', 'africa', 'europe'), count=False)
    add('olympics', f'{season} Olympic sports with a medal', f'different sports with at least one medal at the {season} Olympics, {span}', q.groupby('c').sport.nunique(), '{0} sport(s)', OSRC, frg=True)

CITY = {1896: 'Athens', 1900: 'Paris', 1904: 'St Louis', 1908: 'London', 1912: 'Stockholm', 1920: 'Antwerp', 1924: 'Paris', 1928: 'Amsterdam', 1932: 'Los Angeles',
        1936: 'Berlin', 1948: 'London', 1952: 'Helsinki', 1956: 'Melbourne', 1960: 'Rome', 1964: 'Tokyo', 1968: 'Mexico City', 1972: 'Munich', 1976: 'Montreal',
        1980: 'Moscow', 1984: 'Los Angeles', 1988: 'Seoul', 1992: 'Barcelona', 1996: 'Atlanta', 2000: 'Sydney', 2004: 'Athens', 2008: 'Beijing', 2012: 'London', 2016: 'Rio'}
WCITY = {1924: 'Chamonix', 1928: 'St Moritz', 1932: 'Lake Placid', 1936: 'Garmisch', 1948: 'St Moritz', 1952: 'Oslo', 1956: 'Cortina', 1960: 'Squaw Valley',
         1964: 'Innsbruck', 1968: 'Grenoble', 1972: 'Sapporo', 1976: 'Innsbruck', 1980: 'Lake Placid', 1984: 'Sarajevo', 1988: 'Calgary', 1992: 'Albertville',
         1994: 'Lillehammer', 1998: 'Nagano', 2002: 'Salt Lake City', 2006: 'Turin', 2010: 'Vancouver', 2014: 'Sochi', 2018: 'PyeongChang'}
for season, cities in (('Summer', CITY), ('Winter', WCITY)):
    for y in sorted(cities, reverse=True):
        q = MED[(MED.type == season) & (MED.year == y)]
        old = 1950 < y < 1990
        label = f'{cities[y]} {y}' + (' Winter' if season == 'Winter' else '') + ' Olympics'
        where = f'the {y} {season} Olympics in {cities[y]}'
        if y != 2016:       # hand-written rounds cover Rio's total and PyeongChang's golds
            add('games', f'{label}: medals', f'medals won at {where}', medals(q), M_, OSRC, frg=old, fam=label)
        if y != 2018:
            add('games gold', f'{label}: gold medals', f'gold medals won at {where}', medals(q[q.medal == 'Gold']), G_, OSRC, frg=old, fam=label)

ath = MED[MED.sport == 'Athletics']
for title, what, pat in (
        ('Olympic sprint medals', 'medals won in the 100, 200 and 400 metres at the Olympics', r'^(?:100|200|400) metres, '),
        ('Olympic distance running medals', 'medals won in the 5,000 and 10,000 metres and marathon at the Olympics', r'^(?:5,000|10,000) metres, |^Marathon, '),
        ('Olympic middle-distance medals', 'medals won in the 800 and 1,500 metres at the Olympics', r'^(?:800|1,500) metres, '),
        ('Olympic hurdles medals', 'medals won in hurdles races at the Olympics', r'Hurdles'),
        ('Olympic jumping medals', 'medals won in the high, long and triple jump and pole vault at the Olympics', r'^(?:High Jump|Long Jump|Triple Jump|Pole Vault), '),
        ('Olympic throwing medals', 'medals won in the javelin, discus, hammer and shot put at the Olympics', r'^(?:Javelin|Discus|Hammer|Shot Put)'),
        ('Olympic relay medals in athletics', 'medals won in running relays at the Olympics', r'Relay'),
        ('Olympic race walking medals', 'medals won in race walking at the Olympics', r'Walk')):
    q = ath[ath.event.str.contains(pat, case=False)]
    add('olympic events', title, f'{what}, {q.year.min()}–{q.year.max()}', medals(q), M_, OSRC, frg=True, fam=title)
swim = MED[MED.sport == 'Swimming']
for stroke in ('Freestyle', 'Backstroke', 'Breaststroke', 'Butterfly', 'Medley'):
    q = swim[swim.event.str.contains(stroke)]
    add('olympic events', f'Olympic {stroke.lower()} swimming medals', f'medals won in {stroke.lower()} swimming at the Olympics, {q.year.min()}–{q.year.max()}', medals(q), M_, OSRC, frg=True, fam=stroke)

AE = csv('athlete_events.csv', f'{GH}/rgriff23/Olympic_history/master/data/athlete_events.csv')
AE = AE[(AE.Sport != 'Art Competitions') & (AE.Year != 1906)]
AE['c'] = AE.NOC.map(ioc)
AE = AE[AE.c.notna()]
ASRC = 'Sports Reference via Olympic history dataset'
for season in ('Summer', 'Winter'):
    span = '1896–2016' if season == 'Summer' else '1924–2014'
    q = AE[AE.Season == season]
    uniq, won = q.drop_duplicates(['ID', 'c']), q[q.Medal.notna()].drop_duplicates(['ID', 'c'])
    r = REGIONS if season == 'Summer' else WORLD
    n = size(uniq)
    add('olympians', f'Athletes sent to the {season} Olympics', f'different athletes sent to the {season} Olympics, {span}', n, '{0} athletes', ASRC, frg=True, scopes=r)
    add('olympians', f'Women sent to the {season} Olympics', f'different women sent to the {season} Olympics, {span}', size(uniq[uniq.Sex == 'F']), '{0} women', ASRC, frg=True, scopes=r[:3])
    add('olympians', f'{season} Olympic medallists', f'different people with a {season} Olympic medal, {span}, including team members', size(won), '{0} medallists', ASRC, frg=True)
    least = 100 if season == 'Summer' else 50
    few = f'Countries with at least {least} athletes.'
    add('olympians', f'Share of women in {season} Olympic teams', f'share of women among all athletes sent to the {season} Olympics, {span}',
        (uniq.groupby('c').Sex.agg(lambda s: (s == 'F').mean() * 100))[n >= least], '{1}%', ASRC, adj=HIGH, dirs='both', count=False, note=few)
    add('olympians', f'{season} Olympians who won a medal', f'share of {season} Olympic athletes who won a medal, {span}', (size(won) / n * 100)[n >= least].dropna(),
        '{1}%', ASRC, adj=HIGH, count=False, frg=True, note=few)
s = AE[(AE.Season == 'Summer') & (AE.Year >= 2000)].drop_duplicates(['ID', 'Year'])
for sex, word in (('M', 'men'), ('F', 'women')):
    for col, title, fmt, adj in (('Height', 'height', '{1} cm', ('Greatest', 'Smallest')), ('Weight', 'weight', '{1} kg', ('Greatest', 'Smallest')), ('Age', 'age', '{1} years', HIGH)):
        g = s[s.Sex == sex].groupby('c')[col].agg(['mean', 'count'])
        add('olympians', f'Average {title} of Olympic {word}', f'average {title} of {word} at the Summer Olympics, 2000–2016', g[g['count'] >= 50]['mean'], fmt, ASRC,
            adj=adj, dirs='both', count=False, note='Countries with at least 50 athletes.')
for y in (2016, 2012, 2008, 2000, 1984, 1960, 1936):
    q = AE[(AE.Year == y) & (AE.Season == 'Summer')].drop_duplicates('ID')
    add('olympians', f'Team size at the {CITY[y]} {y} Olympics', f'athletes sent to the {y} Summer Olympics in {CITY[y]}', size(q), '{0} athletes', ASRC, frg=y == 1984, scopes=('world', 'africa') if y in (2016, 2000) else WORLD)

pm = csv('paris_medals.csv', f'{GH}/taniki/paris2024-data/main/datasets/medals.csv').drop_duplicates(['code', 'discipline', 'event', 'color'])
pm['c'] = pm.code.map(ioc)
pm['sport'] = pm.discipline.str.extract('(Cycling|Canoe)')[0].fillna(pm.discipline).replace({'Canoe': 'Canoeing'})
PSRC = 'Paris 2024 results dataset'
PARIS = 'at the 2024 Summer Olympics in Paris'
for sp in pm['sport'].unique():
    add('paris', f'Paris 2024 Olympics: {sp.lower()} medals', f'medals won in {sp.lower()} {PARIS}', size(pm[pm['sport'] == sp]), M_, PSRC, fam='Paris ' + sp)
for col, word in (('S', 'silver'), ('B', 'bronze')):
    add('paris', f'Paris 2024 Olympics: {word} medals', f'{word} medals won {PARIS}', size(pm[pm.color == col]), '{0} ' + word + ' medal(s)', PSRC)
for pat, word in ((r'\bWomen', 'women'), (r'\bMen', 'men')):
    q = pm[pm.event.str.contains(pat)]
    add('paris', f'Paris 2024 Olympics: medals won by {word}', f'medals won in {word}’s events {PARIS}', size(q), M_, PSRC)
    add('paris', f'Paris 2024 Olympics: golds won by {word}', f'gold medals won in {word}’s events {PARIS}', size(q[q.color == 'G']), G_, PSRC)


# ---------- National football teams ----------

def sides(name, url):
    """Each match twice, once from each team's point of view."""
    r = csv(name, url)
    r = r[r.home_score.notna()]
    r['year'] = r.date.str[:4].astype(int)
    r['neutral'] = r.neutral.astype(str).str.upper() == 'TRUE'
    a = r.rename(columns={'home_team': 'team', 'away_team': 'opp', 'home_score': 'gf', 'away_score': 'ga'}).assign(home=~r.neutral, away=False)
    b = r.rename(columns={'away_team': 'team', 'home_team': 'opp', 'away_score': 'gf', 'home_score': 'ga'}).assign(home=False, away=~r.neutral)
    x = pd.concat([a, b], ignore_index=True)
    code = {n: team(n) for n in x.team.unique()}
    x['c'], x['o'] = x.team.map(code), x.opp.map(code)
    x['w'], x['d'], x['l'] = x.gf > x.ga, x.gf == x.ga, x.gf < x.ga
    return x[x.c.notna()]


men = sides('results.csv', f'{GH}/martj42/international_results/master/results.csv')
women = sides('wresults.csv', f'{GH}/martj42/womens-international-results/master/results.csv')
LAST = men.year.max()
FS = f'International football results dataset, {LAST}'
E = dict(uk=True)
MEN_CUPS = (('FIFA World Cup', 'at the men’s FIFA World Cup', 'Men’s World Cup'), ('FIFA World Cup qualification', 'in men’s World Cup qualifying', 'Men’s World Cup qualifying'),
            ('UEFA Euro', 'at the men’s European Championship', 'Men’s Euros'), ('UEFA Euro qualification', 'in men’s Euros qualifying', 'Men’s Euros qualifying'),
            ('African Cup of Nations', 'at the men’s Africa Cup of Nations', 'Africa Cup of Nations'), ('AFC Asian Cup', 'at the men’s Asian Cup', 'Men’s Asian Cup'),
            ('Copa América', 'at the men’s Copa América', 'Copa América'), ('Gold Cup', 'at the men’s CONCACAF Gold Cup', 'CONCACAF Gold Cup'),
            ('UEFA Nations League', 'in the men’s UEFA Nations League', 'UEFA Nations League'), ('African Cup of Nations qualification', 'in men’s Africa Cup of Nations qualifying', 'Africa Cup of Nations qualifying'),
            ('AFC Asian Cup qualification', 'in men’s Asian Cup qualifying', 'Men’s Asian Cup qualifying'), ('Arab Cup', 'at the men’s Arab Cup', 'Arab Cup'),
            ('Confederations Cup', 'at the men’s Confederations Cup', 'Confederations Cup'))
WOMEN_CUPS = (('FIFA World Cup', 'at the FIFA Women’s World Cup', 'Women’s World Cup'), ('FIFA World Cup qualification', 'in Women’s World Cup qualifying', 'Women’s World Cup qualifying'),
              ('UEFA Euro', 'at the Women’s Euros', 'Women’s Euros'), ('Olympic Games', 'in women’s football at the Olympics', 'Olympic women’s football'),
              ('UEFA Euro qualification', 'in Women’s Euros qualifying', 'Women’s Euros qualifying'), ('Algarve Cup', 'at the Algarve Cup', 'Algarve Cup'))
WINS, GOALS, GAMES, LOST, DRAWN, CLEAN = '{0} win(s)', '{0} goal(s)', '{0} match(es)', '{0} defeat(s)', '{0} draw(s)', '{0} clean sheet(s)'


def longest_unbeaten(x):
    out = {}
    for c, g in x.sort_values('date').groupby('c'):
        best = now = 0
        for lost in g.l:
            now = 0 if lost else now + 1
            best = max(best, now)
        out[c] = best
    return out


for x, grp, who, y0, cups in ((men, 'football', 'men', 1872, MEN_CUPS), (women, 'women football', 'women', 1956, WOMEN_CUPS)):
    is_men = who == 'men'
    old = dict(uk=True, frg=is_men, ussr=is_men)
    t, by, per = f'{who.capitalize()}’s football', f'by a {who}’s national football team', f'{y0}–{LAST}'
    n = size(x)
    margin = x.assign(g=x.gf - x.ga)
    add(grp, f'{t}: matches won', f'matches won {by}, {per}', size(x[x.w]), WINS, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: goals scored', f'goals scored {by}, {per}', x.groupby('c').gf.sum(), GOALS, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: matches played', f'matches played {by}, {per}', n, GAMES, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: matches lost', f'matches lost {by}, {per}', size(x[x.l]), LOST, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: matches drawn', f'matches drawn {by}, {per}', size(x[x.d]), DRAWN, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: goals conceded', f'goals conceded {by}, {per}', x.groupby('c').ga.sum(), GOALS, FS, scopes=REGIONS, **old)
    add(grp, f'{t}: clean sheets', f'matches without conceding a goal {by}, {per}', size(x[x.ga == 0]), CLEAN, FS, scopes=REGIONS[:3], **old)
    need = 300 if is_men else 60
    ok = n[n >= need].index
    rate = lambda col: x.groupby('c')[col].mean().reindex(ok).dropna()
    few = {**old, 'note': f'Teams with at least {need} matches.', 'count': False, 'min_pool': 14, 'adj': HIGH, 'dirs': 'both'}
    add(grp, f'{t}: win percentage', f'share of matches won {by}, {per}', rate('w') * 100, '{1}%', FS, scopes=REGIONS, **few)
    add(grp, f'{t}: goals per match', f'average goals scored per match {by}, {per}', rate('gf'), '{2} per match', FS, scopes=REGIONS[:4], **few)
    add(grp, f'{t}: goals conceded per match', f'average goals conceded per match {by}, {per}', rate('ga'), '{2} per match', FS, scopes=REGIONS[:4], **few)
    add(grp, f'{t}: share of matches drawn', f'share of matches drawn {by}, {per}', rate('d') * 100, '{1}%', FS, **few)
    add(grp, f'{t}: goal difference', f'total goal difference {by}, {per}', margin.groupby('c').g.sum(), lambda v: ('+' if v > 0 else '−' if v < 0 else '') + f'{abs(v):,.0f}',
        FS, adj=('Best', 'Worst'), dirs='both', scopes=('world', 'europe'), count=False, **old)
    add(grp, f'{t}: biggest win', f'winning margin {by}, {per}', margin.groupby('c').g.max(), '{0} goal(s)', FS, adj=('Biggest', 'Smallest'), scopes=('world', 'europe', 'africa', 'americas'), **old)
    add(grp, f'{t}: heaviest defeat', f'losing margin {by}, {per}', -margin.groupby('c').g.min(), '{0} goal(s)', FS, adj=('Biggest', 'Smallest'), scopes=('world', 'europe', 'asia'), **old)
    add(grp, f'{t}: friendlies played', f'friendly matches played {by}, {per}', size(x[x.tournament == 'Friendly']), GAMES, FS, scopes=('world', 'africa'), **old)
    add(grp, f'{t}: away wins', f'away matches won {by}, {per}', size(x[x.w & x.away]), WINS, FS, **old)
    add(grp, f'{t}: longest unbeaten run', f'matches in a row without defeat {by}, {per}', longest_unbeaten(x), GAMES, FS, **old)
    for d in range(1950 if is_men else 1990, 2030, 10):
        z = x[x.year.between(d, d + 9)]
        o = dict(uk=True, frg=is_men and d < 1990, ussr=is_men and d <= 1990, fam=f'{who}{d}')
        when, lab = (f'in the {d}s', f'in the {d}s') if d < 2020 else (f'from 2020 to {LAST}', 'since 2020')
        least = (40 if d < 1990 else 60) if is_men else 40
        add(grp + ' decades', f'{t}: wins {lab}', f'matches won {by} {when}', size(z[z.w]), WINS, FS, **o)
        add(grp + ' decades', f'{t}: win percentage {lab}', f'share of matches won {by} {when}', (z.groupby('c').w.mean() * 100)[size(z) >= least], '{1}%', FS,
            adj=HIGH, dirs='both' if d >= 2000 else 'top', count=False, note=f'Teams with at least {least} matches.', **o)
        add(grp + ' decades', f'{t}: goals {lab}', f'goals scored {by} {when}', z.groupby('c').gf.sum(), GOALS, FS, **o)
    for r in ('BR', 'DE', 'AR', 'IT', 'FR', 'GB', 'ES', 'NL', 'MX', 'US', 'JP') if is_men else ('US', 'DE', 'GB', 'FR', 'SE', 'JP', 'BR'):
        nm = {'GB': 'England', 'US': 'the United States', 'NL': 'the Netherlands'}.get(r, NAMES[r])
        z = x[(x.o == r) & (x.c != r)]
        o = dict(uk=True, ussr=is_men, frg=is_men and r != 'DE', fam=f'{who} v {r}')
        add(grp + ' rivals', f'{t}: wins against {nm}', f'wins against {nm} {by}, {per}', size(z[z.w]), WINS, FS, **o)
        add(grp + ' rivals', f'{t}: defeats by {nm}', f'defeats by {nm} suffered {by}, {per}', size(z[z.l]), LOST, FS, **o)
    for tour, where, short in cups:
        z = x[x.tournament == tour]
        a, b = z.year.min(), z.year.max()
        when = f'{where}, {a}–{b}'
        world_cup = tour == 'FIFA World Cup'
        o = dict(uk=True, frg=is_men and a < 1990, ussr=is_men and a < 1990, fam=short)
        sc = REGIONS if world_cup or (is_men and tour == 'FIFA World Cup qualification') else WORLD
        g = grp + ' cups'
        add(g, f'{short}: wins', f'matches won {when}', size(z[z.w]), WINS, FS, scopes=sc, **o)
        add(g, f'{short}: goals', f'goals scored {when}', z.groupby('c').gf.sum(), GOALS, FS, scopes=sc, **o)
        add(g, f'{short}: matches', f'matches played {when}', size(z), GAMES, FS, scopes=sc, **o)
        add(g, f'{short}: defeats', f'matches lost {when}', size(z[z.l]), LOST, FS, **o)
        if world_cup:
            ten_up = size(z)[lambda k: k >= 10].index
            few = {**o, 'note': 'Teams with at least 10 matches.', 'count': False, 'adj': HIGH, 'dirs': 'both'}
            add(g, f'{short}: win percentage', f'share of matches won {when}', (z.groupby('c').w.mean() * 100).reindex(ten_up), '{1}%', FS, **few)
            add(g, f'{short}: goals per match', f'average goals scored per match {when}', z.groupby('c').gf.mean().reindex(ten_up), '{2} per match', FS, **few)
            add(g, f'{short}: draws', f'matches drawn {when}', size(z[z.d]), DRAWN, FS, **o)
            add(g, f'{short}: clean sheets', f'matches without conceding a goal {when}', size(z[z.ga == 0]), CLEAN, FS, **o)
            add(g, f'{short}: goals conceded', f'goals conceded {when}', z.groupby('c').ga.sum(), GOALS, FS, **o)
            last = z[z.year == b]
            add(g, f'{b} {short}: goals', f'goals scored {where} in {b}', last.groupby('c').gf.sum(), GOALS, FS, uk=True)

so = csv('shootouts.csv', f'{GH}/martj42/international_results/master/shootouts.csv')
p = pd.concat([so.assign(t=so.home_team), so.assign(t=so.away_team)])
p['c'] = p.t.map(team)
SHOOT = f'by a men’s national football team, 1967–{LAST}'
add('football', 'Men’s football: penalty shoot-outs', f'penalty shoot-outs contested {SHOOT}', size(p), '{0} shoot-out(s)', FS, scopes=('world', 'africa', 'asia'), **E)
add('football', 'Men’s football: shoot-outs won', f'penalty shoot-outs won {SHOOT}', size(p[p.t == p.winner]), '{0} shoot-out(s)', FS, **E)
add('football', 'Men’s football: shoot-outs lost', f'penalty shoot-outs lost {SHOOT}', size(p[p.t != p.winner]), '{0} shoot-out(s)', FS, **E)

fr = csv('fifarank.csv', f'{GH}/Dato-Futbol/fifa-ranking/master/ranking_fifa_historical.csv')
fr['rank'] = fr.groupby('date').total_points.rank(ascending=False, method='min')
fr['c'] = fr.team.map({n: team(n) for n in fr.team.unique()})
fr = fr[fr.c.notna()].drop_duplicates(['c', 'date'])
FR = 'FIFA men’s ranking, {}'
add('fifa ranking', 'Average FIFA men’s ranking', 'average place in the FIFA men’s world ranking, 1992–2024', -fr[fr.c.map(size(fr)) > 250].groupby('c')['rank'].mean(),
    lambda v: f'average rank {-v:.1f}', FR.format('1992–2024'), adj=('Best', 'Worst'), dirs='both', scopes=REGIONS, count=False, **E)
for k in (10, 20):
    add('fifa ranking', f'Time in the FIFA top {k}', f'share of FIFA men’s world rankings spent in the top {k}, 1992–2024', fr.assign(t=fr['rank'] <= k).groupby('c').t.mean() * 100,
        '{1}% of rankings', FR.format('1992–2024'), adj=HIGH, **E)
for y in (2022, 2018, 2014, 2010, 2006, 2002, 1998, 1994):
    d = max(x for x in fr.date if x.startswith(str(y)))
    add('fifa ranking', f'FIFA men’s ranking at the end of {y}', f'places in the FIFA men’s world ranking at the end of {y}', -fr[fr.date == d].set_index('c')['rank'],
        lambda v: f'ranked {-v:.0f}', FR.format(y), adj=('Best', 'Worst'), scopes=('world', 'africa', 'asia') if y in (2022, 2010, 1998) else WORLD, count=False, fam=f'rank{y}', **E)

WC = {t: csv(f'wc_{t}.csv', f'{GH}/jfjelstul/worldcup/master/data-csv/{t}.csv') for t in
      ('goals', 'bookings', 'squads', 'referee_appointments', 'manager_appointments', 'tournament_standings', 'team_appearances')}
WS = 'Fjelstul World Cup Database'
for wom, short, name, per in ((False, 'Men’s World Cup', 'the men’s FIFA World Cup', '1930–2022'), (True, 'Women’s World Cup', 'the FIFA Women’s World Cup', '1991–2019')):
    W = {k: f[f.tournament_name.str.contains('Women') == wom] for k, f in WC.items()}
    fam = 'cup details' + short
    o = dict(uk=True, fam=fam, frg=not wom)
    T = lambda f, col='team_name': f.assign(c=f[col].map(team))
    P = lambda k: W[k].assign(c=W[k].country_name.map(person))
    b, g, ap = W['bookings'], W['goals'], W['team_appearances']
    cards = per if wom else '1970–2022'
    scored = g[g.own_goal == 0]
    hat = T(scored).groupby(['c', 'match_id', 'player_id']).size()
    for title, what, q, fmt in (
            ('red cards', f'players sent off at {name}, {cards}', T(b[b.sending_off == 1]), '{0} red card(s)'),
            ('yellow cards', f'yellow cards received at {name}, {cards}', T(b[b.yellow_card == 1]), '{0} yellow card(s)'),
            ('penalties scored', f'penalties scored at {name}, {per}, not counting shoot-outs', T(g[g.penalty == 1]), '{0} penalty goal(s)'),
            ('own goals', f'own goals scored by a team’s players at {name}, {per}', T(g[g.own_goal == 1], 'player_team_name'), '{0} own goal(s)'),
            ('goalscorers', f'different goalscorers at {name}, {per}', T(scored).drop_duplicates(['c', 'player_id']), '{0} goalscorer(s)'),
            ('late goals', f'goals scored after the 80th minute at {name}, {per}', T(scored[scored.minute_regulation > 80]), GOALS),
            ('early goals', f'goals scored in the first 15 minutes at {name}, {per}', T(scored[scored.minute_regulation <= 15]), GOALS),
            ('hat-tricks', f'hat-tricks scored at {name}, {per}', hat[hat >= 3].reset_index(), '{0} hat-trick(s)'),
            ('squad players', f'different players picked in squads for {name}, {per}', T(W['squads']).drop_duplicates(['c', 'player_id']), '{0} players'),
            ('extra-time matches', f'matches that went to extra time at {name}, {per}', T(ap[ap.extra_time == 1]), GAMES),
            ('knockout matches', f'knockout matches played at {name}, {per}', T(ap[ap.knockout_stage == 1]), GAMES),
            ('top-four finishes', f'top-four finishes at {name}, {per}', T(W['tournament_standings']), '{0} time(s)')):
        add('cup details', f'{short}: {title}', what, size(q), fmt, WS, **o)
    add('cup details', f'{short}: referees', f'referees chosen for {name}, {per}, counted once per tournament', size(P('referee_appointments')), '{0} referee(s)', WS, fam=fam, frg=not wom)
    add('cup details', f'{short}: managers', f'managers of any team at {name} by nationality, {per}, counted once per tournament', size(P('manager_appointments')), '{0} manager(s)', WS, fam=fam, frg=not wom)

# ---------- Professional footballers ----------

pl = csv('transfermarkt.csv.gz', f'{TM}/players.csv.gz')
pl['c'] = pl.country_of_citizenship.map(person)
pl = pl[pl.c.notna()]
now = pl[pl.last_season == 2025]
val = now.dropna(subset=['market_value_in_eur'])
TS, TS12 = 'Transfermarkt datasets, 2025/26', 'Transfermarkt datasets, 2012–2026'
eur = lambda v: f'€{v / 1e9:.2f} billion' if v >= 1e9 else f'€{v / 1e6:.0f} million' if v >= 1e7 else f'€{v / 1e6:.1f} million'
add('clubs', 'Total value of footballers', 'combined transfer value of a country’s male footballers, 2025/26', val.groupby('c').market_value_in_eur.sum(), eur, TS, adj=HIGH, scopes=REGIONS)
add('clubs', 'Most valuable footballer', 'transfer value of a country’s most valuable male footballer, 2025/26', val.groupby('c').market_value_in_eur.max(), eur, TS, adj=HIGH, scopes=REGIONS)
add('clubs', 'Footballers worth over €10 million', 'male footballers valued at more than €10 million, 2025/26', size(val[val.market_value_in_eur > 1e7]), '{0} player(s)', TS, scopes=('world', 'africa', 'europe', 'americas'))
add('clubs', 'Peak value of a footballer', 'transfer value ever reached by a male footballer, 2012–2026', pl.groupby('c').highest_market_value_in_eur.max(), eur, TS12, adj=HIGH, scopes=('world', 'africa', 'asia'))
LEAGUES = {'GB1': ('Premier League', 'England’s Premier League'), 'CL': ('Champions League', 'the men’s Champions League'), 'ES1': ('La Liga', 'Spain’s La Liga'), 'IT1': ('Serie A', 'Italy’s Serie A'),
           'L1': ('Bundesliga', 'Germany’s Bundesliga'), 'FR1': ('Ligue 1', 'France’s Ligue 1'), 'NL1': ('Eredivisie', 'the Dutch Eredivisie'), 'EL': ('Europa League', 'the men’s Europa League'),
           'PO1': ('Primeira Liga', 'Portugal’s Primeira Liga'), 'TR1': ('Süper Lig', 'Turkey’s Süper Lig'), 'SC1': ('Scottish Premiership', 'the Scottish Premiership'),
           'BE1': ('Belgian Pro League', 'the Belgian Pro League'), 'GR1': ('Greek Super League', 'the Greek Super League'), 'RU1': ('Russian Premier League', 'the Russian Premier League')}
apps = csv('tm_appearances.csv.gz', f'{TM}/appearances.csv.gz', usecols=['player_id', 'competition_id', 'goals', 'assists', 'red_cards'])
nation = pl.set_index('player_id').c
apps['c'] = apps.player_id.map(nation)
apps = apps[apps.c.notna()]
for lg, (short, name) in LEAGUES.items():
    a, big = apps[apps.competition_id == lg], lg in ('GB1', 'CL')
    add('clubs', f'{short} players by nationality', f'different footballers who played in {name}, 2012–2026', size(a.drop_duplicates('player_id')), '{0} player(s)', TS12, fam=lg,
        scopes=('world', 'africa', 'americas', 'asia') if big else WORLD)
    if lg in ('GB1', 'CL', 'ES1', 'IT1', 'L1', 'FR1', 'NL1', 'EL'):
        add('club goals', f'{short} goals by nationality', f'goals by a country’s players in {name}, 2012–2026', a.groupby('c').goals.sum(), GOALS, TS12, fam=lg, scopes=('world', 'africa') if big else WORLD)
        add('club goals', f'{short} assists by nationality', f'assists by a country’s players in {name}, 2012–2026', a.groupby('c').assists.sum(), '{0} assist(s)', TS12, fam=lg)
        add('club goals', f'{short} red cards by nationality', f'red cards shown to a country’s players in {name}, 2012–2026', a.groupby('c').red_cards.sum(), '{0} red card(s)', TS12, fam=lg)
for lg, short, name in (('MLS1', 'Major League Soccer', 'Major League Soccer'), ('SA1', 'Saudi Pro League', 'the Saudi Pro League')):
    add('clubs', f'{short} players by nationality', f'male footballers at clubs in {name}, 2025/26', size(now[now.current_club_domestic_competition_id == lg]), '{0} player(s)', TS, fam=lg)
tr = csv('tm_transfers.csv.gz', f'{TM}/transfers.csv.gz')
tr['c'] = tr.player_id.map(nation)
tr = tr[tr.c.notna() & tr.transfer_fee.gt(0)]
add('clubs', 'Record football transfer fee', 'transfer fee paid for a country’s most expensive male footballer, up to 2026', tr.groupby('c').transfer_fee.max(), eur, TS12, adj=HIGH, scopes=('world', 'africa', 'americas', 'asia'))
hg = now[now.height_in_cm.between(150, 215)].groupby('c').height_in_cm.agg(['mean', 'count'])
add('clubs', 'Height of professional footballers', 'average height of male professional footballers, 2025/26', hg[hg['count'] >= 40]['mean'], '{1} cm', TS, adj=('Greatest', 'Smallest'), dirs='both', count=False,
    note='Countries with at least 40 players in top leagues.')

# ---------- Athletics ----------

wa = csv('wath.csv', f'{GH}/thomascamminady/world-athletics-database/main/data/data.csv', sep=';', on_bad_lines='skip')
wa['c'] = wa.Nat.map(ioc)
wa = wa[wa.c.notna()]


def mark(m):
    """'2:01:09', '9.58' or '41:37.9h' as a number (seconds, metres or points)."""
    parts = re.sub(r'[^0-9:.]', '', str(m)).split(':')
    try:
        return sum(float(x) * 60 ** i for i, x in enumerate(reversed(parts)))
    except ValueError:
        return np.nan


wa['m'] = wa.Mark.map(mark)
wa = wa[wa.m.gt(0)]
WAS = 'World Athletics all-time lists, July 2023'


def clock(places):
    """Format a time stored as negative seconds, so that the fastest ranks highest."""
    def f(v):
        v = round(abs(v), places)
        h, r = divmod(v, 3600)
        m, s = divmod(r, 60)
        sec = f'{s:0{3 + places if places else 2}.{places}f}'
        return f'{h:.0f}:{m:02.0f}:{sec}' if h else f'{m:.0f}:{sec}' if m else f'{s:.{places}f} seconds'
    return f


TRACK = {'100 Metres': '100 metres', 'Marathon': 'marathon', '200 Metres': '200 metres', '400 Metres': '400 metres', '800 Metres': '800 metres', '1500 Metres': '1,500 metres',
         '5000 Metres': '5,000 metres', '10000 Metres': '10,000 metres', 'Half Marathon': 'half marathon', '3000 Metres Steeplechase': 'steeplechase', '110 Metres Hurdles': '110 metres hurdles',
         '100 Metres Hurdles': '100 metres hurdles', '400 Metres Hurdles': '400 metres hurdles', 'One Mile': 'mile'}
FIELD = {'High Jump': ('high jump', 'Highest'), 'Long Jump': ('long jump', 'Longest'), 'Triple Jump': ('triple jump', 'Longest'), 'Pole Vault': ('pole vault', 'Highest'),
         'Javelin Throw': ('javelin throw', 'Longest'), 'Shot Put': ('shot put', 'Longest'), 'Discus Throw': ('discus throw', 'Longest'), 'Hammer Throw': ('hammer throw', 'Longest'),
         'Decathlon': ('decathlon score', 'Highest'), 'Heptathlon': ('heptathlon score', 'Highest')}
for ev, name in {**TRACK, **FIELD}.items():
    for sex, who in (('male', 'men’s'), ('female', 'women’s')):
        best = wa[(wa.Event == ev) & (wa.Sex == sex)].groupby('c').m
        if len(best) < 25:
            continue
        wide = REGIONS if ev in ('100 Metres', '200 Metres', '400 Metres', 'Marathon', 'Long Jump', '800 Metres') else WORLD
        o = dict(count=False, scopes=wide, fam=ev + sex)
        if ev in TRACK:
            add('athletics', f'Fastest {who} {name}', f'{who} {name} by a country’s athletes, up to July 2023', -best.min(), clock(0 if 'Marathon' in ev else 2), WAS, adj=('Fastest', 'Slowest'), **o)
        else:
            nm, a = name
            add('athletics', f'Best {who} {nm}', f'{who} {nm} by a country’s athletes, up to July 2023', best.max(), '{0} points' if 'score' in nm else '{2} m', WAS, adj=(a, 'Lowest'), **o)
for title, what, ev, sex, lim in (
        ('Men with a sub-10-second 100 metres', 'men who have run 100 metres in under 10 seconds', '100 Metres', 'male', 10),
        ('Women with a sub-11-second 100 metres', 'women who have run 100 metres in under 11 seconds', '100 Metres', 'female', 11),
        ('Men with a sub-20-second 200 metres', 'men who have run 200 metres in under 20 seconds', '200 Metres', 'male', 20),
        ('Men with a sub-45-second 400 metres', 'men who have run 400 metres in under 45 seconds', '400 Metres', 'male', 45),
        ('Men with a marathon under 2 hours 10 minutes', 'men who have run a marathon in under 2 hours 10 minutes', 'Marathon', 'male', 7800),
        ('Women with a marathon under 2 hours 25 minutes', 'women who have run a marathon in under 2 hours 25 minutes', 'Marathon', 'female', 8700),
        ('Men with an 800 metres under 1:45', 'men who have run 800 metres in under 1 minute 45 seconds', '800 Metres', 'male', 105),
        ('Women with an 800 metres under two minutes', 'women who have run 800 metres in under two minutes', '800 Metres', 'female', 120),
        ('Men with a long jump of 8 metres', 'men who have jumped at least 8 metres in the long jump', 'Long Jump', 'male', -8),
        ('Men with a high jump of 2.30 metres', 'men who have cleared at least 2.30 metres in the high jump', 'High Jump', 'male', -2.3),
        ('Men with a pole vault of 5.80 metres', 'men who have cleared at least 5.80 metres in the pole vault', 'Pole Vault', 'male', -5.8),
        ('Women with a javelin throw of 60 metres', 'women who have thrown the javelin at least 60 metres', 'Javelin Throw', 'female', -60),
        ('Men with a javelin throw of 80 metres', 'men who have thrown the javelin at least 80 metres', 'Javelin Throw', 'male', -80),
        ('Men with a shot put of 20 metres', 'men who have put the shot at least 20 metres', 'Shot Put', 'male', -20)):
    q = wa[(wa.Event == ev) & (wa.Sex == sex)]
    q = q[q.m >= -lim] if lim < 0 else q[q.m < lim]
    add('running', title, f'{what}, up to July 2023', size(q.drop_duplicates(['Competitor', 'DOB'])), '{0} athlete(s)', WAS, fam=title)
lm = csv('london.csv', f'{TT}/2023/2023-04-25/winners.csv')
add('running', 'London Marathon titles', 'London Marathon titles in the men’s, women’s and wheelchair races, 1981–2022', size(lm.assign(c=lm.Nationality.map(person))), '{0} title(s)', 'London Marathon via TidyTuesday')
ul = csv('ultra.csv', f'{TT}/2021/2021-10-26/ultra_rankings.csv')
ul['c'] = ul.nationality.map(ioc)
US_ = 'International Trail Running Association via TidyTuesday'
add('running', 'Ultramarathon runners', 'different runners in major 100-mile trail races, 2012–2021', size(ul.drop_duplicates('runner')), '{0} runner(s)', US_, scopes=('world', 'asia', 'europe', 'americas'))
add('running', 'Ultramarathon podium finishes', 'top-three finishes in major 100-mile trail races, 2012–2021', size(ul[ul['rank'] <= 3]), '{0} podium(s)', US_)

# ---------- Chess ----------

with zipfile.ZipFile(get('fide.zip', 'https://ratings.fide.com/download/standard_rating_list.zip')) as z:
    head, *lines = z.read(z.namelist()[0]).decode('utf8', 'replace').splitlines()
month, year = re.search(r'\b([A-Z]{3})(\d\d)\b', head).groups()
year = 2000 + int(year)
cut = lambda l, name, width: l[head.index(name):head.index(name) + width].strip()
num = lambda s: int(s) if s.isdigit() else 0
ch = pd.DataFrame([(ioc(cut(l, 'Fed', 3)), cut(l, 'Sex', 1), cut(l, 'Tit', 4), cut(l, 'WTit', 4), num(cut(l, f'{month}{year % 100}', 5)), num(cut(l, 'B-day', 4)), 'i' in l[head.index('Flag'):])
                   for l in lines], columns=['c', 'sex', 'title', 'wtitle', 'elo', 'born', 'idle'])
ch = ch[ch.c.notna()]
act = ch[~ch.idle]
CS = f'FIDE rating list, {month.title()} {year}'
n = size(act)
women_, kids = act[act.sex == 'F'], act[act.born >= year - 18]
top10 = act.sort_values('elo', ascending=False).groupby('c').elo.apply(lambda s: s.head(10).mean() if len(s) >= 10 else np.nan).dropna()
pop = wb('SP.POP.TOTL').ffill(axis=1).iloc[:, -1]
pop = pop[pop >= 1e6]
gm = size(ch[ch.title == 'GM'])
RATED, PLAYERS = 'rating {0}', '{0} player(s)'
add('chess', 'Chess grandmasters', 'chess grandmasters', gm, '{0} grandmaster(s)', CS, scopes=REGIONS)
add('chess', 'Rated chess players', 'active players with an official international chess rating', n, PLAYERS, CS, scopes=REGIONS)
add('chess', 'Highest-rated chess player', 'chess rating of a country’s best active player', act.groupby('c').elo.max(), RATED, CS, adj=HIGH, scopes=REGIONS, count=False)
add('chess', 'Strength of the top 10 chess players', 'average chess rating of a country’s ten best active players', top10, RATED, CS, adj=HIGH, scopes=REGIONS, count=False)
add('chess', 'Women with a chess rating', 'active women with an official international chess rating', size(women_), '{0} women', CS, scopes=('world', 'africa', 'asia'))
add('chess', 'Highest-rated woman in chess', 'chess rating of a country’s best active woman', women_.groupby('c').elo.max(), RATED, CS, adj=HIGH, scopes=('world', 'europe', 'asia'), count=False)
add('chess', 'Woman grandmasters in chess', 'chess players with the woman grandmaster title', size(ch[ch.wtitle == 'WGM']), PLAYERS, CS)
add('chess', 'International masters in chess', 'chess players with the international master title', size(ch[ch.title == 'IM']), PLAYERS, CS, scopes=('world', 'africa', 'asia', 'americas'))
add('chess', 'FIDE masters in chess', 'chess players with the FIDE master title', size(ch[ch.title == 'FM']), PLAYERS, CS, scopes=('world', 'africa'))
add('chess', 'Chess players aged 18 and under', 'active rated chess players aged 18 and under', size(kids), PLAYERS, CS, scopes=('world', 'africa', 'europe'))
add('chess', 'Highest-rated young chess player', 'chess rating of a country’s best player aged 18 and under', kids.groupby('c').elo.max(), RATED, CS, adj=HIGH, count=False)
add('chess', 'Chess players rated 2500 or higher', 'active chess players rated 2500 or higher', size(act[act.elo >= 2500]), PLAYERS, CS)
add('chess', 'Chess players aged 65 and over', 'active rated chess players aged 65 and over', size(act[act.born.between(1900, year - 65)]), PLAYERS, CS)
few = dict(adj=HIGH, dirs='both', count=False, note='Countries with at least 200 players.')
add('chess', 'Share of women in chess', 'share of women among active rated chess players', act.groupby('c').sex.agg(lambda s: (s == 'F').mean() * 100)[n >= 200], '{1}%', CS, **few)
add('chess', 'Average age of chess players', 'average age of active rated chess players', (year - act[act.born > 1900].groupby('c').born.mean())[n >= 200], '{1} years', CS, **few)
few = dict(note='Countries with at least a million people.', count=False)
add('chess', 'Chess grandmasters per person', 'chess grandmasters per million people', (gm / pop * 1e6).reindex(pop.index).fillna(0), '{2} per million', CS + ', and World Bank', scopes=('world', 'asia'), **few)
add('chess', 'Rated chess players per person', 'active rated chess players per million people', (n / pop * 1e6).reindex(pop.index).fillna(0), '{0} per million', CS + ', and World Bank', scopes=('world', 'africa', 'asia', 'americas'), **few)

# ---------- Formula One ----------

f1zip = zipfile.ZipFile(get('f1db.zip', 'https://github.com/f1db/f1db/releases/download/v2026.23.0/f1db-csv.zip'))
f1 = lambda name: pd.read_csv(f1zip.open(f'f1db-{name}.csv'), low_memory=False)
FC = f1('countries').set_index('id').alpha2Code
dr, races, rr, con = f1('drivers'), f1('races'), f1('races-race-results'), f1('constructors')
dr['c'], con['c'] = dr.nationalityCountryId.map(FC), con.countryId.map(FC)
FSRC, SPAN = 'F1DB, 2026', '1950–2026'
for title, what, col, fmt in (
        ('race wins', 'Formula One races won', 'totalRaceWins', WINS), ('podiums', 'Formula One podium finishes', 'totalPodiums', '{0} podium(s)'),
        ('pole positions', 'Formula One pole positions', 'totalPolePositions', '{0} pole position(s)'), ('fastest laps', 'Formula One fastest race laps', 'totalFastestLaps', '{0} fastest lap(s)'),
        ('race starts', 'Formula One race starts', 'totalRaceStarts', '{0} start(s)'), ('laps', 'Formula One race laps completed', 'totalRaceLaps', '{0} laps'),
        ('world titles', 'Formula One world titles won', 'totalChampionshipWins', '{0} title(s)')):
    add('f1', f'Formula One {title}', f'{what} by a country’s drivers, {SPAN}', dr.groupby('c')[col].sum(), fmt, FSRC)
DRIVERS = '{0} driver(s)'
add('f1', 'Formula One drivers', f'different drivers who have started a Formula One race, {SPAN}', size(dr[dr.totalRaceStarts > 0]), DRIVERS, FSRC, scopes=('world', 'europe', 'americas'))
add('f1', 'Formula One race winners', f'different drivers who have won a Formula One race, {SPAN}', size(dr[dr.totalRaceWins > 0]), DRIVERS, FSRC)
add('f1', 'Drivers on a Formula One podium', f'different drivers with a top-three finish in Formula One, {SPAN}', size(dr[dr.totalPodiums > 0]), DRIVERS, FSRC)
held = races[races.id.isin(rr.raceId)].assign(c=lambda f: f.circuitId.map(f1('circuits').set_index('id').countryId).map(FC))
add('f1', 'Formula One races hosted', f'Formula One world championship races hosted, {SPAN}', size(held), '{0} race(s)', FSRC, scopes=('world', 'europe'))
add('f1', 'Formula One races hosted since 2000', 'Formula One races hosted, 2000–2026', size(held[held.year >= 2000]), '{0} race(s)', FSRC)
add('f1', 'Formula One circuits', f'different circuits that have hosted a Formula One race, {SPAN}', size(held.drop_duplicates('circuitId')), '{0} circuit(s)', FSRC)
rr['c'] = rr.driverId.map(dr.set_index('id').c)
add('f1', 'Formula One retirements', f'races that a country’s drivers failed to finish in Formula One, {SPAN}', size(rr[rr.positionText == 'DNF']), '{0} retirement(s)', FSRC)
add('f1', 'Formula One teams', f'constructors that have started a Formula One race, {SPAN}', size(con[con.totalRaceStarts > 0]), '{0} constructor(s)', FSRC)
starts = dr.groupby('c').totalRaceStarts.sum()
add('f1', 'Formula One podium rate', f'share of race starts by a country’s drivers that ended on a Formula One podium, {SPAN}', (dr.groupby('c').totalPodiums.sum() / starts * 100)[starts >= 100], '{1}%', FSRC,
    adj=HIGH, count=False, note='Countries with at least 100 starts.')
for a, b in ((2010, 2026), (1990, 2009), (1970, 1989), (1950, 1969)):
    z, when = rr[rr.year.between(a, b)], f'between {a} and {b}'
    add('f1 eras', f'Formula One podiums, {a}–{b}', f'Formula One podium finishes by a country’s drivers {when}', size(z[z.positionNumber <= 3]), '{0} podium(s)', FSRC, fam=f'f1{a}')
    add('f1 eras', f'Formula One wins, {a}–{b}', f'Formula One races won by a country’s drivers {when}', size(z[z.positionNumber == 1]), WINS, FSRC, fam=f'f1{a}')
    add('f1 eras', f'Formula One drivers, {a}–{b}', f'different drivers in Formula One races {when}', size(z[z.positionText != 'DNQ'].drop_duplicates('driverId')), DRIVERS, FSRC, fam=f'f1{a}')

# ---------- Tennis (men) ----------

tn = pd.concat([csv(f'tml_{y}.csv', f'{GH}/Tennismylife/TML-Database/master/{y}.csv') for y in range(1968, 2026)], ignore_index=True)
tn['year'] = tn.tourney_date // 10000
tn['c'], tn['lc'] = tn.winner_ioc.map(ioc), tn.loser_ioc.map(ioc)
P68 = '1968–2025'
TNS = f'TML tennis database, {P68}'
one = lambda side, code: tn[['year', code, f'{side}_id', f'{side}_rank', f'{side}_ht']].set_axis(['year', 'c', 'id', 'rank', 'ht'], axis=1)
seen = pd.concat([one('winner', 'c'), one('loser', 'lc')])
seen = seen[seen.c.notna()]
fin = tn[tn['round'] == 'F']
tour = fin[fin.tourney_level.isin(['A', '250', '500', 'M', 'G', 'F'])]
sl = tn[tn.tourney_level == 'G']
TITLES, PLAYERS_ = '{0} title(s)', '{0} player(s)'
add('tennis', 'Men’s tennis titles', f'top-level men’s singles tennis titles, {P68}', size(tour), TITLES, TNS, scopes=('world', 'europe', 'americas'))
add('tennis', 'Men’s Grand Slam tennis titles', f'men’s singles Grand Slam tennis titles, {P68}', size(fin[fin.tourney_level == 'G']), TITLES, TNS)
add('tennis', 'Men’s Grand Slam tennis match wins', f'men’s singles matches won at Grand Slam tennis tournaments, {P68}', size(sl), WINS, TNS, scopes=('world', 'asia', 'americas'))
for tname, lab in (('wimbledon', 'Wimbledon'), ('roland garros', 'the French Open'), ('australian open', 'the Australian Open'), ('us open', 'the US Open')):
    z, short = sl[sl.tourney_name.str.lower() == tname], lab.replace('the ', '')
    add('tennis', f'{short} men’s singles wins', f'men’s singles matches won at {lab}, {P68}', size(z), WINS, TNS, fam=short)
    add('tennis', f'{short} men’s semi-final places', f'men’s singles semi-final places at {lab}, {P68}', size(z[z['round'] == 'QF']), '{0} place(s)', TNS, fam=short)
add('tennis', 'Men’s Masters tennis titles', 'men’s singles titles at Masters 1000 tennis tournaments, 1990–2025', size(fin[(fin.tourney_level == 'M') & (fin.year >= 1990)]), TITLES, TNS)
add('tennis', 'Men’s tennis finals', f'places in top-level men’s singles tennis finals, {P68}', size(pd.concat([tour, tour.assign(c=tour.lc)])), '{0} final(s)', TNS, scopes=('world', 'europe'))
for s_ in ('Clay', 'Grass', 'Hard'):
    add('tennis', f'Men’s {s_.lower()}-court tennis titles', f'men’s singles tennis titles on {s_.lower()} courts, {P68}', size(tour[tour.surface == s_]), TITLES, TNS, fam=s_)
best = seen[seen['rank'] > 0].groupby(['c', 'id'])['rank'].min().reset_index()
add('tennis', 'Men in the tennis top 10', 'different men who have played while ranked in the tennis top 10, 1973–2025', size(best[best['rank'] <= 10]), PLAYERS_, TNS)
add('tennis', 'Men in the tennis top 100', 'different men who have played while ranked in the tennis top 100, 1973–2025', size(best[best['rank'] <= 100]), PLAYERS_, TNS, scopes=('world', 'europe', 'asia', 'americas'))
add('tennis', 'Men’s tennis match wins since 2020', 'top-level men’s singles tennis matches won, 2020–2025', size(tn[tn.year >= 2020]), WINS, TNS, fam='tennis20')
add('tennis', 'Men’s tennis titles since 2010', 'top-level men’s singles tennis titles, 2010–2025', size(tour[tour.year >= 2010]), TITLES, TNS, fam='tennis10')
ace = pd.concat([tn[['c', 'w_ace']].set_axis(['c', 'a'], axis=1), tn[['lc', 'l_ace']].set_axis(['c', 'a'], axis=1)])
add('tennis', 'Aces in men’s tennis', 'aces served by a country’s players in top-level men’s tennis, 1991–2025', ace.groupby('c').a.sum(), '{0} aces', TNS)
ht = seen[seen.ht.between(150, 215)].drop_duplicates('id').groupby('c').ht.agg(['mean', 'count'])
add('tennis', 'Height of male tennis players', f'average height of top-level male tennis players, {P68}', ht[ht['count'] >= 20]['mean'], '{1} cm', TNS, adj=('Greatest', 'Smallest'), dirs='both', count=False, note='Countries with at least 20 players.')
add('tennis', 'Davis Cup singles wins', f'singles matches won in the Davis Cup, {P68}', size(tn[tn.tourney_level == 'D']), WINS, TNS, scopes=('world', 'asia', 'americas', 'europe'))


# ---------- Cricket ----------

def innings(info, inn, t, row):
    """Add one innings to a team's row."""
    bat, runs, wickets, total = inn['team'] == t, Counter(), Counter(), 0
    for d in (d for over in inn.get('overs', []) for d in over['deliveries']):
        total += d['runs']['total']
        runs[d['batter']] += d['runs']['batter']
        if bat:
            row['sixes'] += d['runs']['batter'] == 6 and not d['runs'].get('non_boundary')
        else:
            for w in d.get('wickets', []):
                row['wickets'] += not w['kind'].startswith('retired')
                wickets[d['bowler']] += w['kind'] in ('bowled', 'caught', 'caught and bowled', 'lbw', 'stumped', 'hit wicket')
    if bat:
        row['high'], row['best'] = max(row['high'], total), max([row['best'], *runs.values()])
        row['hundreds'] += sum(v >= 100 for v in runs.values())
    else:
        row['five'] += sum(v >= 5 for v in wickets.values())


def cricket():
    rows = []
    for name in ('t20s', 'odis', 'tests'):
        with zipfile.ZipFile(get('cric_t20.zip' if name == 't20s' else f'{name}.zip', f'https://cricsheet.org/downloads/{name}_json.zip')) as z:
            for member in (m for m in z.namelist() if m.endswith('.json')):
                match = json.loads(z.read(member))
                info = match['info']
                out = info.get('outcome', {})
                winner = out.get('winner') or out.get('eliminator') or out.get('bowl_out')
                for t in info['teams']:
                    row = dict(type=name, g=info['gender'], team=t, won=winner == t, **dict.fromkeys(('sixes', 'hundreds', 'wickets', 'high', 'best', 'five'), 0))
                    for inn in match.get('innings', []):
                        if not inn.get('super_over'):
                            innings(info, inn, t, row)
                    rows.append(row)
    return pd.DataFrame(rows)


ck = derived('cricket_teams', cricket)
ck['c'] = ck.team.map(team)
ck = ck[ck.c.notna()]
CKS = 'Cricsheet, December 2026'
for ty, g, lab, nm, per in (('t20s', 'male', 'Men’s Twenty20 cricket', 'men’s Twenty20 internationals', '2005–2026'), ('t20s', 'female', 'Women’s Twenty20 cricket', 'women’s Twenty20 internationals', '2009–2026'),
                            ('odis', 'male', 'Men’s one-day cricket', 'men’s one-day internationals', '2002–2026'), ('tests', 'male', 'Men’s Test cricket', 'men’s Test matches', '2001–2026'),
                            ('odis', 'female', 'Women’s one-day cricket', 'women’s one-day internationals', '2007–2026')):
    z = ck[(ck.type == ty) & (ck.g == g)]
    by, n = z.groupby('c'), size(z)
    sc = REGIONS if ty == 't20s' else WORLD
    k = dict(uk=True, fam=ty + g)
    add('cricket', f'{lab}: wins', f'matches won in {nm}, {per}', size(z[z.won]), WINS, CKS, scopes=sc, **k)
    add('cricket', f'{lab}: matches', f'{nm} played, {per}', n, GAMES, CKS, scopes=sc, **k)
    add('cricket', f'{lab}: centuries', f'individual centuries in {nm}, {per}', by.hundreds.sum(), lambda v: f'{v:,.0f} centur' + ('y' if v == 1 else 'ies'), CKS, **k)
    add('cricket', f'{lab}: sixes', f'sixes hit in {nm}, {per}', by.sixes.sum(), '{0} six(es)', CKS, scopes=sc[:3], **k)
    add('cricket', f'{lab}: highest team score', f'team score in one innings in {nm}, {per}', by.high.max(), '{0} runs', CKS, adj=HIGH, scopes=sc[:4], **k)
    add('cricket', f'{lab}: highest individual score', f'individual score in one innings in {nm}, {per}', by.best.max(), '{0} runs', CKS, adj=HIGH, scopes=sc[:2], **k)
    add('cricket', f'{lab}: five-wicket hauls', f'five-wicket hauls by a bowler in {nm}, {per}', by.five.sum(), '{0} haul(s)', CKS, **k)
    add('cricket', f'{lab}: wickets', f'wickets taken in {nm}, {per}', by.wickets.sum(), '{0} wicket(s)', CKS, **k)
    if ty == 't20s':
        add('cricket', f'{lab}: win percentage', f'share of matches won in {nm}, {per}', (by.won.mean() * 100)[n >= 50], '{1}%', CKS, adj=HIGH, dirs='both', count=False, note='Teams with at least 50 matches.', **k)

# ---------- Mountains, North American leagues, other sports ----------

hm = csv('comm.csv', f'{TT}/2020/2020-09-22/members.csv')
hm['c'] = hm.citizenship.map(person)
hm = hm[hm.c.notna()]
HS = 'Himalayan Database via TidyTuesday, 1905–2019'
ev = hm[hm.peak_name == 'Everest']
up = ev[ev.success]
SUMMITS, MEMBERS = '{0} summit(s)', '{0} member(s)'
add('mountains', 'Everest summits', 'successful climbs of Mount Everest by a country’s climbers, up to 2019', size(up), SUMMITS, HS, scopes=('world', 'europe', 'asia', 'americas'), frg=True)
add('mountains', 'Everest summits by women', 'successful climbs of Mount Everest by a country’s women, up to 2019', size(up[up.sex == 'F']), SUMMITS, HS)
add('mountains', 'Everest summits without bottled oxygen', 'climbs of Mount Everest without bottled oxygen, up to 2019', size(up[~up.oxygen_used.astype(bool)]), SUMMITS, HS)
add('mountains', 'Everest expedition members', 'members of Mount Everest expeditions, up to 2019, counted once per expedition', size(ev), MEMBERS, HS, scopes=('world', 'europe'), frg=True)
add('mountains', 'Himalayan expedition members', 'members of climbing expeditions in the Nepal Himalaya, up to 2019, counted once per expedition', size(hm), MEMBERS, HS, scopes=('world', 'europe', 'asia', 'americas'), frg=True)
for pk in ('Cho Oyu', 'Manaslu', 'Ama Dablam', 'Lhotse', 'Annapurna I', 'Kangchenjunga'):
    add('mountains', f'{pk} summits', f'successful climbs of {pk} in the Himalaya by a country’s climbers, up to 2019', size(hm[(hm.peak_name == pk) & hm.success]), SUMMITS, HS, frg=True, fam=pk)

nb = csv('nba_seasons.csv', f'{GH}/Brescou/NBA-dataset-stats-player-team/main/player/player_index.csv').drop_duplicates('PERSON_ID')
nb['c'] = nb.COUNTRY.map(person)
NS = 'NBA player index, 2022'
add('leagues', 'NBA players by country', 'players who have appeared in the NBA, 1946–2022', size(nb), PLAYERS_, NS, scopes=('world', 'africa', 'europe'))
add('leagues', 'NBA players since 2010', 'players who appeared in the NBA between 2010 and 2022', size(nb[nb.TO_YEAR >= 2010]), PLAYERS_, NS)
feet = nb.HEIGHT.str.extract(r'(\d+)-(\d+)').astype(float)
add('leagues', 'Tallest NBA player by country', 'NBA players by country, 1946–2022, comparing each country’s tallest', (feet[0] * 30.48 + feet[1] * 2.54).groupby(nb.c).max(), '{0} cm', NS, adj=('Tallest', 'Shortest'), count=False)
nh = csv('nhl_births.csv', f'{TT}/2024/2024-01-09/nhl_rosters.csv')
nh['c'] = nh.birth_country.map(code_of)
nh['y'] = nh.season // 10000
NHS = 'NHL rosters via TidyTuesday'
born = 'by country of birth'
for title, what, q in (
        ('NHL players by birthplace', f'ice hockey players in the NHL {born}, 1917–2024', nh), ('NHL players in 2023/24', f'ice hockey players in the NHL in 2023/24 {born}', nh[nh.y == 2023]),
        ('NHL goalkeepers by birthplace', f'ice hockey goalkeepers in the NHL {born}, 1917–2024', nh[nh.position_type == 'goalies']),
        ('NHL defenders by birthplace', f'ice hockey defenders in the NHL {born}, 1917–2024', nh[nh.position_type == 'defensemen']),
        ('NHL players in the 1990s', f'ice hockey players in the NHL in the 1990s {born}', nh[nh.y.between(1990, 1999)])):
    add('leagues', title, what, size(q.drop_duplicates('player_id')), PLAYERS_, NHS, fam=title)
mb = csv('lahman_people.csv', f'{GH}/cbwinslow/baseballdatabank/master/core/People.csv')
mb['c'] = mb.birthCountry.map(lambda x: person(x) if isinstance(x, str) else None)
mb = mb[mb.debut.notna()]
add('leagues', 'Major League Baseball players', f'Major League Baseball players {born}, 1871–2022', size(mb), PLAYERS_, 'Lahman Baseball Database, 2022', scopes=('world', 'europe'))
add('leagues', 'New baseball players since 2000', f'players making their Major League Baseball debut {born}, 2000–2022', size(mb[mb.debut >= '2000']), PLAYERS_, 'Lahman Baseball Database, 2022', fam='mlb2000')

st = csv('tdf_stages.csv', f'{TT}/2020/2020-04-07/tdf_stages.csv')
st['c'] = st.Winner_Country.str.extract(r'([A-Z]{3})')[0].map(ioc)
st['y'] = st.Date.str[:4].astype(int)
TD, STAGES = 'Tour de France stages via TidyTuesday', '{0} stage win(s)'
add('others', 'Tour de France stage wins', 'Tour de France stages won by a country’s riders, 1903–2017', size(st), STAGES, TD, frg=True)
add('others', 'Tour de France stage wins since 1990', 'Tour de France stages won by a country’s riders, 1990–2017', size(st[st.y >= 1990]), STAGES, TD, fam='tdf90')
add('others', 'Tour de France stage winners', 'different riders with a Tour de France stage win, 1903–2017', size(st.drop_duplicates('Winner')), '{0} rider(s)', TD, frg=True)

bv = csv('beach.csv', f'{TT}/2020/2020-05-19/vb_matches.csv', usecols=['circuit', 'country', 'tournament', 'year', 'gender', 'w_p1_country', 'bracket'])
bv = bv[bv.circuit == 'FIVB'].assign(c=lambda f: f.w_p1_country.map(person))
BS = 'BigTimeStats via TidyTuesday, 2000–2019'
for g, w in (('M', 'men'), ('W', 'women')):
    z = bv[bv.gender == g]
    add('others', f'Beach volleyball wins by {w}', f'matches won by {w}’s pairs on the beach volleyball world tour, 2000–2019', size(z), WINS, BS, fam='beach' + g)
add('others', 'Beach volleyball events hosted', 'beach volleyball world tour events hosted, 2000–2019', size(bv.drop_duplicates(['country', 'tournament', 'year']).assign(c=lambda f: f.country.map(person))), '{0} event(s)', BS)

for f_, name, nm, short in (('fifteens', 'w15.csv', '15-a-side rugby', 'Women’s rugby union'), ('sevens', 'w7.csv', 'rugby sevens', 'Women’s rugby sevens')):
    r = csv(name, f'{TT}/2022/2022-05-24/{f_}.csv')
    y0 = r.date.str[:4].min()
    g = pd.concat([r.assign(t=r.team_1, s=pd.to_numeric(r.score_1, errors='coerce')), r.assign(t=r.team_2, s=pd.to_numeric(r.score_2, errors='coerce'))])
    g['c'] = g.t.map(team)
    RS = 'Women’s rugby results via TidyTuesday'
    add('others', f'{short}: wins', f'matches won in women’s international {nm}, {y0}–2022', size(g[g.t == g.winner]), WINS, RS, fam=f_, **E)
    add('others', f'{short}: points', f'points scored in women’s international {nm}, {y0}–2022', g.groupby('c').s.sum(), '{0} point(s)', RS, fam=f_, **E)
    add('others', f'{short}: matches', f'matches played in women’s international {nm}, {y0}–2022', size(g), GAMES, RS, fam=f_, **E)

gf = csv('golf.csv', f'{GH}/octonion/golf/master/rankings/csv/rankings.csv', sep='\t')
gf['c'] = gf.country.map(ioc)
GS = 'Official World Golf Ranking, 2014'
add('others', 'Men in the golf world ranking', 'men in the Official World Golf Ranking in 2014', size(gf), '{0} golfer(s)', GS)
add('others', 'Men in the golf top 200', 'men in the top 200 of the Official World Golf Ranking in 2014', size(gf[gf.this_week <= 200]), '{0} golfer(s)', GS, fam='golf200')
add('others', 'Best-ranked male golfer', 'world ranking of a country’s top male golfer in 2014', -gf.groupby('c').this_week.min(), lambda v: f'ranked {-v:.0f}', GS, adj=('Best', 'Worst'), count=False, fam='golfbest')


def powerlifting():
    with zipfile.ZipFile(get('openpl.zip', 'https://openpowerlifting.gitlab.io/opl-csv/files/openpowerlifting-latest.zip')) as z:
        return pd.read_csv(z.open(next(n for n in z.namelist() if n.endswith('.csv'))), low_memory=False,
                           usecols=['Name', 'Sex', 'Equipment', 'Best3SquatKg', 'Best3BenchKg', 'Best3DeadliftKg', 'Country'])


pw = derived('powerlifting', powerlifting)
pw['c'] = pw.Country.map({n: person(n) for n in pw.Country.dropna().unique()})
pw = pw[pw.c.notna()]
PS, LIFTERS = 'OpenPowerlifting, December 2026', '{0} lifter(s)'
for sex, w in (('M', 'men’s'), ('F', 'women’s')):
    for col, lift in (('Best3BenchKg', 'bench press'), ('Best3SquatKg', 'squat'), ('Best3DeadliftKg', 'deadlift')):
        z = pw[(pw.Equipment == 'Raw') & (pw.Sex == sex)]
        add('others', f'Heaviest {w} {lift}', f'{w} {lift} by a country’s lifters in unequipped powerlifting, up to 2026', z.groupby('c')[col].max(), '{1} kg', PS, adj=('Heaviest', 'Lightest'), count=False, fam=lift + sex)
people = pw.drop_duplicates(['Name', 'c'])
add('others', 'Competitive powerlifters', 'people recorded in powerlifting competitions, up to 2026', size(people), LIFTERS, PS, scopes=('world', 'africa', 'asia', 'americas'))
add('others', 'Women in powerlifting', 'women recorded in powerlifting competitions, up to 2026', size(people[people.Sex == 'F']), LIFTERS, PS, fam='plwomen')

# ---------- Choose ----------

# Most (worldwide, regional) topics a group may supply, so that no sport takes over. Metrics are listed best first.
CAPS = {'olympic sports': (32, 0), 'olympic sports gold': (14, 0), 'games': (28, 0), 'games gold': (8, 0), 'olympians': (22, 6), 'football': (17, 22), 'football decades': (16, 0),
        'football cups': (22, 7), 'women football': (14, 12), 'women football decades': (8, 0), 'fifa ranking': (9, 10), 'athletics': (32, 14)}
ONE_EACH = ('olympic sports', 'olympic sports gold')     # groups that list alternatives: use one topic per sport


def choose():
    """Keep the playable topics, up to each group's cap, and mix the groups together."""
    out, why = [], defaultdict(list)
    for group, metrics in GROUPS.items():
        for world, cap in zip((True, False), CAPS.get(group, (99, 99))):
            kept = []
            for m in metrics:
                if (m.scopes == WORLD) != world:
                    continue
                t = kit.topic(m, SCOPES[m.scopes[0]], m.dirs)
                if isinstance(t, str):
                    why[t].append(f'{m.title} [{m.scopes[0]} {m.dirs}]')
                elif len(kept) < cap and not (group in ONE_EACH and t['family'] in {k['family'] for k in kept}) and not any(k['family'] == t['family'] and k['scope'] == t['scope'] and k['dir'] == t['dir'] and len({*k['codes']} & {*t['codes']}) >= 9 for k in kept):
                    kept.append(t)
                    out.append((len(kept) / 100, m))
            print(f'  {group}: {len(kept)} {"worldwide" if world else "regional"}')
    for reason, titles in why.items():
        print(f'  {len(titles)} {reason}: {"; ".join(titles[:99 if "too long" in reason else 10])}')
    return [m for _, m in sorted(out, key=lambda x: x[0])]


if __name__ == '__main__':
    build('sport', choose())
