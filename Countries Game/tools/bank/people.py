"""People topics: UN population, migration, household and city data, plus World Bank and Our World in Data."""
import re
import pandas as pd
from kit import INFO, NAMES, NOTABLE, Metric, build, fetch, latest, owid, wb

M = []
P, H = '{1}%', '{h}'
WORLD = ('world',)
LARGE, OLD = ('Largest', 'Smallest'), ('Oldest', 'Youngest')


def recent(frame, since=2018):
    """The newest single year (2021 on) that covers the big countries about as well as any mix of years, else each country's newest value."""
    f = frame[[y for y in frame.columns if since <= y <= 2026]].dropna(how='all')
    gaps = lambda codes: sum(c not in codes for c in NOTABLE)
    best = gaps(set(f.index))
    for y in sorted((y for y in f.columns if y >= 2021), reverse=True):
        have = f[y].dropna()
        if len(have) >= 0.85 * len(f) and gaps(set(have.index)) <= best + 3:
            return have.to_dict(), str(y)
    vals, when = latest(f, since, share=2)
    years = re.findall(r'\d{4}', when)
    return vals, years[0] if len(set(years)) == 1 else when


def add(title, what, vals, fmt, source, **kw):
    kw.setdefault('max_missing', 12)
    vals = vals if isinstance(vals, dict) else vals.dropna().to_dict()
    M.append(Metric(title, what, vals, fmt, source, **kw))


def w(code, title, what, fmt=P, src='World Bank', db='WDI', since=2018, **kw):
    vals, when = recent(wb(code, db), since)
    add(title, what, vals, fmt, f'{src}, {when}', **kw)


def o(slug, title, what, fmt, src, col=None, since=2018, **kw):
    vals, when = recent(owid(slug, col), since)
    add(title, what, vals, fmt, f'{src} via Our World in Data, {when}', **kw)


# ---------- UN World Population Prospects (estimates to 2023, medium projection after that) ----------
WPP = 'UN World Population Prospects via Our World in Data'
NOW, NOW_SRC, FUTURE = 2023, f'{WPP}, 2023', f'{WPP}, medium projection'


def series(slug, stem):
    """Estimates and medium projections of one measure joined into one frame."""
    past, future = owid(slug, f'{stem}__variant_estimates'), owid(slug, f'{stem}__variant_medium__projected')
    return pd.concat([past, future[[y for y in future.columns if y not in past.columns]]], axis=1)


ages = {}
for lo in range(0, 101, 5):
    name = '100plus' if lo == 100 else f'{lo}_{lo + 4}'
    ages[lo] = owid('population-by-five-year-age-group', f'population__sex_all__age_{name}__variant_estimates')
people = sum(ages.values())


def group(lo, hi):
    """Number of people aged lo to hi (hi is the last year of a five-year band)."""
    return sum(f for a, f in ages.items() if lo <= a <= hi)


def share(lo, hi):
    return group(lo, hi)[NOW] / people[NOW] * 100


for lo, hi, title, what in [
    (0, 14, 'Share aged under 15', 'share of people aged under 15'),
    (0, 4, 'Share aged under 5', 'share of people aged under five'),
    (10, 19, 'Teenagers', 'share of people aged 10–19'),
    (20, 29, 'People in their twenties', 'share of people aged 20–29'),
    (30, 39, 'People in their thirties', 'share of people aged 30–39'),
    (40, 49, 'People in their forties', 'share of people aged 40–49'),
    (50, 59, 'People in their fifties', 'share of people aged 50–59'),
    (60, 69, 'People in their sixties', 'share of people aged 60–69'),
    (15, 64, 'Working-age population', 'share of people aged 15–64'),
    (65, 104, 'Share aged 65 and over', 'share of people aged 65 and over'),
    (80, 104, 'Share aged 80 and over', 'share of people aged 80 and over'),
]:
    add(title, what, share(lo, hi), P if lo < 80 else '{2}%', NOW_SRC, family='old' if lo >= 60 else 'young' if hi < 20 else title)
add('People aged 100 and over per million', 'number of people aged 100 and over per million', ages[100][NOW] / people[NOW] * 1e6, '{0} per million', NOW_SRC,
    dirs='top')
