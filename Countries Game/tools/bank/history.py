"""History topics: how countries ranked in past years (Our World in Data's long-run series, UN, Maddison, World Bank)."""
import pandas as pd
from kit import CACHE, Metric, build, owid, wb

M = []
TODAY = 'Uses today’s borders.'
P, H, Y = '{1}%', '{h}', '{1} years'
num = lambda series: pd.to_numeric(series, errors='coerce')   # some files mix words such as "closed autocracy" with numbers
VIA = ' via Our World in Data'
year_fmt = lambda v: str(int(v))


def signed(unit, places, falling=False):
    """Show a change with its sign; falls are ranked by size, so a positive value there is a drop."""
    def show(v):
        text = f'{abs(v):,.{places}f}'
        return ('' if float(text.replace(',', '')) == 0 else '−' if (v > 0) == falling else '+') + text + unit
    return show


def with_soviets(slug):
    """Production files list the Soviet Union and Czechoslovakia apart; count them for Russia and Czechia."""
    frame = owid(slug)
    raw = pd.read_csv(CACHE / f'owid_{slug}.csv')
    for code, c in (('OWID_USS', 'RU'), ('OWID_CZS', 'CZ')):
        old = raw[raw.code == code].set_index('year').iloc[:, -1]
        frame.loc[c] = frame.loc[c].fillna(0).combine(old.reindex(frame.columns).fillna(0), max)
    return frame


def one(title, what, values, fmt, src, **kw):
    # The Vatican has no births and its past figures are filler
    values = {c: v for c, v in values.dropna().items() if c != 'VA'}
    kw.setdefault('max_missing', 12)
    M.append(Metric(title, what, values, fmt, src, **kw))


def at(frame, title, what, years, fmt, src, today=True, **kw):
    """One metric per past year; {y} in the title and wording becomes the year. Lists that barely change are dropped by the kit."""
    if today and 'note' not in kw:
        kw['note'] = TODAY
    for y in years:
        one(title.format(y=y), what.format(y=y), frame[y], fmt, f'{src}, {y}', family=title, **kw)


def change(frame, a, b, title, what, fmt, src, how='diff', sign=1, **kw):
    """Change between two years: how = 'diff', 'pct' or 'times'."""
    x, z = frame[a], frame[b]
    v = {'diff': z - x, 'pct': (z / x - 1) * 100, 'times': z / x}[how]
    one(title, what, sign * v[x.notna() & z.notna()], fmt, f'{src}, {a}–{b}', **kw)


BIG = dict(adj=('Biggest', 'Smallest'))
TOP = dict(dirs='top')
ZERO = dict(dirs='top', missing_note=False)   # countries absent from these files had none, or none recorded

# ---------- Population ----------
pop = owid('population')
HYDE = 'HYDE and Gapminder' + VIA
at(pop, 'Population in {y}', 'population in {y}', [1700, 1800, 1850, 1900, 1925], H, HYDE, adj=('Largest', 'Smallest'), dirs='top')
at(pop, 'Population in {y}', 'population in {y}', [1975], H, HYDE, adj=('Largest', 'Smallest'), dirs='top')
un = owid('number-of-births-per-year')
area = wb('AG.LND.TOTL.K2').ffill(axis=1).iloc[:, -1]
at(pop.div(area.reindex(pop.index), axis=0), 'Population density in {y}', 'number of people per square km in {y}', [1800, 1900, 1950], '{1} per km²', HYDE)
change(pop, 1900, 1950, 'Population growth from 1900 to 1950', 'percentage growth in population from 1900 to 1950', signed('%', 0), HYDE, 'pct', **TOP, note=TODAY)
change(pop, 1950, 2000, 'Population growth from 1950 to 2000', 'percentage growth in population from 1950 to 2000', signed('%', 0), HYDE, 'pct', note=TODAY)
change(pop, 1800, 1900, 'Population growth in the 1800s', 'percentage growth in population from 1800 to 1900', signed('%', 0), HYDE, 'pct', note=TODAY, **TOP)
change(pop, 1950, 2000, 'People added from 1950 to 2000', 'number of people added from 1950 to 2000', H, HYDE, note=TODAY, **TOP)
change(pop, 1990, 2020, 'Population growth from 1990 to 2020', 'percentage growth in population from 1990 to 2020', signed('%', 1), HYDE, 'pct')
at(un, 'Births in {y}', 'number of babies born in {y}', [1950, 1980], H, 'UN' + VIA, **TOP)
change(un, 1990, 2020, 'Fall in births from 1990 to 2020', 'percentage fall in yearly births from 1990 to 2020', signed('%', 1, True), 'UN' + VIA, 'pct', -1, **BIG, **TOP)

