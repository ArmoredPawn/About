"""Society topics: governance, rights, religion, crime, defence, tourism, passports, heritage and attitudes."""
import re
import pandas as pd
from economy import ilo_frame
from kit import ISO3, NAMES, NOTABLE, Metric, build, fetch, latest, owid, wb

M = []
P, H, USD, SCORE, INDEX, RATE = '{1}%', '{h}', '${h}', '{1}', '{2}', '{1} per 100,000'
LARGE = ('Largest', 'Smallest')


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


# ---------- How countries are governed ----------
WGI = 'Worldwide Governance Indicators'
w('GOV_WGI_GE_SC', 'Government effectiveness', 'score (0–100) for how well the government runs the country', SCORE, WGI)
w('GOV_WGI_PV_SC', 'Political stability', 'score (0–100) for political stability and absence of violence', SCORE, WGI)
w('GOV_WGI_RL_SC', 'Rule of law', 'score (0–100) for respect for laws, courts and contracts', SCORE, WGI)
w('GOV_WGI_CC_SC', 'Control of corruption', 'score (0–100) for keeping corruption under control', SCORE, WGI)
w('GOV_WGI_RQ_SC', 'Quality of regulation', 'score (0–100) for rules that let businesses grow', SCORE, WGI)
w('GOV_WGI_VA_SC', 'Say in government', 'score (0–100) for free speech and a say in choosing the government', SCORE, WGI)
o('corruption-perceptions-index', 'Corruption Perceptions Index', 'score for clean public services, from 0 (corrupt) to 100 (clean)', '{0}', 'Transparency International', ties=3)
w('IQ.SPI.OVRL', 'Quality of national statistics', 'score (0–100) for the quality of official statistics', SCORE, max_missing=5)
UNDP = 'UNDP'
o('human-development-index', 'Human Development Index', 'human development score, based on health, schooling and income', '{3}', UNDP, 'hdi__sex_total')
o('inequality-adjusted-human-development-index', 'Human development adjusted for inequality', 'human development score after allowing for inequality', '{3}', UNDP)
hdi, ihdi = owid('human-development-index', 'hdi__sex_total'), owid('inequality-adjusted-human-development-index')
year = max(set(hdi.columns) & set(ihdi.columns))
add('Development lost to inequality', 'share of the human development score lost to inequality', (1 - ihdi[year] / hdi[year]) * 100, P,
    f'{UNDP} via Our World in Data, {year}')
add('Rise in human development since 2000', 'rise in the Human Development Index score since 2000', hdi[year] - hdi[2000], '{3}',
    f'{UNDP} via Our World in Data, 2000–{year}', dirs='top')


# ---------- Democracy and rights (V-Dem) ----------
def vdem(slug, title, what, **kw):
    # Many of these scores exist, so each gets the world and one region to keep them from crowding out other subjects.
    region = ('africa', 'asia', 'europe', 'americas')[len(M) % 4]
    o(slug, title, what, INDEX, 'V-Dem', scopes=('world', region), **kw)