add('People aged 100 and over', 'number of people aged 100 and over', ages[100][NOW], H, NOW_SRC, dirs='top')
add('People aged 80 and over', 'number of people aged 80 and over', group(80, 104)[NOW], H, NOW_SRC, dirs='top')
add('Children under 5', 'number of children aged under five', ages[0][NOW], H, NOW_SRC, dirs='top')
add('Rise in the number of over-65s', 'growth in the number of people aged 65 and over since 2013',
    (group(65, 104)[2023] / group(65, 104)[2013] - 1) * 100, '{0}%', f'{WPP}, 2013–2023')
add('Change in the number of children', 'growth in the number of under-15s since 2013',
    (group(0, 14)[2023] / group(0, 14)[2013] - 1) * 100, P, f'{WPP}, 2013–2023')

pop = series('population-by-age-group-with-projections', 'population__sex_all__age_all')
for a, b, title, what in [
    (2013, 2023, 'Population growth over ten years', 'population growth between 2013 and 2023'),
    (2000, 2023, 'Population growth since 2000', 'population growth between 2000 and 2023'),
    (2025, 2050, 'Population growth by 2050', 'projected population growth between 2025 and 2050'),
    (2025, 2100, 'Population growth by 2100', 'projected population growth between 2025 and 2100'),
]:
    add(title, what, (pop[b] / pop[a] - 1) * 100, P, f'{WPP}, {a}–{b}' if b < 2025 else FUTURE)
add('People added since 2000', 'number of people added to the population between 2000 and 2023', pop[2023] - pop[2000], H, f'{WPP}, 2000–2023', dirs='top')
add('People added by 2050', 'number of people projected to be added between 2025 and 2050', pop[2050] - pop[2025], H, FUTURE, dirs='top')
loss = pop[2025] - pop[2050]
add('Population loss by 2050', 'projected fall in population between 2025 and 2050', loss[loss > 0], H, FUTURE, adj=LARGE, dirs='top', missing_note=False,
    scopes=('world', 'europe', 'asia', 'americas'))
add('Projected population in 2050', 'projected population in 2050', pop[2050], H, FUTURE, adj=LARGE)
add('Projected population in 2100', 'projected population in 2100', pop[2100], H, FUTURE, adj=LARGE)
growth = owid('population-growth-rate-with-and-without-migration', 'growth_rate__sex_all__age_all__variant_estimates')
natural = owid('population-growth-rate-with-and-without-migration', 'natural_change_rate__sex_all__age_all__variant_estimates')
add('Population growth', 'yearly population growth', growth[NOW], '{2}%', NOW_SRC)
add('Population growth without migration', 'yearly population growth from births and deaths alone', natural[NOW], '{2}%', NOW_SRC, family='Population growth')

median = series('median-age', 'median_age__sex_all__age_all')
add('Median age', 'median age', median[NOW], '{1} years', NOW_SRC)
add('Median age in 2050', 'projected median age in 2050', median[2050], '{1} years', FUTURE)
add('Median age in 2100', 'projected median age in 2100', median[2100], '{1} years', FUTURE, family='Median age in 2050')
add('Rise in median age since 1990', 'rise in median age since 1990', median[2023] - median[1990], '{1} years', f'{WPP}, 1990–2023')

young = series('population-young-working-elderly-with-projections', 'population__sex_all__age_0_14')
old = series('population-young-working-elderly-with-projections', 'population__sex_all__age_65plus')
adults = series('population-young-working-elderly-with-projections', 'population__sex_all__age_15_64')
add('Share aged 65 and over in 2050', 'projected share of people aged 65 and over in 2050', old[2050] / pop[2050] * 100, P, FUTURE)
add('Share aged under 15 in 2050', 'projected share of people aged under 15 in 2050', young[2050] / pop[2050] * 100, P, FUTURE)
add('Working-age people per pensioner', 'number of people aged 15–64 for every person over 65', adults[NOW] / old[NOW], '{1}', NOW_SRC)
add('Working-age people per pensioner in 2050', 'projected number of people aged 15–64 for every person over 65 in 2050', adults[2050] / old[2050], '{1}', FUTURE)
add('Children per pensioner', 'number of children under 15 for every person over 65', young[NOW] / old[NOW], '{1}', NOW_SRC,
    family='Working-age people per pensioner')
