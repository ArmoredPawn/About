"""Nature topics: climate, forests, wildlife, protected areas, water, air, waste and natural hazards."""
import json, zipfile
import pandas as pd
import requests
from geography import fao_frame, population, ratio
from kit import CACHE, ISO3, Metric, NAMES, build, code_of, fetch, latest, owid, wb

M = []
MOST, BIG = ('Most', 'Fewest'), ('Largest', 'Smallest')
FULL = dict(missing_note=False)
TOP = dict(dirs='top')


def add(title, what, values, fmt, source, **kw):
    M.append(Metric(title, what, values, fmt, source, **kw))


def w(code, title, what, fmt, src, since=2015, k=1, **kw):
    vals, when = latest(wb(code), since)
    # A few water shares come out above 100% because of mismatched reporting.
    add(title, what, {c: v * k for c, v in vals.items() if not (code.startswith('ER.H2O.FW') and code != 'ER.H2O.FWST.ZS' and fmt.endswith('%') and v > 100)},
        fmt, f'{src} via World Bank, {when}', **kw)


def o(slug, title, what, fmt, src, col=None, since=2015, upto=2025, k=1, **kw):
    """upto drops the unfinished current year."""
    f = owid(slug, col)
    vals, when = latest(f[[y for y in f.columns if y <= upto]], since)
    drop_zero = 'nitrous' in slug or 'methane' in slug  # no figure rather than no emissions
    add(title, what, {c: v * k for c, v in vals.items() if v or not drop_zero}, fmt, f'{src} via Our World in Data, {when}', **kw)


# ---------- Climate ----------

def cckp(var, period='annual', data='era5'):
    grid, tag = {'cru': ('cru-x0.5', 'cru_ts4.08'), 'era5': ('era5-x0.25', 'era5_x0.25')}[data]
    url = (f'https://cckpapi.worldbank.org/api/v1/{grid}_climatology_{var}_climatology_{period}_1991-2020_mean_historical_{tag}_mean/'
           'all_countries?_format=json')
    d = json.loads(fetch(url, f'cckp_{data}_{var}_{period}.json').read_text('utf8'))['data']
    out = {ISO3[i]: list(v.values()) for i, v in d.items() if i in ISO3 and v and all(x is not None for x in v.values())}
    return {c: v[0] if period == 'annual' else v for c, v in out.items()}