vdem('electoral-democracy-index', 'Electoral democracy', 'score (0–1) for free elections and an open society', family='democracy')
vdem('liberal-democracy-index', 'Liberal democracy', 'score (0–1) for democracy with limits on those in power', family='democracy')
vdem('participatory-democracy-index', 'Taking part in democracy', 'score (0–1) for how much citizens take part in democracy', family='democracy')
vdem('egalitarian-democracy-index-vdem', 'Equal democracy', 'score (0–1) for democracy in which every group has a fair say', family='democracy')
vdem('free-and-fair-elections-index', 'Free and fair elections', 'score (0–1) for free and fair elections')
vdem('freedom-of-expression-index', 'Freedom of expression', 'score (0–1) for freedom of speech and of the media')
vdem('freedom-of-association-index', 'Freedom of association', 'score (0–1) for freedom to form parties and groups')
vdem('academic-freedom-index', 'Academic freedom', 'score (0–1) for freedom of teaching and research')
vdem('human-rights-index-vdem', 'Human rights', 'score (0–1) for protection of human rights')
vdem('physical-integrity-rights-index-vdem', 'Freedom from torture and political killing', 'score (0–1) for freedom from torture and political killing')
vdem('private-civil-liberties-index', 'Private freedoms', 'score (0–1) for freedom of religion, movement and private property')
vdem('women-civil-liberties-index', 'Women’s civil liberties', 'score (0–1) for women’s freedom of movement, property and justice')
vdem('women-political-empowerment-index', 'Women’s political power', 'score (0–1) for women’s freedom and power in politics')
vdem('women-civil-society-participation-index', 'Women in public debate', 'score (0–1) for women’s freedom to join in public debate')
vdem('equal-resource-distribution-index', 'Fair sharing of resources', 'score (0–1) for how fairly basic resources are shared')
vdem('equal-rights-protection-index', 'Equal protection of rights', 'score (0–1) for protecting the rights of every social group equally')
vdem('strong-civil-society-index', 'Strength of civil society', 'score (0–1) for strong and independent citizens’ groups')
vdem('political-corruption-index', 'Political corruption', 'score (0–1) for corruption in politics', family='corruption')
vdem('executive-corruption-index', 'Government leaders’ corruption', 'score (0–1) for corruption among government leaders', family='corruption')
vdem('public-sector-corruption-index', 'Corruption of officials', 'score (0–1) for corruption among public officials', family='corruption')
vdem('clientelism-index', 'Buying of political support', 'score (0–1) for trading favours or money for votes')
democracy = owid('electoral-democracy-index')
latest_year = max(democracy.columns)
add('Democratic gains since 2015', 'change in the electoral democracy score since 2015', democracy[latest_year] - democracy[2015], INDEX,
    f'V-Dem via Our World in Data, 2015–{latest_year}')
o('freedom-score-fh', 'Freedom score', 'score (0–100) for political rights and civil liberties', '{0}', 'Freedom House', ties=3)
o('civil-liberties-score-fh', 'Civil liberties', 'score (0–60) for civil liberties', '{0}', 'Freedom House', ties=3, dirs='bottom')

# ---------- Media ----------
rsf = pd.read_csv(fetch('https://rsf.org/sites/default/files/import_classement/2026.csv', 'rsf_press_freedom_2026.csv'), sep=';', encoding='latin1', decimal=',')
rsf = rsf.assign(c=rsf['ISO'].map(ISO3)).dropna(subset=['c']).set_index('c')
for col, title, what in [
    ('Score 2026', 'Press freedom', 'press freedom score (0–100)'),
    ('Political Context', 'Press freedom from political pressure', 'score (0–100) for media free of political pressure'),
    ('Economic Context', 'Financial health of the press', 'score (0–100) for media free of money pressures'),
    ('Legal Context', 'Legal protection of journalists', 'score (0–100) for laws that protect journalists'),
    ('Social Context', 'Public respect for journalists', 'score (0–100) for social attitudes towards journalists'),
    ('Safety', 'Safety of journalists', 'score (0–100) for the safety of journalists'),
]:
    add(title, what, rsf[col], SCORE, 'Reporters Without Borders, 2026')
UNESCO = 'https://data.unesco.org/api/explore/v2.1/catalog/datasets/{}/exports/csv'


def unesco(name):
    return pd.read_csv(fetch(UNESCO.format(name), f'unesco_{name}.csv'), sep=';', low_memory=False)


def count(column):
    """Number of rows naming each country; joint entries count for every country involved."""
    codes = column.dropna().astype(str).str.findall(r'\b[A-Z]{2}\b').explode()
    return codes[codes.isin(list(NAMES))].value_counts()


