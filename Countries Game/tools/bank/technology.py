"""Technology topics: World Bank (ITU, WIPO, Global Findex), UNESCO, GitHub, OpenAlex, space catalogues, Our World in Data."""
import json
import pandas as pd
from education import uis
from kit import ISO3, NAMES, Metric, build, fetch, latest, owid, wb

M = []
POP = wb('SP.POP.TOTL').ffill(axis=1)
AREA = wb('AG.LND.TOTL.K2').ffill(axis=1).iloc[:, -1]
P, H = '{1}%', '{h}'
ITU, WIPO = 'ITU via World Bank', 'WIPO via World Bank'


def add(frame, title, what, fmt, src, since=2016, drop=(), **kw):
    """drop: countries whose figure is plainly wrong in the source."""
    frame = frame.drop(index=['VA', *drop], errors='ignore')
    vals, when = latest(frame, since)
    kw.setdefault('max_missing', 12)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def w(code, title, what, fmt, src='World Bank', **kw):
    add(wb(code), title, what, fmt, src, **kw)


def o(slug, title, what, fmt, src, col=None, **kw):
    add(owid(slug, col), title, what, fmt, f'{src} via Our World in Data', **kw)


def one(title, what, values, fmt, src, **kw):
    M.append(Metric(title, what, dict(values), fmt, src, **kw))


def per_person(frame, per=1e6):
    """Divide a frame of yearly totals by that year's population."""
    cols = [y for y in frame.columns if y in POP.columns]
    return frame[cols] / POP.reindex(index=frame.index)[cols] * per


_BIG = POP.iloc[:, -1]
BIG = list(_BIG[_BIG >= 1e6].index)   # one lab or web host can lift a tiny country to the top of a per-person list
BIG_NOTE = 'Only countries with over a million people.'

# ---------- Internet and phones ----------
w('IT.NET.USER.ZS', 'Internet users', 'share of people who use the internet', P, ITU)
o('number-of-internet-users', 'Number of internet users', 'number of people who use the internet', H, 'ITU', dirs='top')
_net = wb('IT.NET.USER.ZS')
_last, _when = latest(_net, 2016)
one('Rise in internet use since 2010', 'rise in the share of people who use the internet since 2010',
    {c: v - _net.loc[c, 2010] for c, v in _last.items() if pd.notna(_net.loc[c, 2010])}, '+{1} points',
    f'{ITU}, 2010 to latest', adj=('Biggest', 'Smallest'), dirs='top')
one('People without internet', 'number of people who do not use the internet',
    {c: (100 - v) / 100 * POP.loc[c].iloc[-1] for c, v in _last.items()}, H, f'{ITU}, {_when}', dirs='top')
w('IT.CEL.SETS.P2', 'Mobile phone subscriptions per person', 'number of mobile phone subscriptions per 100 people', '{0} per 100', ITU, drop=['FJ'])
w('IT.CEL.SETS', 'Mobile phone subscriptions', 'number of mobile phone subscriptions', H, ITU, dirs='top')
w('IT.MLT.MAIN.P2', 'Landline phones per person', 'number of landline phones per 100 people', '{1} per 100', ITU)
w('IT.MLT.MAIN', 'Landline phones', 'number of landline phone subscriptions', H, ITU, dirs='top')
w('IT.NET.BBND.P2', 'Home broadband per person', 'number of fixed broadband subscriptions per 100 people', '{1} per 100', ITU)
w('IT.NET.BBND', 'Home broadband subscriptions', 'number of fixed broadband subscriptions', H, ITU, dirs='top')
o('landline-internet-subscriptions-per-100-people-by-speed', 'Fast broadband per person', 'number of broadband lines of 10 Mbps or faster per 100 people',
  '{1} per 100', 'ITU', '_17_6_1__it_net_bbnd__10_mbps_and_over', family='Home broadband per person')