def climate():
    CRU, ERA = 'CRU via World Bank Climate Portal, 1991–2020', 'ERA5 via World Bank Climate Portal, 1991–2020'
    C, MM, D = '{1} °C', '{0} mm', '{0} days'
    HOT, WET = ('Hottest', 'Coldest'), ('Wettest', 'Driest')
    tas, pr = cckp('tas', 'monthly', 'cru'), cckp('pr', 'monthly', 'cru')
    high, low = cckp('tasmax', 'monthly', 'cru'), cckp('tasmin', 'monthly', 'cru')
    each = lambda d, f: {c: f(v) for c, v in d.items()}
    add('Average temperature', 'average yearly temperature', cckp('tas', 'annual', 'cru'), C, CRU)
    add('Annual rainfall', 'average rainfall and snowfall in a year', cckp('pr', 'annual', 'cru'), MM, CRU)
    add('Temperature in January', 'average temperature in January', each(tas, lambda v: v[0]), C, CRU)
    add('Temperature in July', 'average temperature in July', each(tas, lambda v: v[6]), C, CRU)
    add('Temperature of the hottest month', 'average temperature in the hottest month of the year', each(tas, max), C, CRU, dirs='both')
    add('Temperature of the coldest month', 'average temperature in the coldest month of the year', each(tas, min), C, CRU)
    add('Gap between hottest and coldest months', 'difference in temperature between the hottest and coldest months', each(tas, lambda v: max(v) - min(v)), C, CRU, adj=BIG)
    add('Afternoon highs in the hottest month', 'average daily high in the hottest month', each(high, max), C, CRU)
    add('Night-time lows in the coldest month', 'average overnight low in the coldest month', each(low, min), C, CRU)
    add('Gap between day and night temperatures', 'average difference between the daily high and the overnight low',
        {c: sum(a - b for a, b in zip(high[c], low[c])) / 12 for c in high if c in low}, C, CRU, adj=BIG)
    add('Rainfall in January', 'average rainfall and snowfall in January', each(pr, lambda v: v[0]), MM, CRU)
    add('Rainfall in July', 'average rainfall and snowfall in July', each(pr, lambda v: v[6]), MM, CRU)
    add('Rainfall in the wettest month', 'average rainfall in the wettest month of the year', each(pr, max), MM, CRU)
    add('Rainfall in the driest month', 'average rainfall in the driest month of the year', each(pr, min), MM, CRU, dirs='top')
    add('Seasonal rainfall', 'share of the year’s rain that falls in the three wettest months', each(pr, lambda v: 100 * sum(sorted(v)[-3:]) / sum(v)), '{1}%', CRU)
    add('Hottest day of the year', 'temperature on the hottest day of an average year', cckp('txx'), C, ERA)
    add('Coldest night of the year', 'temperature on the coldest night of an average year', cckp('tnn'), C, ERA)
    add('Days above 35 °C', 'days a year above 35 °C', cckp('hd35'), D, ERA, adj=MOST, **TOP)
    add('Days above 40 °C', 'days a year above 40 °C', cckp('hd40'), D, ERA, adj=MOST, **TOP)
    add('Tropical nights', 'nights a year when it stays above 20 °C', cckp('tr'), '{0} nights', ERA, adj=MOST)
    add('Very hot nights', 'nights a year when it stays above 26 °C', cckp('tr26'), '{0} nights', ERA, adj=MOST, **TOP)
    add('Frosty nights', 'nights a year when it drops below freezing', cckp('fd'), '{0} nights', ERA, adj=MOST, **TOP)
    add('Days that stay below freezing', 'days a year when it never gets above freezing', cckp('id'), D, ERA, adj=MOST, **TOP)
    add('Longest dry spell', 'run of days without rain in an average year', cckp('cdd'), D, ERA, adj=('Longest', 'Shortest'))
    add('Longest rainy spell', 'run of rainy days in an average year', cckp('cwd'), D, ERA, adj=('Longest', 'Shortest'))
    add('Days of heavy rain', 'days a year with more than 20 mm of rain', cckp('r20mm'), '{1} days', ERA, adj=MOST)
    add('Heaviest rain in one day', 'rainfall on the wettest day of an average year', cckp('rx1day'), MM, ERA)
    add('Humidity', 'average relative humidity', cckp('hurs'), '{1}%', ERA)
    add('Wind speed', 'average wind speed', cckp('sfcwind'), '{1} m/s', ERA)
    add('Growing season', 'growing season for plants', cckp('gsl'), D, ERA, adj=('Longest', 'Shortest'), dirs='bottom')

    for months, title, when in (('Meteorological year', 'Warming since the mid-20th century', ''), ('Dec–Jan–Feb', 'Warming in December to February', 'in December to February '),
                                ('Jun–Jul–Aug', 'Warming in June to August', 'in June to August ')):
        f = fao_frame('Environment_Temperature_change', None, 'Temperature change', Months=months)
        recent = f[[y for y in range(2016, 2026)]].dropna(thresh=8).mean(axis=1)
        add(title, f'rise in temperature {when}since 1951–1980', recent.to_dict(), '+{2} °C', 'FAO, average of 2016–2025', adj=BIG, note='Average of the last ten years.')


# ---------- Land and forests ----------