killed = unesco('fej001')
recent_deaths = killed[killed['date'].astype(str).str[:4].between('2010', '2026')]
ZERO = dict(dirs='top', missing_note=False)
add('Journalists killed since 2010', 'number of journalists killed since 2010', count(recent_deaths['countries']), '{0}', 'UNESCO Observatory of Killed Journalists, 2010–2026',
    **ZERO)

# ---------- Women at work and in power ----------
JOB = 'ILO via World Bank'
o('share-of-women-in-parliament-ipu', 'Women in parliament', 'share of seats in parliament held by women', P, 'IPU')
w('SG.GEN.MNST.ZS', 'Women in government', 'share of government ministers who are women', src='UN Women via World Bank', db='gender')
o('share-of-women-in-local-government', 'Women in local government', 'share of local council seats held by women', P, 'UN Women', max_missing=16)
parliament = wb('SG.GEN.PARL.ZS')
end = max(y for y in parliament.columns if parliament[y].notna().sum() > 170)
add('Growth of women in parliament since 2000', 'rise in the share of women in parliament since 2000', parliament[end] - parliament[2000], '{1} points',
    f'IPU via World Bank, 2000–{end}', dirs='top')
w('SL.TLF.CACT.FE.ZS', 'Women in the workforce', 'share of women who work or are looking for work', src=JOB)
w('SL.TLF.TOTL.FE.ZS', 'Female share of the workforce', 'share of the workforce that is female', src=JOB, family='Women in the workforce')
w('SL.EMP.SMGT.FE.ZS', 'Women in management', 'share of senior and middle managers who are women', src=JOB, max_missing=16)
w('SL.EMP.SELF.FE.ZS', 'Self-employed women', 'share of working women who are self-employed', src=JOB)
w('SL.UEM.TOTL.FE.ZS', 'Unemployment among women', 'share of the female workforce that is unemployed', src=JOB)
o('gender-inequality-index-from-the-human-development-report', 'Gender inequality', 'score (0–1) for gender inequality in health, power and work', '{3}', UNDP)
o('gender-development-index', 'Women’s development compared with men’s', 'women’s human development as a share of men’s', '{3}', UNDP, 'gdi')
o('women-business-and-the-law-index', 'Equal laws for women', 'score (0–100) for laws that treat women and men equally', SCORE, 'World Bank')
w('SG.VAW.1549.ME.ZS', 'Violence against women', 'share of women abused by a partner in the past year', src='WHO via World Bank', db='gender', max_missing=13)

# ---------- LGBT+ rights ----------
o('lgbt-legal-equality-index', 'Legal equality for LGBT+ people', 'score (0–100) for equal legal rights for LGBT+ people', '{0}', 'Equaldex', since=2023, ties=3)
o('lgbt-rights-index', 'LGBT+ friendly laws', 'score for laws that support LGBT+ people', '{1}', 'Velasco', since=2023, ties=3)
WVS = 'World Values Survey'


def survey(slug, title, what, col=None, **kw):
    o(slug, title, what, P, WVS, col, since=2010, max_missing=17, **kw)


survey('share-of-people-who-think-homosexuality-is-never-justified', 'Disapproval of homosexuality', 'share of people who say homosexuality is never justified')

# ---------- Attitudes, trust and happiness ----------
o('happiness-cantril-ladder', 'Happiness', 'average score people give their own lives, from 0 to 10', INDEX, 'World Happiness Report', since=2022)
for col, title, what in [
    ('cantril_ladder_score__age_group_up_to_29_years', 'Happiness of young people', 'average life score (0–10) given by people under 30'),
    ('cantril_ladder_score__age_group_60plus_years', 'Happiness of older people', 'average life score (0–10) given by people aged 60 and over'),
]:
    o('cantril-ladder-age-groups', title, what, INDEX, 'World Happiness Report', col)