# ---------- Economy ----------
gdp, gdppc = owid('gdp-maddison-project-database'), owid('gdp-per-capita-maddison-project-database')
MAD = 'Maddison Project' + VIA
PRADOS = 'Prados de la Escosura' + VIA
at(gdp, 'Size of the economy in {y}', 'GDP in {y}, adjusted for inflation and prices', [1950, 1970], '${h}', MAD, adj=('Largest', 'Smallest'))
old = owid('gdp-per-capita-prados-de-la-escosura')
at(old, 'GDP per person in {y}', 'GDP per person in {y}, adjusted for inflation and prices', [1870, 1913], '${h}', PRADOS)
at(gdppc, 'GDP per person in {y}', 'GDP per person in {y}, adjusted for inflation and prices', [1950, 1970, 1990], '${h}', MAD)
for a, b in ((1950, 1973), (1973, 2000), (2000, 2022)):
    change(gdppc, a, b, f'Growth in GDP per person, {a} to {b}', f'percentage growth in GDP per person from {a} to {b}', signed('%', 0), MAD, 'pct', note=TODAY + ' Adjusted for inflation.')
nominal = wb('NY.GDP.MKTP.CD')
at(nominal, 'GDP (nominal) in {y}', 'GDP in {y} in the US dollars of the time', [1970, 1990], '${h}', 'World Bank', today=False, max_missing=14, adj=('Largest', 'Smallest'))
at(wb('NY.GDP.PCAP.CD'), 'GDP per person (nominal) in {y}', 'GDP per person in {y} in the US dollars of the time', [1970, 1990], '${h}', 'World Bank', today=False, max_missing=14)
at(wb('NV.AGR.TOTL.ZS').drop(index='VE'), 'Farming share of the economy in {y}', 'share of GDP from farming, forestry and fishing in {y}', [1995], P, 'World Bank', today=False)
at(wb('NY.GDP.PETR.RT.ZS'), 'Oil income in {y}', 'profits from oil as a share of GDP in {y}', [1980, 2000], P, 'World Bank', today=False, max_missing=14, **TOP)
at(owid('employment-in-agriculture'), 'Farm workers in {y}', 'share of workers who worked in farming in {y}', [1991], P, 'ILO' + VIA, today=False)
change(owid('employment-in-agriculture'), 1991, 2020, 'Shift away from farm work, 1991 to 2020', 'fall in the share of workers in farming from 1991 to 2020', signed(' points', 1, True), 'ILO' + VIA, 'diff', -1, **BIG, **TOP)
at(wb('FI.RES.TOTL.CD'), 'Foreign reserves in {y}', 'value of foreign currency and gold reserves in {y}', [1980], '${h}', 'IMF via World Bank', today=False, adj=('Largest', 'Smallest'), **TOP)
at(wb('IS.AIR.PSGR'), 'Airline passengers in {y}', 'number of passengers carried by the country’s airlines in {y}', [1975, 1995], H, 'ICAO via World Bank', today=False, **TOP)
at(owid('landline-phone-subscriptions'), 'Telephones in {y}', 'number of telephone lines in {y}', [1960, 1980], H, 'ITU' + VIA, today=False, max_missing=16, **TOP)
at(wb('IT.MLT.MAIN.P2'), 'Telephones per person in {y}', 'number of telephone lines per 100 people in {y}', [1975, 1990], '{1} per 100', 'ITU via World Bank', today=False)