add('Dependency ratio', 'number of children and over-65s per 100 working-age people', (young[NOW] + old[NOW]) / adults[NOW] * 100, '{1}', NOW_SRC)

birth = series('births-and-deaths-projected-to-2100', 'births__sex_all__age_all')
death = series('births-and-deaths-projected-to-2100', 'deaths__sex_all__age_all')
add('Births', 'number of babies born in a year', birth[NOW], H, NOW_SRC, dirs='top')
add('Deaths', 'number of deaths in a year', death[NOW], H, NOW_SRC, dirs='top')
add('Birth rate', 'number of births per 1,000 people', birth[NOW] / pop[NOW] * 1000, '{1} per 1,000', NOW_SRC)
add('Death rate', 'number of deaths per 1,000 people', death[NOW] / pop[NOW] * 1000, '{1} per 1,000', NOW_SRC)
add('Births per death', 'number of births for every death', birth[NOW] / death[NOW], '{2}', NOW_SRC)
gap = death[NOW] - birth[NOW]
add('More deaths than births', 'gap between deaths and births in a year', gap[gap > 0], H, NOW_SRC, adj=LARGE, dirs='top', missing_note=False,
    scopes=('world', 'europe'), note='Only counts places where deaths outnumber births.')
add('Births in 2050', 'projected number of births in 2050', birth[2050], H, FUTURE, dirs='top')

fertility = series('fertility-rate-with-projections', 'fertility_rate__sex_all__age_all')
add('Fertility rate', 'average number of children per woman', fertility[NOW], '{2} children', NOW_SRC)
add('Fertility rate in 2050', 'projected average number of children per woman in 2050', fertility[2050], '{2} children', FUTURE)
add('Fall in fertility since 1990', 'fall in the average number of children per woman since 1990', fertility[1990] - fertility[2023], '{2} children',
    f'{WPP}, 1990–2023', dirs='top')

# Ratios jump around in microstates, where they rest on a handful of people.
SIZEABLE = set(pop.index[pop[NOW] > 100_000])
BY_SIZE = dict(missing_note=False, note='Only countries with over 100,000 people.')
mothers = {lo: owid('births-by-age-of-mother', f'births__sex_all__age_{lo}_{lo + 4}__variant_estimates')[NOW] for lo in range(10, 55, 5)}
every = sum(mothers.values())
add('Babies born to teenage mothers', 'share of babies whose mother is under 20', ((mothers[10] + mothers[15]) / every * 100).loc[lambda v: v.index.isin(SIZEABLE)], P, NOW_SRC, **BY_SIZE)
add('Babies born to mothers over 35', 'share of babies whose mother is 35 or over', (sum(mothers[a] for a in (35, 40, 45, 50)) / every * 100).loc[lambda v: v.index.isin(SIZEABLE)], P, NOW_SRC, **BY_SIZE)
add('Babies born to mothers over 40', 'share of babies whose mother is 40 or over', (sum(mothers[a] for a in (40, 45, 50)) / every * 100).loc[lambda v: v.index.isin(SIZEABLE)], P, NOW_SRC, **BY_SIZE,
    family='Babies born to mothers over 35')
o('period-average-age-of-mothers', 'Average age of mothers', 'average age of women when they give birth', '{1} years', 'UN World Population Prospects',
  adj=('Oldest', 'Youngest'))

# ---------- Women and men ----------
RATIO = '{1} per 100'


def ratio(age, title, what, **kw):
    v = owid('sex-ratio-by-age', f'sex_ratio__sex_all__age_{age}__variant_estimates')[NOW]
    add(title, what, v[v.index.isin(SIZEABLE)], RATIO, NOW_SRC, **BY_SIZE, **kw)


w('SP.POP.TOTL.MA.ZS', 'Share of men', 'share of the population that is male', src='UN via World Bank')
w('SP.POP.TOTL.FE.ZS', 'Share of women', 'share of the population that is female', src='UN via World Bank', dirs='top')
ratio(0, 'Boys per 100 girls at birth', 'number of boys born for every 100 girls')
ratio(20, 'Men per 100 women at age 20', 'number of 20-year-old men for every 100 women of that age')
ratio(40, 'Men per 100 women at age 40', 'number of 40-year-old men for every 100 women of that age', family='adult ratio')
ratio(60, 'Men per 100 women at age 60', 'number of 60-year-old men for every 100 women of that age', family='adult ratio')
ratio(80, 'Men per 100 women at age 80', 'number of 80-year-old men for every 100 women of that age')