def forests():
    def f(item, element, title, what, fmt, k=1, **kw):
        vals, when = latest(fao_frame('Inputs_LandUse', item, element), 2018)
        if item == 'Planted Forest':
            vals.pop('BA', None)  # reported as almost entirely planted, which contradicts Bosnia's own forest inventory
        add(title, what, {c: v * k for c, v in vals.items() if v > 0 or kw.get('dirs') != 'top'}, fmt, f'FAO, {when}', **kw)
        return vals, when

    area, when = latest(fao_frame('Inputs_LandUse', 'Forest land', 'Area'), 2018)
    area = {c: v * 10 for c, v in area.items()}
    add('Forest area', 'area of forest', area, '{h} km²', f'FAO, {when}', adj=BIG)
    f('Forest land', 'Share in Land area', 'Forest cover', 'share of land covered by forest', '{1}%')
    add('Forest per person', 'area of forest per person', ratio(area, population(), 1e6), '{0} m²', f'FAO and World Bank, {when}', adj=BIG)
    f('Forest land', 'Carbon stock in living biomass', 'Carbon stored in forests', 'amount of carbon stored in trees and forest plants', '{h} million tonnes', **TOP)
    f('Planted Forest', 'Area', 'Planted forest', 'area of planted forest', '{h} km²', 10, adj=BIG, **TOP)
    f('Planted Forest', 'Share in Forest land', 'Planted share of forest', 'share of forest that was planted by people', '{1}%', dirs='top', max_missing=12)
    f('Primary Forest', 'Area', 'Untouched forest', 'area of primary forest with no clear sign of human activity', '{h} km²', 10, adj=BIG, dirs='top', max_missing=20)
    frame = fao_frame('Inputs_LandUse', 'Forest land', 'Area') * 10
    last = int(when[:4])
    for since in (1990, 2000):
        change = (frame[last] - frame[since]).dropna()
        gain, loss = {c: v for c, v in change.items() if v > 0}, {c: -v for c, v in change.items() if v < 0}
        src = f'FAO, {since}–{last}'
        fam = dict(adj=BIG, **TOP, **FULL)
        add(f'Forest gained since {since}', f'increase in forest area since {since}', gain, '{h} km²', src, family='gain', **fam)
        add(f'Forest lost since {since}', f'decrease in forest area since {since}', loss, '{h} km²', src, family='loss', **fam)
    pct = lambda s: {c: 100 * s * (frame[last][c] / frame[1990][c] - 1) for c in frame.index if frame[1990].get(c, 0) > 100 and frame[last][c] == frame[last][c]}
    note = dict(note='Only countries that had over 100 km² of forest.', dirs='top', **FULL)
    add('Forest growth in percent', 'percentage increase in forest since 1990', pct(1), '{1}%', f'FAO, 1990–{last}', adj=BIG, **note)
    add('Forest loss in percent', 'percentage decrease in forest since 1990', pct(-1), '{1}%', f'FAO, 1990–{last}', adj=BIG, **note)

    GFW = 'Global Forest Watch'
    o('tree-cover-loss', 'Tree cover loss', 'area of tree cover lost in a year', '{h} km²', GFW, k=.01, adj=BIG, **TOP)
    o('tree-cover-loss-from-wildfires', 'Tree cover lost to wildfires', 'area of tree cover lost to wildfires in a year', '{h} km²', GFW, k=.01, adj=BIG, **TOP, **FULL)
    drivers = 'tree-cover-loss-by-dominant-driver'
    for col, title, what in (('logging', 'Tree cover lost to logging', 'logging'), ('permanent_agriculture', 'Tree cover lost to farming', 'permanent farming')):
        o(drivers, title, f'area of tree cover lost to {what} in a year', '{h} km²', GFW, 'tree_cover_loss_ha__category_' + col, k=.01, adj=BIG, **TOP, **FULL)
    loss = owid('tree-cover-loss').sum(axis=1) / 100
    add('Tree cover lost since 2001', 'area of tree cover lost since 2001', loss.to_dict(), '{h} km²', f'{GFW} via Our World in Data, 2001–2024', adj=BIG, family='Tree cover loss', **TOP)
    o('above-ground-biomass-in-forest-per-hectare', 'Densest forests', 'weight of trees and plants per hectare of forest', '{0} tonnes', 'FAO', max_missing=8)
    o('mountain-green-cover-index', 'Green cover in the mountains', 'share of mountain land covered by plants', '{1}%', 'FAO', dirs='bottom', max_missing=10)