# ---------- Life, death and families ----------
le_old, le = owid('life-expectancy-prados-de-la-escosura'), owid('life-expectancy-unwpp')
at(le_old, 'Life expectancy in {y}', 'average life expectancy in {y}', [1870, 1900, 1938], Y, PRADOS)
at(le, 'Life expectancy in {y}', 'average life expectancy in {y}', [1950, 1975, 2000], Y, 'UN' + VIA)
change(le, 1950, 2023, 'Rise in life expectancy since 1950', 'rise in average life expectancy from 1950 to 2023', signed(' years', 1), 'UN' + VIA, note=TODAY, **BIG)
change(le, 1985, 2000, 'Change in life expectancy, 1985 to 2000', 'change in average life expectancy from 1985 to 2000', signed(' years', 1), 'UN' + VIA, dirs='bottom', adj=('Best', 'Worst'))
change(le_old, 1900, 1950, 'Rise in life expectancy, 1900 to 1950', 'rise in average life expectancy from 1900 to 1950', signed(' years', 1), PRADOS, note=TODAY, **BIG, **TOP)
cm = owid('child-mortality')
at(cm, 'Child mortality in {y}', 'share of children who died before their fifth birthday in {y}', [1960, 1975, 1990], P, 'UN' + VIA)
change(cm, 1990, 2023, 'Fall in child mortality since 1990', 'percentage fall in the child death rate from 1990 to 2023', signed('%', 1, True), 'UN' + VIA, 'pct', -1, **BIG)
fer = owid('children-per-woman-un')
at(fer, 'Fertility rate in {y}', 'average number of children per woman in {y}', [1950, 1975, 2000], '{2}', 'UN' + VIA)
change(fer, 1970, 2020, 'Fall in fertility from 1970 to 2020', 'fall in the number of children per woman from 1970 to 2020', signed('', 2, True), 'UN' + VIA, 'diff', -1, **BIG)
at(owid('median-age', 'median_age__sex_all__age_all__variant_estimates'), 'Median age in {y}', 'median age of the population in {y}', [1950, 1975, 2000], Y, 'UN' + VIA, adj=('Oldest', 'Youngest'))
at(owid('crude-birth-rate'), 'Birth rate in {y}', 'number of births per 1,000 people in {y}', [1950, 1990], '{1} per 1,000', 'UN' + VIA)
death = wb('SP.DYN.CDRT.IN')
at(death, 'Death rate in {y}', 'number of deaths per 1,000 people in {y}', [1960, 1990], '{1} per 1,000', 'UN via World Bank')
men = owid('average-height-of-men')
at(men, 'Height of men born in {y}', 'average height of men born in {y}', [1896, 1950], '{1} cm', 'NCD-RisC' + VIA, adj=('Tallest', 'Shortest'))
change(men, 1896, 1996, 'Growth in men’s height over 100 years', 'rise in average height between men born in 1896 and in 1996', signed(' cm', 1), 'NCD-RisC' + VIA, note=TODAY, **BIG)
women = owid('average-height-of-women')
change(women, 1896, 1996, 'Growth in women’s height over 100 years', 'rise in average height between women born in 1896 and in 1996', signed(' cm', 1), 'NCD-RisC' + VIA, note=TODAY, **BIG)
food = owid('daily-per-capita-caloric-supply')
at(food, 'Food supply in {y}', 'number of calories available per person per day in {y}', [1961, 1980, 2000], '{0} kcal', 'FAO' + VIA)
change(food, 1961, 2020, 'Rise in food supply since 1961', 'rise in daily calories per person from 1961 to 2020', signed(' kcal', 0), 'FAO' + VIA, **BIG, **TOP)
meat = owid('daily-meat-consumption-per-person')
at(meat * 365.25 / 1000, 'Meat supply per person in {y}', 'amount of meat available per person in {y}', [1961, 1990], '{1} kg', 'FAO' + VIA)
at(wb('SH.MED.PHYS.ZS'), 'Doctors per person in {y}', 'number of doctors per 1,000 people in {y}', [1990], '{2} per 1,000', 'WHO via World Bank', today=False, max_missing=16)
polio = owid('the-number-of-reported-paralytic-polio-cases')
one('Polio cases in the 1980s', 'number of paralytic polio cases reported from 1980 to 1989', polio[[y for y in polio.columns if y < 1990]].sum(axis=1), H, 'WHO' + VIA + ', 1980–1989', **TOP)
smallpox = owid('number-of-reported-smallpox-cases')
smallpox = smallpox[[y for y in smallpox.columns if 1950 <= y <= 1977]].sum(axis=1)
one('Smallpox cases from 1950 to 1977', 'number of smallpox cases reported from 1950 until the last one in 1977', smallpox[smallpox > 0], H, 'WHO' + VIA + ', 1950–1977', **ZERO)