ladder = 'cantril-ladder-age-groups', 'cantril_ladder_score__age_group_{}_years'
gap = owid(ladder[0], ladder[1].format('up_to_29')) - owid(ladder[0], ladder[1].format('60plus'))
add('Young people happier than their elders', 'gap in life scores between under-30s and over-60s', gap[2023], INDEX, 'World Happiness Report via Our World in Data, 2023',
    adj=LARGE, dirs='top', note='Positive numbers mean young people are happier.')
happy = owid('happiness-cantril-ladder')
last = max(happy.columns)
base = happy[2015]
add('Rise in happiness since 2015', 'change in average life scores since 2015', happy[last] - base, INDEX, f'World Happiness Report via Our World in Data, 2015–{last}')
survey('self-reported-trust-attitudes', 'Trust in other people', 'share of people who say most people can be trusted')
survey('share-of-people-who-say-they-are-happy', 'People who say they are happy', 'share of people who say they are happy')
survey('trust-churches-religious-organizations', 'Trust in religious organisations', 'share of people who trust religious organisations')
survey('confidence-in-un-wvs', 'Trust in the United Nations', 'share of people who trust the United Nations')
survey('share-attending-religious-services', 'Going to religious services', 'share of people who attend a religious service every month')
for word, title, what in [
    ('religion', 'Importance of religion', 'share of people who say religion is very important in life'),
    ('family', 'Importance of family', 'share of people who say family is very important in life'),
    ('friends', 'Importance of friends', 'share of people who say friends are very important in life'),
    ('work', 'Importance of work', 'share of people who say work is very important in life'),
    ('politics', 'Importance of politics', 'share of people who say politics is very important in life'),
]:
    slug = {'religion': 'how-important-religion-is-in-your-life', 'politics': 'how-important-politics-is-in-your-life'}.get(word, f'how-important-{word}-{"are" if word == "friends" else "is"}-to-people-in-life')
    survey(slug, title, what, f'very_important_in_life_{word}')
survey('how-important-leisure-is-to-people-in-life', 'Importance of free time', 'share of people who say free time is very important in life', 'very_important_in_life_leisure_time')
WELL = dict(max_missing=16)
o('share-people-trust-science', 'Trust in science', 'share of people who trust science', P, 'Wellcome Trust', **WELL)
o('share-who-trust-government', 'Trust in the government', 'share of people who trust their national government', P, 'Wellcome Trust', **WELL)
o('share-people-trust-journalists-country', 'Trust in journalists', 'share of people who trust journalists in their country', P, 'Wellcome Trust', **WELL)
o('share-people-trust-neighborhood', 'Trust in neighbours', 'share of people who trust their neighbours', P, 'Wellcome Trust', **WELL)

# ---------- Religion ----------
PEW = 'Pew Research Center via Our World in Data, 2020'
faith = {}
for key, title, noun in [('christians', 'Christian population', 'Christian'), ('muslims', 'Muslim population', 'Muslim'), ('hindus', 'Hindu population', 'Hindu'),
                         ('buddhists', 'Buddhist population', 'Buddhist'), ('jews', 'Jewish population', 'Jewish'),
                         ('religiously_unaffiliated', 'Population with no religion', 'not religious')]:
    faith[key] = owid('share-of-population-by-religious-affiliation', f'share__religion_{key}')
    # Very small groups are published as text such as "<10,000"; they never reach a top 10.
    people = pd.to_numeric(owid('number-of-people-by-religion', f'count__religion_{key}')[2020], errors='coerce')
    add(title.replace(' population', ' share of the population') if key != 'religiously_unaffiliated' else 'People with no religion',
        f'share of people who are {noun}', faith[key][2020], P, PEW, dirs='both' if key in ('christians', 'muslims', 'religiously_unaffiliated') else 'top')
    if key != 'buddhists':
        add(title, f'number of people who are {noun}', people[people > 0], H, PEW, dirs='top', missing_note=False)