def land_cover():
    KIND = {'Tree-covered areas': None, 'Grassland': None, 'Shrub-covered areas': None, 'Terrestrial barren land': None, 'Permanent snow and glaciers': None,
            'Shrubs and/or herbaceous vegetation, aquatic or regularly flooded': None, 'Mangroves': None, 'Sparsely natural vegetated areas': None,
            'Herbaceous crops': None, 'Woody crops': None, 'Artificial surfaces (including urban and associated areas)': None}
    when = ''
    for item in KIND:
        KIND[item], when = latest(fao_frame('Environment_LandCover', item, 'Area from CCI_LC'), 2018)
    land = {c: 10 * sum(v.get(c, 0) for v in KIND.values()) for c in NAMES}
    SRC = f'FAO satellite data, {when}'
    for item, name, what in (('Tree-covered areas', 'Tree cover', 'trees'), ('Grassland', 'Grassland', 'grassland'), ('Shrub-covered areas', 'Shrubland', 'shrubs'),
                             ('Terrestrial barren land', 'Desert and bare land', 'desert and other bare land'), ('Permanent snow and glaciers', 'Snow and glaciers', 'permanent snow and ice'),
                             ('Shrubs and/or herbaceous vegetation, aquatic or regularly flooded', 'Wetlands', 'marshes and other wetland plants'),
                             ('Mangroves', 'Mangroves', 'mangroves')):
        area = {c: v * 10 for c, v in KIND[item].items() if v > 0}
        kw = dict(**TOP, **FULL) if item != 'Tree-covered areas' else {}
        add(f'{name} area', f'area covered by {what}', area, '{h} km²', SRC, adj=BIG, **{**kw, 'dirs': 'top'})
        add(f'{name} as a share of land', f'share of land covered by {what}', ratio(area, land, 100), '{1}%', SRC, **kw)
    organic, when = latest(fao_frame('Emissions_Drained_Organic_Soils', 'Drained organic soils', 'Area'), 2018)
    add('Drained peatland', 'area of drained peat and other organic soil', {c: v / 100 for c, v in organic.items() if v > 0}, '{h} km²', f'FAO, {when}', adj=BIG, **TOP, **FULL)


def fires():
    for item, title, what in (('Forest fires', 'Forest burned by fires', 'forest'), ('Savanna fires', 'Savanna burned by fires', 'savanna and grassland')):
        f = fao_frame('Emissions_Land_Use_Fires', item, 'Burned Area')
        add(title, f'area of {what} burned in an average year', (f[list(range(2016, 2026))].mean(axis=1) / 100).to_dict(), '{h} km²', 'FAO, average of 2016–2025', adj=BIG, **TOP, **FULL)
    ten = lambda slug: owid(slug)[list(range(2016, 2026))].mean(axis=1).to_dict()
    GW = 'Global Wildfire Information System via Our World in Data, 2016–2025'
    add('Number of wildfires', 'wildfires in an average year', ten('annual-number-of-fires'), '{0} fires', GW, adj=MOST, **TOP)
    add('Area burned by wildfires', 'area burned by wildfires in an average year', {c: v / 100 for c, v in ten('annual-area-burnt-by-wildfires').items()}, '{h} km²', GW, adj=BIG, **TOP)
    add('Share of land burned by wildfires', 'share of land burned by wildfires in an average year', ten('share-of-the-total-land-area-burnt-by-wildfires-each-year'), '{1}%', GW, **TOP)


# ---------- Wildlife and protected areas ----------

def gbif(taxon, name):
    path = CACHE / f'gbif_{name}.json'
    if not path.exists():
        r = requests.get('https://api.gbif.org/v1/occurrence/search', params=dict(taxonKey=taxon, facet='country', facetLimit=300, limit=0), timeout=120)
        r.raise_for_status()
        path.write_bytes(r.content)
    return {x['name']: x['count'] for x in json.loads(path.read_text('utf8'))['facets'][0]['counts'] if x['name'] in NAMES}