# ---------- Schooling and development ----------
school = owid('years-of-schooling-prados-de-la-escosura')
at(school, 'Years of schooling in {y}', 'average number of years adults had spent at school in {y}', [1870, 1900, 1950, 1980], '{2} years', PRADOS)
change(school, 1950, 2020, 'Rise in schooling since 1950', 'rise in the average years of schooling from 1950 to 2020', signed(' years', 1), PRADOS, **BIG)
at(owid('augmented-human-development-index'), 'Human development in {y}', 'score (0 to 1) for health, schooling, income and freedom in {y}', [1900, 1950, 1975], '{2}', PRADOS)
hdi = owid('human-development-index')
at(hdi, 'Human Development Index in {y}', 'Human Development Index score (0 to 1) in {y}', [1990], '{3}', 'UNDP' + VIA, today=False)
change(hdi, 1990, 2022, 'Rise in human development since 1990', 'rise in the Human Development Index from 1990 to 2022', signed('', 3), 'UNDP' + VIA, **BIG)
tertiary = owid('share-of-the-population-with-completed-tertiary-education')
at(tertiary, 'Adults with a degree in {y}', 'share of adults aged 25 to 64 with a completed degree in {y}', [1950, 1980], P, 'Lee and Lee, Barro and Lee' + VIA, max_missing=14, **TOP)

# ---------- Towns and land ----------
urban = owid('long-term-urban-population-region')
at(urban, 'City dwellers in {y}', 'share of people living in towns and cities in {y}', [1900], P, 'HYDE' + VIA, dirs='top')
modern = 100 - wb('SP.RUR.TOTL.ZS')
at(modern, 'City dwellers in {y}', 'share of people living in towns and cities in {y}', [1960, 1985], P, 'UN via World Bank', dirs='both')
change(modern, 1960, 2020, 'Move to the cities, 1960 to 2020', 'rise in the share of people living in towns and cities from 1960 to 2020', signed(' points', 1), 'UN via World Bank', **BIG, **TOP)
crops = owid('cropland-use-over-the-long-term')
at(crops / 100, 'Farmed fields in {y}', 'area of cropland in {y}', [1700, 1900], '{h} km²', 'HYDE' + VIA, adj=('Largest', 'Smallest'), **TOP)
forest = owid('forest-area-km')
_f = (forest[2025] - forest[1990]) / 100   # hectares to square km
one('Forest lost since 1990', 'area of forest lost from 1990 to 2025', -_f[_f < 0], '{h} km²', 'FAO' + VIA + ', 1990–2025', adj=('Largest', 'Smallest'), **ZERO)
one('Forest gained since 1990', 'area of forest gained from 1990 to 2025', _f[_f > 0], '{h} km²', 'FAO' + VIA + ', 1990–2025', adj=('Largest', 'Smallest'), **ZERO)

# ---------- Coal, oil and carbon ----------
GCB = 'Global Carbon Project' + VIA
co2 = owid('annual-co2-emissions-per-country')
for y in (1850, 1900, 1938):
    one(f'CO₂ emissions in {y}', f'amount of carbon dioxide from burning fuel in {y}', co2[y][co2[y] > 0], '{h} tonnes', f'{GCB}, {y}', family='CO₂ emissions in', adj=('Largest', 'Smallest'), note=TODAY, **ZERO)
at(co2, 'CO₂ emissions in {y}', 'amount of carbon dioxide from burning fuel in {y}', [1960, 1990], '{h} tonnes', GCB, adj=('Largest', 'Smallest'), **TOP)
at(owid('co-emissions-per-capita'), 'CO₂ emissions per person in {y}', 'amount of carbon dioxide per person in {y}', [1950, 1975, 1990], '{2} tonnes', GCB)
one('CO₂ emissions since 1750', 'total carbon dioxide emitted from burning fuel since 1750', owid('cumulative-co-emissions').iloc[:, -1], '{h} tonnes', GCB + ', 1750 to latest', note=TODAY, adj=('Largest', 'Smallest'))
change(co2, 1990, 2020, 'Fall in CO₂ emissions, 1990 to 2020', 'percentage fall in carbon dioxide emissions from 1990 to 2020', signed('%', 0, True), GCB, 'pct', -1, **BIG, **TOP, note=TODAY)
so2 = owid('so-emissions-by-world-region-in-million-tonnes')
at(so2, 'Sulphur pollution in {y}', 'amount of sulphur dioxide released into the air in {y}', [1900, 1980], '{h} tonnes', 'CEDS' + VIA, adj=('Largest', 'Smallest'), **TOP)
coal, oil, gas = (with_soviets(f'{fuel}-production-by-country') for fuel in ('coal', 'oil', 'gas'))
for frame, name, years in ((coal, 'Coal', (1900, 1938, 1981)), (oil, 'Oil', (1930, 1950, 1975)), (gas, 'Natural gas', (1950, 1980))):
    for y in years:
        one(f'{name} production in {y}', f'amount of {name.lower()} produced in {y}', frame[y][frame[y] > 0], '{h} TWh', f'Energy Institute and Shift Data Portal{VIA}, {y}',
            family=name, adj=('Largest', 'Smallest'), scopes=('world',), min_pool=12, note='The Soviet Union counts as Russia.', **ZERO)