w('IT.NET.SECR.P6', 'Secure internet servers per person', 'number of secure internet servers per million people', '{h} per million', 'Netcraft via World Bank')
w('IT.NET.SECR', 'Secure internet servers', 'number of secure internet servers', H, 'Netcraft via World Bank', dirs='top')
_nw = 'population-covered-by-mobile-network-by-network-capability'
o(_nw, '4G coverage', 'share of people living within reach of a 4G mobile signal', P, 'ITU', '_9_c_1__it_mob_4gntwk', dirs='bottom')
o(_nw, '5G coverage', 'share of people living within reach of a 5G mobile signal', P, 'ITU', '_9_c_1__it_mob_5gntwk', dirs='top')
o(_nw, '3G coverage', 'share of people living within reach of a 3G mobile signal', P, 'ITU', '_9_c_1__it_mob_3gntwk', dirs='bottom')
o('share-population-mobile-phone', 'Mobile phone ownership', 'share of people who own a mobile phone', P, 'ITU', max_missing=14)
one('Mobile phones in 2000', 'number of mobile phone subscriptions per 100 people in 2000', wb('IT.CEL.SETS.P2')[2000].dropna(), '{1} per 100', f'{ITU}, 2000', max_missing=12, dirs='top')
one('Mobile phones in 2010', 'number of mobile phone subscriptions per 100 people in 2010', wb('IT.CEL.SETS.P2')[2010].dropna(), '{1} per 100', f'{ITU}, 2010', max_missing=12)
one('Internet users in 2010', 'share of people who used the internet in 2010', _net[2010].dropna(), P, f'{ITU}, 2010', max_missing=12)
one('Internet users in 2000', 'share of people who used the internet in 2000', _net[2000].dropna(), P, f'{ITU}, 2000', max_missing=12, dirs='top')
_tel = wb('IT.MLT.MAIN')
one('Fall in landlines since 2005', 'fall in the number of landline phones since 2005',
    {c: (1 - v / _tel.loc[c, 2005]) * 100 for c, v in latest(_tel, 2018)[0].items() if _tel.loc[c, 2005] > 5000}, P,
    f'{ITU}, 2005 to latest', adj=('Biggest', 'Smallest'), dirs='top', max_missing=12)


add(wb('IT.NET.USER.MA.ZS') - wb('IT.NET.USER.FE.ZS'), 'Internet gap between men and women', 'gap between the shares of men and women who use the internet',
    '{1} points', ITU, since=2014, adj=('Biggest', 'Smallest'), dirs='top', max_missing=16)
_bb = wb('IT.NET.BBND.P2')
one('Rise in home broadband since 2010', 'rise in broadband subscriptions per 100 people since 2010',
    {c: v - _bb.loc[c, 2010] for c, v in latest(_bb, 2018)[0].items() if pd.notna(_bb.loc[c, 2010])}, '+{1} per 100', f'{ITU}, 2010 to latest', adj=('Biggest', 'Smallest'), dirs='top')


# ---------- Digital money: the Global Findex survey of adults, where a zero means the question was not asked ----------
def findex(code):
    url = f'https://api.worldbank.org/v2/country/all/indicator/{code}?format=json&per_page=20000&source=28'
    rows = json.loads(fetch(url, f'findex_{code}.json').read_text('utf8'))[1]
    d = pd.DataFrame([(ISO3[r['country']['id']], int(r['date']), r['value']) for r in rows if r['country']['id'] in ISO3 and r['value']], columns=['c', 'y', 'v'])
    return d.pivot_table(index='c', columns='y', values='v')


def f(code, title, what, since=2021, **kw):
    """Each country's newest answer: the 2021 and 2024 rounds asked different countries."""
    d = findex(code)
    d = d[[y for y in d.columns if y >= since]].dropna(how='all')
    kw.setdefault('max_missing', 12)
    one(title, what, d.ffill(axis=1).iloc[:, -1].drop('VA', errors='ignore'), P,
        'World Bank Global Findex, ' + (f'latest {since}–{d.columns.max()}' if len(d.columns) > 1 else str(d.columns.max())), **kw)