# ---------- Marriage and homes ----------
WMD = 'UN World Marriage Data via World Bank'
w('SP.DYN.SMAM.FE', 'Age of women at first marriage', 'average age at which women first marry', '{1} years', WMD, 'gender', since=2010, adj=OLD)
w('SP.DYN.SMAM.MA', 'Age of men at first marriage', 'average age at which men first marry', '{1} years', WMD, 'gender', since=2010, adj=OLD)
bride, groom = (wb(f'SP.DYN.SMAM.{s}', 'gender') for s in ('FE', 'MA'))
both = (groom - bride)[[y for y in bride.columns if y >= 2010]]
vals, when = recent(both, 2010)
add('Age gap at marriage', 'average age gap between men and women when they first marry', vals, '{1} years', f'{WMD}, {when}', adj=LARGE, max_missing=16)
married = owid('share-of-women-aged-1549-who-are-married-or-in-a-union', 'percentage_married_union__agegroup_15_49__dataprocess_projection__projected')
if NOW not in married or married[NOW].notna().sum() < 150:
    married = owid('share-of-women-aged-1549-who-are-married-or-in-a-union', 'percentage_married_union__agegroup_15_49__dataprocess_estimate')
add('Married women', 'share of women aged 15–49 who are married or living with a partner', married[NOW], P, 'UN via Our World in Data, 2023')
w('SP.M18.2024.FE.ZS', 'Women married by 18', 'share of women in their early twenties who married before turning 18', src='UNICEF via World Bank', since=2012,
  max_missing=31, dirs='top', scopes=('africa', 'asia', 'americas'))
EU = dict(scopes=('europe',), max_missing=6)
o('marriage-rate-per-1000-inhabitants', 'Marriages', 'number of marriages per 1,000 people', '{1} per 1,000', 'OECD and Eurostat', since=2019, **EU, ties=4)
o('divorces-per-1000-people', 'Divorces', 'number of divorces per 1,000 people', '{1} per 1,000', 'OECD and Eurostat', since=2019, ties=4, **EU)
o('share-of-births-outside-marriage', 'Births outside marriage', 'share of babies born to unmarried parents', P, 'OECD and Eurostat', since=2018, **EU)

UN_FILES = 'https://www.un.org/development/desa/pd/sites/www.un.org.development.desa.pd/files/'
rows = pd.read_excel(fetch(UN_FILES + 'undesa_pd_2022_hh-size-composition.xlsx', 'un_household_size_2022.xlsx'),
                     sheet_name='HH size and composition 2022', header=None, skiprows=5)
NUMERIC = {int(INFO[c]['ccn3']): c for c in NAMES if INFO[c].get('ccn3')}
rows['c'] = pd.to_numeric(rows[1], errors='coerce').map(NUMERIC)
rows['year'] = rows[3].astype(str).str.extract(r'((?:19|20)\d\d)')[0].astype(float)


def homes(col, title, what, fmt=P, since=2008, **kw):
    d = rows.assign(v=pd.to_numeric(rows[col], errors='coerce')).dropna(subset=['c', 'v'])
    d = d[d['year'] >= since].sort_values('year').groupby('c').last()
    add(title, what, d['v'], fmt, f'UN Population Division, latest {int(d.year.min())}–{int(d.year.max())}', **{'max_missing': 16, **kw})


homes(4, 'Household size', 'average number of people in a household', '{2} people', adj=LARGE)
homes(5, 'People living alone', 'share of homes with just one person')
homes(8, 'Homes with six or more people', 'share of homes with six or more people')
homes(9, 'Homes headed by a woman', 'share of homes headed by women')
homes(13, 'Homes with someone over 65', 'share of homes with anyone over 65')
homes(14, 'Homes with children', 'share of homes with a child under 15')
homes(31, 'Couples without children at home', 'share of homes with just a couple')
homes(32, 'Couples with children', 'share of homes with a couple and children')
homes(34, 'Single mothers', 'share of homes with a single mother')
homes(36, 'Extended families', 'share of homes shared by an extended family')
homes(41, 'Three generations under one roof', 'share of homes with three generations of a family', family='Extended families')