energy = owid('per-capita-energy-use')
at(energy, 'Energy use per person in {y}', 'amount of energy used per person in {y}', [1980], '{0} kWh', 'Energy Institute and US EIA' + VIA, today=False, **TOP)

# ---------- Democracy and rights ----------
VDEM = 'V-Dem' + VIA
dem = owid('electoral-democracy-index')
at(dem, 'Democracy in {y}', 'democracy score (0 to 1) in {y}', [1900, 1950, 1985], '{2}', VDEM)
change(dem, 1985, 2000, 'Rise of democracy, 1985 to 2000', 'rise in the democracy score from 1985 to 2000', signed('', 2), VDEM, **BIG, **TOP)
change(dem, 2000, 2025, 'Decline of democracy since 2000', 'fall in the democracy score from 2000 to 2025', signed('', 2, True), VDEM, 'diff', -1, **BIG, **TOP)
rights = owid('human-rights-index-vdem')
at(rights, 'Civil liberties in {y}', 'score (0 to 1) for personal freedoms in {y}', [1900, 1975], '{2}', VDEM)
at(owid('women-political-empowerment-index'), 'Women’s political power in {y}', 'score (0 to 1) for women’s political rights and influence in {y}', [1900, 1950, 1980], '{2}', VDEM)
parl = owid('share-of-women-in-parliament')
at(parl, 'Women in parliament in {y}', 'share of seats in parliament held by women in {y}', [1950, 1980, 2000], P, VDEM, today=False, max_missing=15, **TOP)
age = owid('age-of-electoral-democracy')
_a = num(age.iloc[:, -1])
one('Age of democracy', 'number of years in a row the country has been a democracy', _a[_a > 0], '{0} years', VDEM + f', {age.columns.max()}', ties=3, **ZERO)
led = owid('age-of-electoral-democracy-lexical')
_l = num(led.iloc[:, -1])
one('Unbroken run of contested elections', 'number of years in a row with contested elections for power', _l[_l > 0], '{0} years', 'Skaaning and others' + VIA + f', {led.columns.max()}', ties=3, family='Age of democracy', **ZERO)
total = (dem[[y for y in dem.columns if y >= 1900]] > 0.5).sum(axis=1)
one('Democratic years since 1900', 'number of years since 1900 with a democracy score above 0.5', total[total > 0], '{0} years', VDEM + ', 1900–2025', ties=3, **ZERO)
vote = owid('universal-suffrage-women-lexical')
first = (vote == 'Yes').idxmax(axis=1)[(vote == 'Yes').any(axis=1)]
# Elsewhere the file dates suffrage from independence or an election, so only Europe gives a fair list
one('Year women could vote', 'year in which all women could vote', first, year_fmt, 'Skaaning and others' + VIA, adj=('Latest', 'Earliest'), ties=3, scopes=('europe',))
heads = owid('women-political-leaders')
heads = (heads[[y for y in heads.columns if y >= 1900]] == 'Woman').sum(axis=1)
one('Years with a woman in charge', 'number of years since 1900 with a woman as head of government or state', heads[heads > 0], '{0} year(s)', VDEM + ', 1900–2025', ties=3, **ZERO)
col = owid('years-colonized').iloc[:, -1]
one('Years as a European colony', 'number of years under European colonial rule', col[col > 0], '{0} years', 'Becker' + VIA, ties=3, scopes=('world', 'africa', 'asia', 'americas'), **ZERO)

# ---------- War and conflict ----------
ucdp = owid('deaths-in-armed-conflicts-by-country')
for a, b in ((1989, 1999), (2000, 2009), (2010, 2019), (2020, 2025)):
    s = ucdp[[y for y in ucdp.columns if a <= y <= b]].sum(axis=1)
    one(f'War deaths from {a} to {b}', f'number of people killed in armed conflicts in the country from {a} to {b}', s[s > 0], H, f'Uppsala Conflict Data Program{VIA}, {a}–{b}', family='war', note='Includes fighting between gangs.', **ZERO)