POORER = ('africa', 'asia', 'americas')   # questions asked only in low and middle-income countries
f('con9a', 'Smartphone ownership', 'share of adults whose main phone is a smartphone')
f('g20.any', 'Digital payments', 'share of adults who made or received a digital payment in the past year')
f('merchant.pay', 'Paying shops digitally', 'share of adults who paid a shop with a card, phone or online')
f('fin26b', 'Online shopping', 'share of adults who bought something online in the past year')
f('fin26a', 'Paying bills online', 'share of adults who paid a bill by phone or internet')
f('mobileaccount.t.d', 'Mobile money accounts', 'share of adults with a mobile money account', dirs='top', missing_note=False)
f('fin2.t.d', 'Debit card ownership', 'share of adults who own a debit card')
f('fin10', 'Credit card ownership', 'share of adults who own a credit card')
f('fin9b', 'Checking a bank balance online', 'share of adults who check their bank balance by phone or internet')
f('account.t.d', 'Bank account ownership', 'share of adults with a bank or mobile money account', dirs='bottom')
f('con26d', 'Daily internet users', 'share of adults who use the internet every day', scopes=POORER)
f('con30c', 'Social media use', 'share of adults who used social media in the past three months', scopes=POORER)
f('con30d', 'Reading news online', 'share of adults who read news online in the past three months', scopes=POORER)
f('con30f', 'Earning money online', 'share of adults who used an app or website to earn money', scopes=POORER)
f('con21', 'Scam calls and texts', 'share of adults who had a call or text asking for money in a year', scopes=POORER)
f('con30e', 'Learning online', 'share of adults who used the internet to learn or study', scopes=POORER)
f('con30g', 'Government services online', 'share of adults who used government services or information online', scopes=POORER)
f('con18', 'Locked phones', 'share of adults whose phone is locked with a PIN, password or fingerprint', scopes=POORER)
o('automated-teller-machines-atms-per-100000-adults', 'Cash machines per person', 'number of cash machines per 100,000 adults', '{1} per 100,000', 'IMF', since=2015)

# ---------- Digital skills ----------
for code, title, what in (('ICTSKILLPCPR', 'Computer programming skills', 'share of people aged 15 and over who have written a computer program'),
                          ('ICTSKILLARSP', 'Spreadsheet skills', 'share of people aged 15 and over who have used formulas in a spreadsheet'),
                          ('ICTSKILLEPRS', 'Making slide presentations', 'share of people aged 15 and over who have made an electronic presentation'),
                          ('ICTSKILLINTBNK', 'Internet banking', 'share of people aged 15 and over who bank online'),
                          ('ICTSKILLFONLCRS', 'Online courses', 'share of people aged 15 and over who have taken an online course'),
                          ('ICTSKILLVOIP', 'Internet and video calls', 'share of people aged 15 and over who make calls over the internet')):
    add(uis(code), title, what, P, 'UNESCO', since=2015, max_missing=14)

# ---------- Patents, brands and designs ----------
w('IP.PAT.RESD', 'Patent applications', 'number of patent applications made by residents in a year', H, WIPO, dirs='top', since=2019)
add(per_person(wb('IP.PAT.RESD')), 'Patent applications per person', 'number of patent applications by residents per million people', '{1} per million', WIPO, since=2014, dirs='top')
w('IP.PAT.NRES', 'Patent applications from abroad', 'number of patent applications made by foreigners in a year', H, WIPO, dirs='top', since=2019)
w('IP.TMK.RSCT', 'Trademark applications', 'number of trademark applications made by residents in a year', H, WIPO, dirs='top', since=2019)
add(per_person(wb('IP.TMK.RSCT')), 'Trademark applications per person', 'number of trademark applications by residents per million people', '{h} per million', WIPO, since=2014)
w('IP.TMK.NRCT', 'Trademark applications from abroad', 'number of trademark applications made by foreigners in a year', H, WIPO, dirs='top', since=2019)
w('IP.IDS.RSCT', 'Design applications', 'number of industrial design applications made by residents in a year', H, WIPO, dirs='top', since=2019)