def wildlife():
    IUCN = 'IUCN'
    for code, name in (('MAM', 'mammal'), ('BIR', 'bird'), ('FSH', 'fish'), ('HPT', 'plant')):
        w(f'EN.{code}.THRD.NO', f'Threatened {name} species', f'{name} species at risk of extinction', '{0} species', IUCN, adj=MOST, dirs='both', ties=4)
    o('red-list-index', 'Red List Index', 'score (0–1) for how safe its species are from extinction', '{3}', IUCN)
    for slug, name in (('mammal', 'mammals'), ('bird', 'birds'), ('amphibian', 'amphibians'), ('shark-and-ray', 'sharks and rays'), ('reef-forming-coral', 'corals')):
        tail = {'mammal': 'endemic-mammal-species-by-country', 'bird': 'endemic-bird-species-by-country', 'amphibian': 'endemic-amphibian-species-by-country'}.get(slug, f'endemic-{slug}-species')
        one = {'sharks and rays': 'shark and ray', 'corals': 'reef-building coral'}.get(name, name[:-1])
        o(tail, f'{name.capitalize()} found nowhere else', f'{one} species that live in no other country', '{0} species', IUCN, adj=MOST, ties=4, **TOP, **FULL)
    for slug, name in (('mammal', 'mammal'), ('bird', 'bird')):
        o(f'threatened-endemic-{slug}-species', f'Threatened {name}s found nowhere else', f'threatened {name} species that live in no other country', '{0} species', IUCN,
          adj=MOST, ties=4, **TOP, **FULL)
    add('African elephants', 'African elephants', latest(owid('african-elephants'), 2007)[0], '{h}', 'IUCN via Our World in Data, latest 2007–2015', adj=MOST, scopes=('world',), **TOP, **FULL)

    for key, name, what in ((212, 'birds', 'bird'), (359, 'mammals', 'mammal'), (216, 'insects', 'insect'), (131, 'amphibians', 'frog, newt and salamander'),
                            (797, 'butterflies', 'butterfly and moth'), (6, 'plants', 'plant'), (5, 'fungi', 'mushroom and other fungus'), (1496, 'spiders', 'spider')):
        add(f'Recorded {what.split(",")[0].split(" and")[0]} sightings', f'{what} sightings and specimens logged in the GBIF database', gbif(key, name), '{h}', 'GBIF, 2026', adj=MOST,
            **TOP, **FULL)

    WDPA, KBA = 'UNEP-WCMC', 'BirdLife, IUCN and UNEP-WCMC'
    w('ER.LND.PTLD.ZS', 'Protected land', 'share of land that is protected', '{1}%', WDPA)
    w('ER.MRN.PTMR.ZS', 'Protected seas', 'share of coastal waters that is protected', '{1}%', WDPA, dirs='top', max_missing=8)
    share, when = latest(wb('ER.LND.PTLD.ZS'))
    land, _ = latest(wb('AG.LND.TOTL.K2'))
    add('Area of protected land', 'area of land that is protected', {c: v * land[c] / 100 for c, v in share.items() if c in land}, '{h} km²', f'{WDPA} via World Bank, {when}', adj=BIG, **TOP)
    o('protected-terrestrial-biodiversity-sites', 'Protection of key wildlife sites on land', 'share of the most important wildlife sites on land that is protected', '{1}%', KBA)
    o('protected-area-coverage-of-marine-key-biodiversity-areas', 'Protection of key marine wildlife sites', 'share of the most important marine wildlife sites that is protected', '{1}%', KBA, max_missing=8)
    o('proportion-of-important-sites-for-freshwater-biodiversity-covered-by-protected-areas', 'Protection of key freshwater wildlife sites',
      'share of the most important river and lake wildlife sites that is protected', '{1}%', KBA, max_missing=10)

    sites = json.loads(unesco('whc001').read_text('utf8'))
    count, hectares = {}, {}
    for s in sites:
        if s['category'] in ('Natural', 'Mixed'):
            for c in {c.strip() for x in (s['iso_codes'] or []) for c in x.split(',')}:
                count[c] = count.get(c, 0) + 1
                if s['transboundary'] != 'true':
                    hectares[c] = hectares.get(c, 0) + float(s['area_hectares'] or 0)
    kw = dict(**TOP, **FULL)
    add('Natural World Heritage Sites', 'UNESCO World Heritage Sites listed for their nature', count, '{0} site(s)', 'UNESCO, 2026', adj=MOST, ties=6, note='Includes mixed sites.', **kw)
    add('Area of natural World Heritage Sites', 'area of UNESCO World Heritage Sites listed for their nature', {c: v / 100 for c, v in hectares.items()}, '{h} km²', 'UNESCO, 2026', adj=BIG,
        note='Sites shared between countries are not counted.', **kw)
    reserves = pd.DataFrame(json.loads(unesco('mab001').read_text('utf8')))
    reserves = reserves[reserves.iso2.notna()].explode('iso2') if reserves.iso2.map(type).eq(list).any() else reserves.assign(iso2=reserves.iso2.str.split(',')).explode('iso2')
    reserves['iso2'] = reserves.iso2.str.strip()
    add('Biosphere reserves', 'UNESCO biosphere reserves', reserves.groupby('iso2').mab_id.nunique().to_dict(), '{0} reserve(s)', 'UNESCO, 2026', adj=MOST, ties=4, **kw)