# ---------- Migration ----------
DESA = 'UN International Migrant Stock'
moves = pd.read_excel(fetch(UN_FILES + 'undesa_pd_2024_ims_stock_by_sex_destination_and_origin.xlsx', 'un_migrant_origin_destination_2024.xlsx'),
                      sheet_name='Table 1', header=None, skiprows=11)
moves['to'], moves['from'] = (pd.to_numeric(moves[i], errors='coerce').map(NUMERIC) for i in (4, 6))
YEAR = {1990: 7, 2010: 11, 2024: 14}
stock = {y: moves.assign(n=pd.to_numeric(moves[i], errors='coerce')) for y, i in YEAR.items()}
pairs = stock[2024].dropna(subset=['to', 'from', 'n'])
abroad = stock[2024][pd.to_numeric(moves[4], errors='coerce') == 900].dropna(subset=['from']).set_index('from')['n']
arrived = {y: d[(pd.to_numeric(d[6], errors='coerce') == 900)].dropna(subset=['to']).set_index('to')['n'] for y, d in stock.items()}
total = pop[2024]
D24 = f'{DESA}, 2024'
add('International migrants', 'number of residents who moved from another country', arrived[2024], H, D24, dirs='top')
add('Immigrants as a share of the population', 'share of residents who moved from another country', (arrived[2024] / total * 100).dropna(), P, D24)
add('Growth in immigrants since 1990', 'growth in the number of immigrants since 1990', (arrived[2024] / arrived[1990] - 1) * 100, '{0}%', f'{DESA}, 1990–2024',
    dirs='top')
add('Emigrants living abroad', 'diasporas', abroad, H, D24, dirs='top', adj=LARGE, note='Counts people who have moved to another country.')
add('Emigrants compared with population', 'number of people living abroad for every 100 at home', (abroad / total * 100).dropna(), '{1} per 100', D24)
w('SG.POP.MIGR.FE.ZS', 'Women among immigrants', 'share of immigrants who are women', src='UN via World Bank', db='gender', since=2020)
net = owid('net-migration-metrics')
add('Net migration', 'number of people gained through migration in a year', net[NOW], H, NOW_SRC, dirs='top')
out = -net[NOW]
add('People lost to emigration', 'number of people lost through migration in a year', out[out > 0], H, NOW_SRC, dirs='top', missing_note=False)
add('Net migration rate', 'net number of migrants gained per 1,000 people in a year', net[NOW] / pop[NOW] * 1000, '{1} per 1,000', NOW_SRC)

THE = {'US': 'the United States', 'GB': 'the United Kingdom', 'PH': 'the Philippines', 'AE': 'the United Arab Emirates', 'NL': 'the Netherlands'}
for c in 'IN MX CN GB PH PL RU UA PK TR DE IT BR NG FR US VN SY PT MA'.split():
    who = THE.get(c, NAMES[c])
    add(f'Residents from {who}', f'number of residents who moved there from {who}', pairs[pairs['from'] == c].set_index('to')['n'], H, D24,
        dirs='top', scopes=WORLD, missing_note=False, family='origin')
for c in 'US DE GB SA FR CA AU AE ES IT JP CH RU IN ZA BR'.split():
    who = THE.get(c, NAMES[c])
    add(f'Immigrants in {who} by origin', f'number of emigrants living in {who}', pairs[pairs['to'] == c].set_index('from')['n'], H, D24,
        dirs='top', scopes=WORLD, missing_note=False, family='destination')

# ---------- Refugees and displaced people ----------
UNHCR = 'UNHCR via World Bank'
w('SM.POP.RHCR.EA', 'Refugees taken in', 'number of refugees living in the country', H, UNHCR, dirs='top')
w('SM.POP.RHCR.EO', 'Refugees by country of origin', 'number of people who have fled the country as refugees', H, UNHCR, dirs='top')
w('SM.POP.ASYS.EA', 'Asylum seekers waiting for a decision', 'number of asylum seekers waiting for a decision', H, UNHCR, dirs='top')
w('SM.POP.ASYS.EO', 'Asylum seekers by country of origin', 'number of people who have fled the country and applied for asylum', H, UNHCR, dirs='top')
o('asylum-seekers-refugees-country-of-asylum', 'Refugees taken in per 100,000 people', 'number of refugees taken in per 100,000 people', '{0} per 100,000', 'UNHCR',
  'refugees_per_100k', dirs='top')