def patents(slug, cols, title, subject):
    total = sum(owid(slug, c).sum(axis=1).reindex(list(NAMES)).fillna(0) for c in cols)
    one(title, f'number of {subject} patents filed since 2000', total[total > 0], H, 'IRENA via Our World in Data, 2000 onwards', dirs='top', missing_note=False)


patents('patents-for-renewables-by-country', ['total_patents'], 'Renewable energy patents', 'renewable energy')
patents('patents-filed-for-renewables', ['wind'], 'Wind power patents', 'wind power')
patents('patents-filed-for-renewables', ['solar_pv', 'solar_thermal', 'solar_pv_thermal_hybrid'], 'Solar power patents', 'solar power')
patents('patents-electric-vehicles', ['ev_machine_tech', 'ev_storage', 'ev_management', 'ev_communication_tech', 'ev_charging_stations'], 'Electric car patents', 'electric vehicle')
patents('patents-energy-storage', ['batteries'], 'Battery patents', 'battery')


# ---------- Research ----------
def u(code, title, what, fmt, scale=1, **kw):
    add(uis(code) * scale, title, what, fmt, 'UNESCO', **{'since': 2014, 'max_missing': 14, **kw})


u('EXPGDP.TOT', 'Research spending as a share of GDP', 'spending on research and development as a share of GDP', '{2}%')
u('EXPPPP.CUR', 'Research spending', 'yearly spending on research and development, adjusted for local prices', '${h}', 1000, dirs='top')
u('EXPCAPPPP.CUR', 'Research spending per person', 'research and development spending per person, adjusted for local prices', '${h}')
u('EXPP.SP.BUSENTSP', 'Research done by companies', 'share of research spending carried out by companies', P, max_missing=16)
u('EXPP.SP.HIEDUSP', 'Research done by universities', 'share of research spending carried out by universities', P, max_missing=16)
u('EXPP.SF.FUNABFS', 'Research paid for from abroad', 'share of research spending paid for from abroad', P, max_missing=18, dirs='top')
u('20001', 'Researchers', 'number of full-time researchers', H, dirs='top')
u('RESDEN.INHAB.TFTE', 'Researchers per person', 'number of full-time researchers per million people', '{h} per million')
u('FRESP.THC', 'Women in research', 'share of researchers who are women', P)
o('scientific-publications-per-million', 'Scientific papers per person', 'number of scientific papers published per million people', '{h} per million', 'Scopus')
o('annual-scholarly-publications-on-artificial-intelligence', 'Papers on artificial intelligence', 'number of research papers on artificial intelligence in a year', H, 'CSET', dirs='top')
add(owid('scholarly-publications-on-artificial-intelligence-per-million-people').reindex(BIG), 'AI papers per person', 'number of research papers on artificial intelligence per million people',
    '{1} per million', 'CSET via Our World in Data', dirs='top', note=BIG_NOTE)


def papers(field, year=2024):
    url = f'https://api.openalex.org/works?filter=publication_year:{year},type:article,primary_topic.field.id:{field}&group_by=authorships.countries&per-page=200'
    rows = json.loads(fetch(url, f'openalex_{field}_{year}.json').read_text('utf8'))['group_by']
    return {c: r['count'] for r in rows if (c := r['key'].rsplit('/', 1)[-1]) in NAMES}


for field, subject in ((27, 'medicine'), (17, 'computer science'), (31, 'physics and astronomy'), (16, 'chemistry'), (26, 'maths'), (11, 'farming and biology'),
                       (23, 'environmental science'), (32, 'psychology'), (19, 'earth science'), (22, 'engineering')):
    one(f'Research papers in {subject}', f'number of research papers in {subject}, counted by where the authors work', papers(field), H, 'OpenAlex, 2024', dirs='top', family='papers')

for field, subject in ((27, 'medicine'), (17, 'computer science'), (22, 'engineering')):
    one(f'Papers in {subject} per person', f'number of research papers in {subject} per million people',
        {c: n / POP.loc[c].iloc[-1] * 1e6 for c, n in papers(field).items() if c in BIG}, '{h} per million', 'OpenAlex and World Bank, 2024',
        dirs='top', max_missing=8, family='papers per person', note=BIG_NOTE)