def unesco(dataset):
    return fetch(f'https://data.unesco.org/api/explore/v2.1/catalog/datasets/{dataset}/exports/json', f'unesco_{dataset}.json')


# ---------- Water, air and waste ----------

def water():
    AQ = 'FAO AQUASTAT'
    w('ER.H2O.FWTL.K3', 'Freshwater used', 'amount of freshwater taken from rivers, lakes and wells in a year', '{1} billion m³', AQ)
    o('water-withdrawals-per-capita', 'Freshwater used per person', 'amount of freshwater used per person in a year', '{0} m³', AQ)
    w('ER.H2O.FWDM.ZS', 'Household share of water use', 'share of freshwater used by homes and services', '{1}%', AQ)
    w('ER.H2O.FWIN.ZS', 'Industrial share of water use', 'share of freshwater used by industry', '{1}%', AQ)
    w('ER.H2O.FWAG.ZS', 'Farming share of water use', 'share of freshwater used for farming', '{1}%', AQ)
    o('municipal-water-withdrawal', 'Water used by homes', 'amount of water used by homes and services in a year', '{h} m³', AQ, **TOP)
    o('industrial-water-withdrawal', 'Water used by industry', 'amount of water used by industry in a year', '{h} m³', AQ, **TOP)
    w('ER.H2O.FWST.ZS', 'Water stress', 'share of available freshwater that is used each year', '{1}%', 'FAO')
    w('ER.H2O.INTR.K3', 'Freshwater from local rain and rivers', 'renewable freshwater from rain and rivers inside the country', '{h} billion m³', AQ, adj=('Most', 'Least'))
    w('ER.H2O.INTR.PC', 'Freshwater available per person', 'amount of renewable freshwater per person', '{h} m³', AQ)


def air():
    GBD = 'Global Burden of Disease'
    w('EN.ATM.PM25.MC.M3', 'Air pollution', 'average level of fine dust (PM2.5) in the air people breathe', '{1} µg/m³', GBD)
    o('human-caused-air-pollution-exposure', 'Man-made air pollution', 'average level of fine dust (PM2.5) caused by people', '{1} µg/m³', 'Van Donkelaar et al.')
    f = wb('EN.ATM.PM25.MC.M3')
    new = max(y for y in f.columns if f[y].notna().sum() > 150)
    cut = {c: 100 * (1 - f[new][c] / f[2000][c]) for c in f.index}
    add('Air pollution cut since 2000', 'drop in fine dust (PM2.5) pollution since 2000', cut, '{1}%', f'{GBD} via World Bank, 2000–{new}', adj=BIG, **TOP)
    add('Air pollution rise since 2000', 'rise in fine dust (PM2.5) pollution since 2000', {c: -v for c, v in cut.items() if v < 0}, '{1}%', f'{GBD} via World Bank, 2000–{new}', adj=BIG, **TOP, **FULL)
    o('ozone-o3-concentration-in-ppb', 'Ozone pollution', 'average level of ozone near the ground', '{1} ppb', 'State of Global Air')
    smoke = owid('annual-pm25-emissions-from-wildfires')[list(range(2016, 2026))].mean(axis=1)
    add('Wildfire smoke', 'amount of fine dust (PM2.5) released by wildfires in an average year', smoke.to_dict(), '{h} tonnes', 'Copernicus via Our World in Data, 2016–2025', **TOP)
    J, CH4, N2O = 'Jones et al.', 'methane', 'nitrous oxide'
    note = 'Counted as the equivalent in CO₂.'
    o('methane-emissions', 'Methane emissions', 'methane emissions', '{h} tonnes', J, note=note)
    o('per-capita-methane-emissions', 'Methane emissions per person', 'methane emissions per person', '{1} tonnes', J, note=note)
    o('nitrous-oxide-emissions', 'Nitrous oxide emissions', 'nitrous oxide emissions', '{h} tonnes', J, note=note)
    o('per-capita-nitrous-oxide', 'Nitrous oxide emissions per person', 'nitrous oxide emissions per person', '{2} tonnes', J, note=note)
    ED = 'EDGAR'
    for code, title, what in (('CH4.AG', 'Methane from farming', 'methane emissions from farming'), ('CH4.WA', 'Methane from waste', 'methane emissions from landfills and sewage'),
                              ('CH4.FE', 'Methane leaks from fossil fuels', 'methane leaks from coal, oil and gas'), ('N2O.IP', 'Nitrous oxide from industry', 'nitrous oxide emissions from industry')):
        w(f'EN.GHG.{code}.MT.CE.AR5', title, what, '{1} million tonnes', ED, note=note, **TOP)
    w('EN.GHG.CH4.ZG.AR5', 'Rise in methane since 1990', 'rise in methane emissions since 1990', '{0}%', ED, adj=BIG, **TOP)
    w('EN.GHG.CO2.LU.DF.MT.CE.AR5', 'CO₂ from clearing forests', 'CO₂ emissions from deforestation', '{1} million tonnes', 'Global Carbon Budget', **TOP)