other = owid('share-of-population-by-religious-affiliation', 'share__religion_other_religions')
faith['other'] = other
add('Followers of other religions', 'share of people who follow smaller or traditional religions', other[2020], P, PEW, dirs='top')
diversity = 1 - sum((f[2020] / 100) ** 2 for f in faith.values())
add('Religious diversity', 'chance that two random residents have different religions', diversity * 100, '{0}%', f'Computed from {PEW}')
add('Growth in people with no religion', 'rise in the share of people with no religion since 2010', faith['religiously_unaffiliated'][2020] - faith['religiously_unaffiliated'][2010],
    '{1} points', PEW.replace('2020', '2010–2020'), dirs='top')
add('Fall in the Christian share', 'fall in the share of Christians since 2010', faith['christians'][2010] - faith['christians'][2020], '{1} points',
    PEW.replace('2020', '2010–2020'), dirs='top')

# ---------- Crime and prisons ----------
UNODC = 'UNODC'
o('homicide-rate-unodc', 'Homicide rate', 'homicide rate', RATE, UNODC, since=2015)
o('male-homicide-rate', 'Homicide rate among men', 'homicide rate among men', RATE, UNODC, since=2015, max_missing=16, family='Homicide rate')
o('female-homicide-rate', 'Homicide rate among women', 'homicide rate among women', '{2} per 100,000', UNODC, since=2015, max_missing=16)
o('homicides-unodc', 'Homicides', 'number of homicides in a year', H, UNODC, since=2015, dirs='top')
o('homicide-rates-from-firearms', 'Gun homicide rate', 'rate of homicides with a gun', '{2} per 100,000', UNODC, since=2015, dirs='top', max_missing=99, scopes=('europe', 'americas'))
ICPR = 'World Prison Brief'
o('prison-population-rate', 'Incarceration rate', 'number of prisoners per 100,000 people', '{0} per 100,000', ICPR, since=2015)
o('prison-capacity', 'Prison crowding', 'number of prisoners compared with prison places', '{0}%', ICPR, since=2015)
o('share-of-prisoners-that-are-foreigners', 'Foreign prisoners', 'share of prisoners who are foreign citizens', P, ICPR, since=2015)
o('share-of-prisoners-that-are-pre-trial-detainees', 'Prisoners awaiting trial', 'share of prisoners who have not yet been tried or sentenced', P, ICPR, since=2015)
w('IC.FRM.BRIB.ZS', 'Bribes demanded from companies', 'share of companies asked for a bribe', src='World Bank Enterprise Surveys', dirs='top')

# ---------- Conflict and defence ----------
SIPRI, COW = 'SIPRI via World Bank', 'Correlates of War via Our World in Data, 2022'
w('MS.MIL.XPND.CD', 'Military spending', 'yearly military spending', USD, SIPRI, since=2022, dirs='top')
w('MS.MIL.XPND.GD.ZS', 'Military spending as a share of GDP', 'military spending as a share of GDP', '{2}%', SIPRI, since=2022)
w('MS.MIL.XPND.ZS', 'Military share of the government budget', 'share of government spending that goes on the military', src=SIPRI, since=2022)
army, population, spending = owid('military-personnel')[2022], wb('SP.POP.TOTL'), wb('MS.MIL.XPND.CD')
add('Soldiers', 'number of people in the armed forces', army, H, COW, dirs='top')
add('Soldiers per 1,000 people', 'number of people in the armed forces per 1,000 residents', owid('military-personnel-as-a-share-of-total-population')[2022] * 10, '{1} per 1,000', COW, dirs='top')
newest = max(y for y in spending.columns if spending[y].notna().sum() > 145)
add('Military spending per person', 'military spending per person', spending[newest] / population[newest], USD, f'{SIPRI}, {newest}')
real = owid('military-spending-sipri')
add('Growth in military spending since 2015', 'growth in military spending since 2015, after inflation', ((real[newest] / real[2015] - 1) * 100).dropna(), '{0}%',
    f'SIPRI via Our World in Data, 2015–{newest}')