_grow = wb('IP.JRN.ARTC.SC')
one('Rise in scientific papers since 2000', 'growth in yearly scientific papers since 2000', {c: v / _grow.loc[c, 2000] for c, v in latest(_grow, 2018)[0].items() if _grow.loc[c, 2000] >= 50},
    '{1} times as many', 'US National Science Foundation via World Bank, 2000 to latest', dirs='top', max_missing=20)

# ---------- High-tech business ----------
w('TX.VAL.TECH.CD', 'High-tech exports', 'value of high-tech exports such as computers, aircraft and medicines', '${h}', 'UN Comtrade via World Bank', dirs='top')
w('TX.VAL.TECH.MF.ZS', 'High-tech share of exports', 'share of manufactured exports that are high-tech', P, 'UN Comtrade via World Bank', dirs='top')
w('NV.MNF.TECH.ZS.UN', 'High-tech share of manufacturing', 'share of manufacturing output that is medium or high-tech', P, 'UNIDO via World Bank', drop=['MM'])
w('TX.VAL.ICTG.ZS.UN', 'Electronics share of exports', 'share of goods exports that are computers, phones and electronics', '{2}%', 'UN via World Bank')
w('TM.VAL.ICTG.ZS.UN', 'Electronics share of imports', 'share of goods imports that are computers, phones and electronics', P, 'UN via World Bank')
w('BX.GSR.CCIS.CD', 'IT and telecoms service exports', 'value of computer and telecoms services sold abroad', '${h}', 'IMF via World Bank', dirs='top')
w('BX.GSR.CCIS.ZS', 'IT share of service exports', 'share of service exports that are computer and telecoms services', P, 'IMF via World Bank')
_ai = owid('private-investment-in-artificial-intelligence-cset')
_ai = _ai.sum(axis=1)
one('Investment in AI companies', 'amount invested in private artificial intelligence companies since 2016', _ai[_ai > 0], '${h}', 'CSET via Our World in Data, 2016 onwards',
    dirs='top', adj=('Largest', 'Smallest'), missing_note=False)
_g = 'estimated-share-people-generative-ai'
_d = pd.read_csv(fetch(f'https://ourworldindata.org/grapher/{_g}.csv?csvType=full&useColumnShortNames=true', f'owid_{_g}.csv'))
_d.columns = [c.lower() for c in _d.columns]
_day = _d.day.max()
_d = _d[(_d.day == _day) & _d.code.isin(ISO3)]
one('Use of AI chatbots', 'estimated share of working-age people who use AI tools such as chatbots', {ISO3[c]: v for c, v in zip(_d.code, _d.ai_user_share)}, P,
    f'Microsoft via Our World in Data, {_day[:4]}', max_missing=10)
o('industrial-robots-in-operation-per-1000-employees', 'Factory robots', 'number of industrial robots per 1,000 factory workers', '{1} per 1,000', 'International Federation of Robotics',
  dirs='top', missing_note=False, note='Only the most automated countries are ranked.')


# ---------- Software: GitHub places people by where they log in ----------
def github(name):
    d = pd.read_csv(fetch(f'https://raw.githubusercontent.com/github/innovationgraph/main/data/{name}.csv', f'github_{name}.csv'), keep_default_na=False)
    y, q = max(zip(d.year, d.quarter))
    d = d[(d.year == y) & (d.quarter == q) & d.iso2_code.isin(NAMES)]
    return d.set_index('iso2_code')[name].astype(float), y


for name, title, what in (('developers', 'Software developers on GitHub', 'number of software developers on GitHub, the code-sharing site'),
                          ('git_pushes', 'Code uploads to GitHub', 'number of code uploads to GitHub in three months'),
                          ('organizations', 'Software teams on GitHub', 'number of organisations sharing code on GitHub')):
    s, y = github(name)
    one(title, what, s, H, f'GitHub, {y}', dirs='top', family='github')