s = ucdp[[y for y in ucdp.columns if y <= 2025]].sum(axis=1)
one('War deaths since 1989', 'number of people killed in armed conflicts in the country since 1989', s[s > 0], H, f'Uppsala Conflict Data Program{VIA}, 1989–2025', family='war', note='Includes fighting between gangs.', **ZERO)
attacks, killed = owid('terrorist-attacks'), owid('terrorism-deaths')
for a, b in ((1970, 1989), (1990, 2009), (2010, 2021)):
    s = attacks[[y for y in attacks.columns if a <= y <= b]].sum(axis=1)
    one(f'Terrorist attacks from {a} to {b}', f'number of terrorist attacks from {a} to {b}', s[s > 0], H, f'Global Terrorism Database{VIA}, {a}–{b}', family='terror', **ZERO)
s = killed.sum(axis=1)
one('Deaths from terrorism since 1970', 'number of people killed in terrorist attacks from 1970 to 2021', s[s > 0], H, f'Global Terrorism Database{VIA}, 1970–2021', **ZERO)
troops, spend = owid('military-personnel'), owid('military-spending-gmsd')
for y in (1900, 1938):
    one(f'Size of the armed forces in {y}', f'number of soldiers, sailors and other forces in {y}', troops[y], H, f'Correlates of War{VIA}, {y}', family='troops', adj=('Largest', 'Smallest'),
        note='Only countries independent at the time.', scopes=('world', 'europe'), **ZERO)
at(troops, 'Size of the armed forces in {y}', 'number of soldiers, sailors and other forces in {y}', [1985], H, 'Correlates of War' + VIA, today=False, adj=('Largest', 'Smallest'), **TOP)
for y in (1913, 1938):
    one(f'Military spending in {y}', f'military spending in {y}, adjusted for inflation', spend[y], '${h}', f'Global Military Spending Dataset{VIA}, {y}', family='milex',
        note='Only countries independent at the time.', scopes=('world', 'europe'), **ZERO)
at(spend, 'Military spending in {y}', 'military spending in {y}, adjusted for inflation', [1985], '${h}', 'Global Military Spending Dataset' + VIA, today=False, **TOP)
at(owid('military-spending-as-a-share-of-gdp-gmsd'), 'Military share of GDP in {y}', 'military spending as a share of GDP in {y}', [1985], P, 'Global Military Spending Dataset' + VIA, today=False)
flee = owid('refugee-population-by-country-or-territory-of-origin')
for y in (1980, 1994, 2005):
    one(f'Refugees who had fled by {y}', f'number of refugees from the country living abroad in {y}', flee[y][flee[y] > 0], H, f'UNHCR{VIA}, {y}', family='refugees', note='Most Palestinians are counted separately.', **ZERO)

# ---------- Moving and disasters ----------
at(owid('migrant-stock-total'), 'Immigrants in {y}', 'number of immigrants living in the country in {y}', [1990], H, 'UN' + VIA, **TOP)
net = wb('SM.POP.NETM')
s = net[[y for y in net.columns if 1960 <= y < 2000]].sum(axis=1)
one('Net emigration from 1960 to 1999', 'number of people leaving minus arriving from 1960 to 1999', -s[s < 0], H, 'UN via World Bank, 1960–1999', **ZERO)
one('Net immigration from 1960 to 1999', 'number of people arriving minus leaving from 1960 to 1999', s[s > 0], H, 'UN via World Bank, 1960–1999', **ZERO)
for col_, title, what in (('all_disasters', 'Natural disaster deaths since 1900', 'natural disasters'), ('earthquake', 'Earthquake deaths since 1900', 'earthquakes'),
                          ('flood', 'Flood deaths since 1900', 'floods'), ('extreme_weather', 'Storm deaths since 1900', 'storms'), ('drought', 'Drought deaths since 1900', 'droughts'),
                          ('volcanic_activity', 'Volcano deaths since 1900', 'volcanic eruptions'), ('landslide', 'Landslide deaths since 1900', 'landslides')):
    s = owid('natural-disasters-deaths', f'total_dead_{col_}_yearly').sum(axis=1)
    one(title, f'number of people killed by {what} since 1900', s[s > 0], H, 'EM-DAT' + VIA + ', 1900–2025', **ZERO)

if __name__ == '__main__':
    build('history', M)