o('military-spending-per-military-personnel', 'Military spending per soldier', 'yearly military spending for each member of the armed forces', USD, 'Correlates of War', since=2022)
imports = wb('MS.MIL.MPRT.KD')
add('Arms imports over ten years', 'volume of major weapons imported between 2015 and 2024', imports[[y for y in imports.columns if 2015 <= y <= 2024]].sum(axis=1).loc[lambda s: s > 0] / 1e6,
    lambda v: f'{v:,.0f}' if v >= 10 else f'{v:.1f}', 'SIPRI arms transfers via World Bank, 2015–2024', note='In millions of SIPRI units.', **ZERO)
war = owid('deaths-in-armed-conflicts', 'number_deaths_ongoing_conflicts__conflict_type_all')
deaths = war[[y for y in war.columns if 2016 <= y <= 2025]].sum(axis=1)
add('Deaths in armed conflicts', 'number of people killed in armed conflicts between 2016 and 2025', deaths[deaths > 0], H, 'Uppsala Conflict Data Program via Our World in Data, 2016–2025', **ZERO)
terror = owid('terrorism-deaths')
attacks = owid('terrorist-attacks')
decade = [y for y in range(2012, 2022)]
add('Deaths from terrorism', 'number of people killed in terrorist attacks between 2012 and 2021', terror[decade].sum(axis=1).loc[lambda s: s > 0], H,
    'Global Terrorism Database via Our World in Data, 2012–2021', **ZERO)
add('Terrorist attacks', 'number of terrorist attacks between 2012 and 2021', attacks[decade].sum(axis=1).loc[lambda s: s > 0], H,
    'Global Terrorism Database via Our World in Data, 2012–2021', family='Deaths from terrorism', **ZERO)

# ---------- Tourism and travel ----------
def tour(slug, title, what, fmt, **kw):
    """Tourism figures, leaving out the pandemic years."""
    f = owid(slug)
    vals, when = recent(f[[y for y in f.columns if y not in (2020, 2021)]], 2019)
    add(title, what, vals, fmt, f'UN Tourism via Our World in Data, {when}', **kw)


tour('international-tourist-trips', 'International tourist arrivals', 'number of overnight visits by foreign tourists in a year', H, dirs='top')
tour('international-tourist-trips-per-1000-people', 'Tourists per 1,000 residents', 'number of foreign tourists in a year per 1,000 residents', '{0} per 1,000', dirs='top')
tour('spending-by-international-visitors-while-visiting-a-country', 'Money spent by foreign tourists', 'amount spent by foreign visitors in a year', USD, dirs='top')
tour('spending-by-international-visitors-while-visiting-a-country-as-a-share-of-gdp', 'Tourist spending as a share of GDP', 'spending by foreign visitors as a share of GDP', P)
tour('spending-by-a-countrys-residents-while-travelling-abroad', 'Spending on trips abroad', 'amount residents spend while travelling abroad in a year', USD, dirs='top')
tour('international-tourist-departures-per-1000', 'Trips abroad per 1,000 people', 'number of overnight trips abroad in a year per 1,000 people', '{0} per 1,000', dirs='top', max_missing=17)
tour('average-length-of-stay', 'Length of hotel stays', 'average number of nights spent at a hotel', '{1} nights', max_missing=17)
tour('ratio-of-inbound-to-outbound-tourists', 'Tourists arriving for each one leaving', 'number of tourists arriving for every resident who goes abroad', '{1}', max_missing=20)
tour('trips-by-domestic-tourists-per-person', 'Holidays at home', 'number of overnight trips per person within their own country', '{1}', max_missing=24, dirs='top')
tour('international-trips-for-business-and-professional-reasons', 'Business travellers', 'number of foreign visitors who came for business in a year', H, dirs='top', max_missing=16)