s, y = github('developers')
one('GitHub developers per person', 'number of GitHub developers per 1,000 people', (s / _BIG * 1000).reindex(BIG).dropna(), '{1} per 1,000', f'GitHub, {y}', note=BIG_NOTE)


# ---------- Space ----------
def gcat(path, name):
    d = pd.read_csv(fetch(f'https://planet4589.org/space/gcat/tsv/{path}', name), sep='\t', skiprows=[1], dtype=str)
    d.columns = [c.strip('#') for c in d.columns]
    return d


STATE = {'SU': 'RU', 'UK': 'GB', 'J': 'JP', 'F': 'FR', 'D': 'DE', 'DD': 'DE', 'I': 'IT', 'L': 'LU', 'E': 'ES', 'UAE': 'AE', 'N': 'NO', 'S': 'SE', 'T': 'TH',
         'B': 'BE', 'P': 'PT', 'MYM': 'MM', 'CSSR': 'CZ', 'CSFR': 'CZ', 'GUF': 'FR', 'TTPI': 'MH', 'ESCN': 'ES'}
CATALOGUE = 'Jonathan McDowell’s space catalogue, 2026'
_sat = gcat('cat/satcat.tsv', 'gcat_satcat.tsv')
_sat = _sat[_sat.Type.str.startswith('P')]
_own, _yr = _sat.State.str.strip().map(lambda c: STATE.get(c, c)), _sat.LDate.str[:4].astype(int)


def satellites(title, what, keep, src=CATALOGUE, **kw):
    n = _own[keep].value_counts()
    one(title, what, n[n.index.isin(list(NAMES))], '{h} satellite(s)', src, dirs='top', missing_note=False, **kw)


satellites('Satellites ever launched', 'number of satellites and spacecraft launched in history', _yr > 0, note='Soviet ones count for Russia.')
satellites('Satellites launched since 2020', 'number of satellites launched since the start of 2020', _yr >= 2020)
satellites('Satellites launched before 2000', 'number of satellites and spacecraft launched before 2000', _yr < 2000, note='Soviet ones count for Russia.', scopes=('world',))
_OWNER = {'US': 'US', 'PRC': 'CN', 'UK': 'GB', 'CIS': 'RU', 'JPN': 'JP', 'IT': 'IT', 'GER': 'DE', 'IND': 'IN', 'FR': 'FR', 'SKOR': 'KR', 'SPN': 'ES', 'CA': 'CA', 'TURK': 'TR',
          'FIN': 'FI', 'AUS': 'AU', 'ARGN': 'AR', 'ROC': 'TW', 'GREC': 'GR', 'UAE': 'AE', 'ISRA': 'IL', 'NOR': 'NO', 'SING': 'SG', 'SAUD': 'SA', 'POL': 'PL', 'BRAZ': 'BR', 'POR': 'PT',
          'IRAN': 'IR', 'LUXE': 'LU', 'INDO': 'ID', 'EGYP': 'EG', 'BEL': 'BE', 'NETH': 'NL', 'SWTZ': 'CH', 'PAKI': 'PK', 'MALA': 'MY', 'RWA': 'RW', 'THAI': 'TH', 'ALG': 'DZ', 'KAZ': 'KZ',
          'DEN': 'DK', 'BUL': 'BG', 'VTNM': 'VN', 'MEX': 'MX', 'AZER': 'AZ', 'BELA': 'BY', 'MA': 'MA', 'HUN': 'HU', 'NIG': 'NG', 'CHLE': 'CL', 'SVN': 'SI', 'SWED': 'SE', 'CZCH': 'CZ'}