def waste():
    MEI, note = 'Meijer et al.', dict(max_missing=12)
    o('plastic-waste-emitted-to-the-ocean', 'Plastic released into the ocean', 'amount of plastic washed into the ocean in a year', '{h} tonnes', MEI, **TOP, **note)
    o('per-capita-ocean-plastic-waste', 'Ocean plastic per person', 'amount of plastic washed into the ocean per person in a year', '{2} kg', MEI, **TOP, **note)
    o('plastic-waste-mismanaged', 'Badly managed plastic waste', 'amount of plastic waste littered or badly dumped in a year', '{h} tonnes', MEI, **TOP, **note)
    o('mismanaged-plastic-waste-per-capita', 'Badly managed plastic waste per person', 'amount of plastic waste littered or badly dumped per person in a year', '{1} kg', MEI, **TOP, **note)
    COT, total = 'Cottom et al.', owid('plastic-waste-generation')[2020].to_dict()
    o('plastic-waste-generation', 'Plastic waste', 'amount of plastic waste in a year', '{h} tonnes', COT)
    add('Plastic waste per person', 'amount of plastic waste per person in a year', ratio(total, population(), 1000), '{1} kg', f'{COT} via Our World in Data, 2020')
    o('share-waste-collected', 'Rubbish collection', 'share of household rubbish that is collected', '{1}%', COT, dirs='bottom')
    o('wastewater-safely-treated', 'Wastewater treatment', 'share of household wastewater that is safely treated', '{1}%', 'UN Habitat and WHO', since=2020, max_missing=14)


# ---------- Natural hazards ----------