o('number-of-refugees-per-100000', 'Refugees who left per 100,000 people', 'number of people who fled as refugees per 100,000 people', '{0} per 100,000', 'UNHCR',
  dirs='top')
o('internally-displaced-people-due-to-conflict', 'People displaced by conflict', 'number of people forced from home by conflict within their own country', H,
  'IDMC', dirs='top', scopes=('world', 'africa', 'asia'), missing_note=False)
add('People displaced by disasters', 'number of times people had to leave home because of disasters in a year', wb('VC.IDP.NWDS')[2023], H,
    'IDMC via World Bank, 2023', dirs='top', missing_note=False)

# ---------- Cities, towns and countryside ----------
w('SP.URB.TOTL.IN.ZS', 'Urban population', 'share of people living in towns and cities', src='UN via World Bank')
w('SP.RUR.TOTL.ZS', 'Rural population', 'share of people living in the countryside', src='UN via World Bank', dirs='top')
w('SP.URB.TOTL', 'People living in towns and cities', 'number of people living in towns and cities', H, 'UN via World Bank', dirs='top', family='city count')
w('SP.RUR.TOTL', 'People living in the countryside', 'number of people living in the countryside', H, 'UN via World Bank', dirs='top')
w('SP.URB.GROW', 'Growth of towns and cities', 'yearly growth in the urban population', '{2}%', 'UN via World Bank')
w('SP.RUR.TOTL.ZG', 'Rural population growth', 'yearly growth in the rural population', '{2}%', 'UN via World Bank')
urban = wb('SP.URB.TOTL.IN.ZS')
last = max(y for y in urban.columns if urban[y].notna().sum() > 180)
add('Shift to towns and cities since 1990', 'rise in the share of people living in towns and cities since 1990', urban[last] - urban[1990], '{1} points',
    f'UN via World Bank, 1990–{last}', dirs='top')
AREA = 'Includes the surrounding urban area.'
w('EN.URB.LCTY', 'Population of the largest city', 'population of the largest city', H, 'UN via World Bank', adj=LARGE, dirs='top', note=AREA)
w('EN.URB.LCTY.UR.ZS', 'Urban population in the largest city', 'share of the urban population living in the largest city', src='UN via World Bank')
w('EN.URB.MCTY.TL.ZS', 'People in cities of over a million', 'share of people living in cities of more than one million', src='UN via World Bank', dirs='top',
  missing_note=False)
w('EN.POP.DNST', 'Population density', 'number of people per square kilometre', '{0} per km²', 'FAO and UN via World Bank')
CITY = 'UN World Urbanization Prospects'


def city(slug, stem, title, what, fmt, **kw):
    f = owid(slug, stem)
    y = max(y for y in f.columns if y <= 2025 and f[y].notna().sum() > 150)
    add(title, what, f[y], fmt, f'{CITY} via Our World in Data, {y}', **kw)


city('number-of-people-living-in-the-capital-city-european-commission', 'urban_pop_estimates', 'Population of the capital city', 'population of the capital city', H, adj=LARGE, dirs='top', note=AREA)
city('share-of-population-living-in-the-capital-city', 'total_pop_share_capital_estimates', 'People living in the capital', 'share of people living in the capital city', P)
city('population-density-of-the-capital-city', 'urban_density_estimates', 'Crowded capitals', 'number of people per square kilometre in the capital city', '{0} per km²')
town = 'share-of-population-living-in-cities-towns-and-villages'
city(town, 'value__metric_popshare__location_type_urban_centre__data_type_estimates', 'City dwellers', 'share of people living in cities of over 50,000 people', P)
city(town, 'value__metric_popshare__location_type_urban_cluster__data_type_estimates', 'Small-town dwellers', 'share of people living in towns and suburbs', P)
city(town, 'value__metric_popshare__location_type_rural_total__data_type_estimates', 'Village dwellers', 'share of people living in villages and rural areas', P)
urban50 = owid('urban-population-share-2050', 'share__area_type_urban__data_type_projections__projected')
add('Urban population in 2050', 'projected share of people living in towns and cities in 2050', urban50[2050], P, f'{CITY} via Our World in Data, projection')

if __name__ == '__main__':
    build('people', M)