rules = pd.read_csv(fetch('https://raw.githubusercontent.com/imorte/passport-index-data/main/passport-index-tidy-iso3.csv', 'passport_index_2026.csv'))
rules = rules[rules['Requirement'].astype(str) != '-1'].assign(need=rules['Requirement'].astype(str))
free = rules['need'].str.isdigit() | rules['need'].eq('visa free')
easy = free | rules['need'].isin(['visa on arrival', 'eta'])
PASS = 'Passport Index, 2026'
for mask, side, title, what, kw in [
    (easy, 'Passport', 'Passport power', 'passports', dict(adj=('Strongest', 'Weakest'), note='Counts places open without a visa arranged in advance.')),
    (rules['need'] == 'visa required', 'Passport', 'Destinations that need a visa', 'number of places where citizens need a full visa', dict(scopes=('world',))),
    (easy, 'Destination', 'Open borders for visitors', 'number of nationalities let in without a visa in advance', {}),
    (free, 'Destination', 'Nationalities let in without a visa', 'number of nationalities let in with no visa at all', {}),
    (rules['need'] == 'visa required', 'Destination', 'Nationalities that need a visa', 'number of nationalities that need a full visa to visit', {}),
]:
    totals = mask.groupby(rules[side].map(ISO3)).sum()
    add(title, what, totals, '{0} places' if side == 'Passport' else '{0}', PASS, ties=3, family=side, **kw)

# ---------- Heritage and culture ----------
sites, living = unesco('whc001'), unesco('ich001')
HERITAGE = 'UNESCO World Heritage List, 2026'


def tally(title, what, column, source, **kw):
    add(title, what, count(column), '{0}', source, ties=3, **ZERO, **kw)


tally('World Heritage Sites', 'number of UNESCO World Heritage Sites', sites['iso_codes'], HERITAGE, scopes=('africa', 'asia', 'europe', 'americas'))
tally('Cultural World Heritage Sites', 'number of cultural World Heritage Sites', sites[sites['category'] == 'Cultural']['iso_codes'], HERITAGE, family='World Heritage Sites')
tally('New World Heritage Sites', 'number of World Heritage Sites added since 2010', sites[sites['date_inscribed'] >= 2010]['iso_codes'], HERITAGE)
tally('Early World Heritage Sites', 'number of World Heritage Sites listed before 2000', sites[sites['date_inscribed'] < 2000]['iso_codes'], HERITAGE)
tally('Living traditions listed by UNESCO', 'number of traditions on UNESCO’s intangible heritage lists', living['countries'], 'UNESCO Intangible Cultural Heritage, 2026')

# ---------- Homes, services and papers ----------
w('EN.POP.SLUM.UR.ZS', 'City residents living in slums', 'share of city residents who live in slums or poor housing', src='UN-Habitat via World Bank', dirs='top')
w('SP.REG.BRTH.ZS', 'Registered births', 'share of young children whose birth was officially registered', src='UNICEF via World Bank', since=2012, dirs='bottom', max_missing=26, scopes=('africa', 'asia'))
for code, title, what, dirs in [
    ('TOTAL', 'Social protection', 'share of people covered by at least one social benefit', 'both'),
    ('CHILD', 'Child benefits', 'share of children covered by child benefits', 'bottom'),
    ('UNE', 'Unemployment benefits', 'share of unemployed people who receive benefits', 'top'),
    ('PENSION', 'Pension coverage', 'share of people past retirement age who receive a pension', 'bottom'),
    ('INJ', 'Workplace injury cover', 'share of workers insured against injury at work', 'bottom'),
    ('VULN', 'Help for vulnerable people', 'share of vulnerable people covered by social assistance', 'both'),
]:
    vals, when = recent(ilo_frame('SDG_0131_SEX_SOC_RT', classif1=f'SOC_CONTIG_{code}'), 2020)
    add(title, what, vals, P, f'ILO, {when}', dirs=dirs)

if __name__ == '__main__':
    build('society', M)