def hazards():
    kw = dict(**TOP, **FULL)
    v = pd.read_csv(fetch('https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=1.0.0&request=GetFeature'
                          '&typeName=GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes&outputFormat=csv', 'gvp_holocene.csv'))
    hosts = {'France - claimed by Vanuatu': ['FR'], 'Burma (Myanmar)': ['MM'], 'Japan - administered by Russia': ['RU'], 'Undersea Features': [], 'Antarctica': []}
    v['c'] = v.Country.map(lambda n: hosts.get(n) if n in hosts else [code_of(n)] if code_of(n) else [code_of(x) for x in n.split('-')])
    v = v.explode('c')
    v = v[v.c.isin(NAMES)]
    GVP, fam = 'Smithsonian Global Volcanism Program, 2026', dict(note='Volcanoes in overseas territories are included.')
    add('Volcanoes', 'volcanoes that have erupted in the last 12,000 years or so', v.groupby('c').Volcano_Number.nunique().to_dict(), '{0} volcano(es)', GVP, adj=MOST, ties=4, **fam, **kw)
    for y in (1800, 1950):
        recent = v[pd.to_numeric(v.Last_Eruption_Year, errors='coerce') >= y]
        add(f'Volcanoes that have erupted since {y}', f'volcanoes that have erupted since {y}', recent.groupby('c').Volcano_Number.nunique().to_dict(), '{0} volcano(es)', GVP, adj=MOST, ties=4, **fam, **kw)
    add('Highest volcano', 'volcanoes that have erupted in the last 12,000 years or so', v.groupby('c').Elevation.max().to_dict(), '{0} m', GVP, **kw)

    path = CACHE / 'ngdc_earthquakes.json'
    if not path.exists():
        items, page = [], 1
        while True:
            r = requests.get(f'https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/earthquakes?minYear=1900&page={page}', timeout=60).json()
            items += r['items']
            if page >= r['totalPages']:
                break
            page += 1
        path.write_text(json.dumps(items), 'utf8')
    q = pd.DataFrame(json.loads(path.read_text('utf8')))
    extra = {'MYANMAR (BURMA)': 'MM', 'KERMADEC ISLANDS (NEW ZEALAND)': 'NZ', 'AZORES (PORTUGAL)': 'PT', 'MICRONESIA, FED. STATES OF': 'FM'}
    q['c'] = q.country.map(lambda n: extra.get(n) or code_of(n))
    q = q[q.c.notna()]
    NOAA = 'NOAA Significant Earthquake Database'
    add('Major earthquakes since 1900', 'earthquakes since 1900 that were deadly, damaging or at least magnitude 7.5', q.groupby('c').id.nunique().to_dict(), '{0} earthquakes', f'{NOAA}, 1900–2026', adj=MOST, ties=4, **kw)
    add('Major earthquakes since 2000', 'earthquakes since 2000 that were deadly, damaging or at least magnitude 7.5', q[q.year >= 2000].groupby('c').id.nunique().to_dict(), '{0} earthquakes', f'{NOAA}, 2000–2026',
        adj=MOST, ties=4, **kw)
    add('Earthquake deaths since 1900', 'deaths directly caused by earthquakes since 1900', q.groupby('c').deaths.sum().to_dict(), '{h}', f'{NOAA}, 1900–2026', adj=MOST, note='Deaths from tsunamis are not counted.', **kw)
    volcano = owid('deaths-from-volcanic-eruptions')
    volcano = volcano[[y for y in volcano.columns if y >= 1500]].sum(axis=1)
    add('Volcano deaths since 1500', 'deaths from volcanic eruptions since 1500', volcano.to_dict(), '{h}', 'NOAA via Our World in Data, 1500–2024', adj=MOST, scopes=('world',), **kw)

    WHO = 'WHO via Our World in Data, 2000–2021'
    add('Deaths from natural disasters', 'deaths from natural disasters from 2000 to 2021', owid('deaths-from-natural-disasters').sum(axis=1).to_dict(), '{h}', WHO, adj=MOST, **TOP)
    add('Death rate from natural disasters', 'yearly death rate from natural disasters from 2000 to 2021', owid('death-rate-from-natural-disasters').mean(axis=1).to_dict(), '{2} per 100,000', WHO, **TOP)
    moved = wb('VC.IDP.NWDS')
    years = [y for y in moved.columns if moved[y].notna().sum() > 20]
    total = moved[years].sum(axis=1)
    span = f'IDMC via World Bank, {min(years)}–{max(years)}'
    add('People displaced by disasters', 'number of times people had to flee floods, storms and other disasters', total.to_dict(), '{h}', span, **kw)
    add('Disaster displacement for the population', 'displacements by floods, storms and other disasters per 1,000 people', ratio(total.to_dict(), population(), 1000), '{0} per 1,000', span, adj=MOST, **kw)

    with zipfile.ZipFile(fetch('https://gain.nd.edu/assets/647440/ndgain_countryindex_2026.zip', 'ndgain_2026.zip')) as z:
        for part, title, what in (('vulnerability', 'Climate vulnerability', 'score (0–100) for vulnerability to climate change'),
                                  ('water', 'Climate risk to water supply', 'score (0–100) for climate risk to the water supply'),
                                  ('habitat', 'Climate risk to towns and homes', 'score (0–100) for climate risk to towns, homes and roads')):
            d = pd.read_csv(z.open(f'resources 2/vulnerability/{part}.csv'))
            d['c'] = d.ISO3.map(ISO3)
            d = d[d.c.notna()].set_index('c')
            f = d[[y for y in d.columns if y.isdigit()]].rename(columns=int)
            vals, when = latest(f)
            add(title, what, {c: 100 * x for c, x in vals.items()}, '{1}', f'ND-GAIN Index, {when}')


if __name__ == '__main__':
    for part in (climate, forests, land_cover, fires, wildlife, water, air, waste, hazards):
        part()
    build('nature', M)