_c = pd.read_csv(fetch('https://celestrak.org/pub/satcat.csv', 'celestrak_satcat.csv'))
_c = _c[(_c.OBJECT_TYPE == 'PAY') & _c.OPS_STATUS_CODE.isin(['+', 'P', 'B', 'S', 'X'])].OWNER.map(_OWNER).value_counts()
one('Working satellites', 'number of satellites working in space today', _c, '{h} satellite(s)', 'CelesTrak, 2026', dirs='top', missing_note=False)
# Launches count for the country the pad is in today (Baikonur is in Kazakhstan); launches from ships count for nobody
_l, _s = gcat('launch/launch.tsv', 'gcat_launch.tsv'), gcat('tables/sites.tsv', 'gcat_sites.tsv')
_pad = {**dict(zip(_s.Site.str.strip(), _s.StateCode.str.strip())), 'NIIP-5': 'KZ', 'GIK-5': 'KZ', 'KLA': None, 'BLA': None}
_n = _l[_l.LaunchCode.str.match(r'O[SF]')].Launch_Site.str.strip().map(_pad).map(lambda c: STATE.get(c, c)).value_counts()
one('Rocket launches into orbit', 'number of rocket launches into orbit from the country’s soil', _n[_n.index.isin(list(NAMES))], '{h} launch(es)', CATALOGUE,
    dirs='top', missing_note=False, scopes=('world',), min_pool=12, note='French Guiana counts as France and Baikonur as Kazakhstan.')

# ---------- Cars, trains and planes ----------
o('electric-car-sales-share', 'Electric cars among new cars', 'share of new cars sold that are electric or plug-in', P, 'IEA', max_missing=25)
o('electric-car-sales', 'Electric car sales', 'number of electric and plug-in cars sold in a year', H, 'IEA', dirs='top', max_missing=25)
o('share-car-stocks-electric', 'Electric cars on the road', 'share of all cars on the road that are electric or plug-in', '{2}%', 'IEA', dirs='top', max_missing=32)
o('registered-vehicles-per-1000-people', 'Motor vehicles per person', 'number of registered motor vehicles per 1,000 people', '{0} per 1,000', 'WHO', since=2007, drop=['GY'], note='Includes motorbikes.')
w('IS.AIR.PSGR', 'Airline passengers', 'number of passengers carried by the country’s airlines in a year', H, 'ICAO via World Bank', dirs='top')
o('air-trips-per-capita', 'Flights per person', 'number of air trips per person in a year', '{2}', 'ICAO', since=2018)
_rail = wb('IS.RRS.TOTL.KM')
add(_rail, 'Railway length', 'railway network', '{h} km', 'UIC via World Bank', dirs='top', since=2005, adj=('Longest', 'Shortest'), max_missing=16)
add(_rail.div(AREA.reindex(_rail.index), axis=0) * 1000, 'Railway density', 'length of railway for every 1,000 square km of land', '{1} km', 'UIC via World Bank', since=2005, max_missing=16)
w('IS.RRS.PASG.KM', 'Train travel', 'total distance travelled by train passengers in a year', lambda v: f'{v / 1000:,.1f} billion km', 'UIC via World Bank', dirs='top', since=2005, max_missing=18,
  adj=('Longest', 'Shortest'))

# ---------- Computers in earlier days ----------
_pc = pd.read_csv(fetch('https://raw.githubusercontent.com/open-numbers/ddf--gapminder--systema_globalis/master/countries-etc-datapoints/'
                        'ddf--datapoints--personal_computers_per_100_people--by--geo--time.csv', 'gapminder_pcs.csv'))
_pc['c'] = _pc.geo.str.upper().map(ISO3)
_pc = _pc[_pc.c.notna()].pivot_table(index='c', columns='time', values='personal_computers_per_100_people')
one('Personal computers in 2005', 'number of personal computers per 100 people in 2005', _pc[2005].dropna(), '{1} per 100', 'ITU via Gapminder, 2005', max_missing=14)

w('IP.JRN.ARTC.SC', 'Scientific journal articles', 'number of scientific and technical journal articles in a year', H, 'US National Science Foundation via World Bank', dirs='top', since=2018)
w('IS.AIR.DPRT', 'Airline take-offs', 'number of registered airline departures in a year', H, 'ICAO via World Bank', dirs='top', since=2018)

if __name__ == '__main__':
    build('technology', M)
