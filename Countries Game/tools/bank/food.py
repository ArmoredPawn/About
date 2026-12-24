"""Food topics: FAO crops, livestock, diets, prices and farming data, plus World Bank and Our World in Data."""
import json, zipfile
import pandas as pd
from kit import CACHE, Metric, NAMES, build, code_of, fetch, latest, owid, wb


def fao(code, since=2018):
    """One FAOSTAT dataset as a tidy frame: c (ISO2), item, name, el, element, year, unit, v."""
    pkl = CACHE / f'fao_{code}.pkl'
    if not pkl.exists():
        listing = json.loads(fetch('https://bulks-faostat.fao.org/production/datasets_E.json', 'fao_datasets.json').read_text('utf8'))
        url = next(d['FileLocation'] for d in listing['Datasets']['Dataset'] if d['DatasetCode'] == code)
        parts, codes = [], {}
        with zipfile.ZipFile(fetch(url, f'fao_{code}.zip')) as z:
            member = next(n for n in z.namelist() if n.endswith('(Normalized).csv'))
            use = ['Area', 'Item Code', 'Item', 'Element Code', 'Element', 'Year Code', 'Unit', 'Value', 'Months']
            for d in pd.read_csv(z.open(member), chunksize=400_000, encoding='utf-8-sig', dtype=str, usecols=lambda c: c in use):
                d = d[d['Year Code'].str[:4].astype(int) >= since]
                if 'Months' in d:
                    d = d[d['Months'] == 'Annual value'].drop(columns='Months')
                for a in d['Area'].unique():
                    # "China" is an aggregate that includes Taiwan, Hong Kong and Macao: use "China, mainland".
                    codes.setdefault(a, None if a == 'China' else code_of(a))
                d['Area'] = d['Area'].map(codes)
                d = d[d['Area'].notna()]
                d['Value'] = pd.to_numeric(d['Value'], errors='coerce')
                parts.append(d.dropna(subset='Value'))
        df = pd.concat(parts)[['Area', 'Item Code', 'Item', 'Element Code', 'Element', 'Year Code', 'Unit', 'Value']]
        df.columns = ['c', 'item', 'name', 'el', 'element', 'year', 'unit', 'v']
        for col in ('c', 'item', 'name', 'el', 'element', 'unit'):
            df[col] = df[col].astype('category')
        df['year'] = df['year'].str[:4].astype('int16')
        df.reset_index(drop=True).to_pickle(pkl)
    df = pd.read_pickle(pkl)
    # Older pickles kept Year Code as int (e.g. 20232025 for 3-year averages).
    if df['year'].max() > 2100:
        df = df.assign(year=df['year'].astype(str).str[-4:].astype('int16'))
    return df


def frame(df, item_name, element_name):
    sub = df[(df['name'] == item_name) & (df['element'] == element_name)]
    if sub.empty:
        raise KeyError(f'Missing FAO series: {item_name!r} / {element_name!r}')
    out = sub.pivot_table(index='c', columns='year', values='v', aggfunc='first', observed=True)
    out.columns = [int(y) for y in out.columns]
    return out


M = []
FAO = 'FAO'
MOST = ('Most', 'Fewest')
TONNES = '{h} t'
TONNES_HA = '{1} t/ha'


def add_fao(df, item, element, title, what, fmt, since=2019, src=FAO, **kw):
    try:
        vals, when = latest(frame(df, item, element), since=since)
    except KeyError:
        return
    if len(vals) < 18:
        return
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def add_wb(code, title, what, fmt, src='World Bank', since=2015, **kw):
    vals, when = latest(wb(code), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def add_owid(slug, title, what, fmt, src, col=None, since=2015, **kw):
    vals, when = latest(owid(slug, col), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src} via Our World in Data, {when}', **kw))


qcl = fao('QCL')
fbs = fao('FBS')
cahd = fao('CAHD')
rfn = fao('RFN')
rp = fao('RP')
rl = fao('RL')

# ---------- Major crops: production (tonnes) ----------
# Note: top-world versions of coffee, tea, rice, wheat, potatoes, apples, soybeans,
# tomatoes, cocoa, wine and cereals exist in hand-written food.js; different titles or
# regional scopes stay cleanly distinct via kit.taken_ids.
CROPS = [
    ('Maize (corn)', 'Maize production', 'maize harvested in a year', 'top'),
    ('Barley', 'Barley production', 'barley harvested in a year', 'top'),
    ('Oats', 'Oats production', 'oats harvested in a year', 'top'),
    ('Rye', 'Rye production', 'rye harvested in a year', 'top'),
    ('Sorghum', 'Sorghum production', 'sorghum harvested in a year', 'top'),
    ('Millet', 'Millet production', 'millet harvested in a year', 'top'),
    ('Sugar cane', 'Sugar cane production', 'sugar cane harvested in a year', 'top'),
    ('Sugar beet', 'Sugar beet production', 'sugar beet harvested in a year', 'top'),
    ('Raw cane or beet sugar (centrifugal only)', 'Sugar production', 'raw sugar produced in a year', 'top'),
    ('Cassava, fresh', 'Cassava production', 'cassava harvested in a year', 'top'),
    ('Sweet potatoes', 'Sweet potato production', 'sweet potatoes harvested in a year', 'top'),
    ('Yams', 'Yam production', 'yams harvested in a year', 'top'),
    ('Bananas', 'Banana production', 'bananas harvested in a year', 'top'),
    ('Plantains and cooking bananas', 'Plantain production', 'plantains harvested in a year', 'top'),
    ('Oranges', 'Orange production', 'oranges harvested in a year', 'top'),
    ('Tangerines, mandarins, clementines', 'Mandarin production', 'tangerines and mandarins harvested in a year', 'top'),
    ('Lemons and limes', 'Lemon and lime production', 'lemons and limes harvested in a year', 'top'),
    ('Pomelos and grapefruits', 'Grapefruit production', 'grapefruits and pomelos harvested in a year', 'top'),
    ('Grapes', 'Grape production', 'grapes harvested in a year', 'top'),
    ('Mangoes, guavas and mangosteens', 'Mango production', 'mangoes, guavas and mangosteens harvested in a year', 'top'),
    ('Pineapples', 'Pineapple production', 'pineapples harvested in a year', 'top'),
    ('Avocados', 'Avocado production', 'avocados harvested in a year', 'top'),
    ('Watermelons', 'Watermelon production', 'watermelons harvested in a year', 'top'),
    ('Cantaloupes and other melons', 'Melon production', 'melons harvested in a year', 'top'),
    ('Strawberries', 'Strawberry production', 'strawberries harvested in a year', 'top'),
    ('Peaches and nectarines', 'Peach production', 'peaches and nectarines harvested in a year', 'top'),
    ('Pears', 'Pear production', 'pears harvested in a year', 'top'),
    ('Plums and sloes', 'Plum production', 'plums harvested in a year', 'top'),
    ('Cherries', 'Cherry production', 'cherries harvested in a year', 'top'),
    ('Apricots', 'Apricot production', 'apricots harvested in a year', 'top'),
    ('Dates', 'Date production', 'dates harvested in a year', 'top'),
    ('Figs', 'Fig production', 'figs harvested in a year', 'top'),
    ('Papayas', 'Papaya production', 'papayas harvested in a year', 'top'),
    ('Kiwi fruit', 'Kiwifruit production', 'kiwifruit harvested in a year', 'top'),
    ('Olives', 'Olive production', 'olives harvested in a year', 'top'),
    ('Coconuts, in shell', 'Coconut production', 'coconuts harvested in a year', 'top'),
    ('Palm oil', 'Palm oil production', 'palm oil produced in a year', 'top'),
    ('Olive oil', 'Olive oil production', 'olive oil produced in a year', 'top'),
    ('Sunflower seed', 'Sunflower seed production', 'sunflower seeds harvested in a year', 'top'),
    ('Sunflower-seed oil, crude', 'Sunflower oil production', 'sunflower oil produced in a year', 'top'),
    ('Rape or colza seed', 'Rapeseed production', 'rapeseed harvested in a year', 'top'),
    ('Soya bean oil', 'Soybean oil production', 'soybean oil produced in a year', 'top'),
    ('Groundnuts, excluding shelled', 'Peanut production', 'peanuts harvested in a year', 'top'),
    ('Sesame seed', 'Sesame seed production', 'sesame seeds harvested in a year', 'top'),
    ('Almonds, in shell', 'Almond production', 'almonds harvested in a year', 'top'),
    ('Walnuts, in shell', 'Walnut production', 'walnuts harvested in a year', 'top'),
    ('Cashew nuts, in shell', 'Cashew production', 'cashew nuts harvested in a year', 'top'),
    ('Pistachios, in shell', 'Pistachio production', 'pistachios harvested in a year', 'top'),
    ('Hazelnuts, in shell', 'Hazelnut production', 'hazelnuts harvested in a year', 'top'),
    ('Onions and shallots, dry (excluding dehydrated)', 'Onion production', 'dry onions and shallots harvested in a year', 'top'),
    ('Green garlic', 'Garlic production', 'garlic harvested in a year', 'top'),
    ('Carrots and turnips', 'Carrot and turnip production', 'carrots and turnips harvested in a year', 'top'),
    ('Cabbages', 'Cabbage production', 'cabbages harvested in a year', 'top'),
    ('Cauliflowers and broccoli', 'Broccoli and cauliflower production', 'cauliflowers and broccoli harvested in a year', 'top'),
    ('Cucumbers and gherkins', 'Cucumber production', 'cucumbers and gherkins harvested in a year', 'top'),
    ('Eggplants (aubergines)', 'Eggplant production', 'eggplants harvested in a year', 'top'),
    ('Lettuce and chicory', 'Lettuce production', 'lettuce and chicory harvested in a year', 'top'),
    ('Chillies and peppers, green (Capsicum spp. and Pimenta spp.)', 'Chilli and pepper production', 'green chillies and peppers harvested in a year', 'top'),
    ('Pumpkins, squash and gourds', 'Pumpkin and squash production', 'pumpkins, squash and gourds harvested in a year', 'top'),
    ('Spinach', 'Spinach production', 'spinach harvested in a year', 'top'),
    ('Asparagus', 'Asparagus production', 'asparagus harvested in a year', 'top'),
    ('Artichokes', 'Artichoke production', 'artichokes harvested in a year', 'top'),
    ('Mushrooms and truffles', 'Mushroom production', 'mushrooms and truffles produced in a year', 'top'),
    ('Beans, dry', 'Dry bean production', 'dry beans harvested in a year', 'top'),
    ('Chick peas, dry', 'Chickpea production', 'chickpeas harvested in a year', 'top'),
    ('Lentils, dry', 'Lentil production', 'lentils harvested in a year', 'top'),
    ('Peas, dry', 'Dry pea production', 'dry peas harvested in a year', 'top'),
    ('Vanilla, raw', 'Vanilla production', 'vanilla harvested in a year', 'top'),
    ('Ginger, raw', 'Ginger production', 'ginger harvested in a year', 'top'),
    ('Pepper (Piper spp.), raw', 'Black pepper production', 'peppercorns harvested in a year', 'top'),
    ('Natural rubber in primary forms', 'Natural rubber production', 'natural rubber produced in a year', 'top'),
    ('Cotton lint, ginned', 'Cotton production', 'cotton lint produced in a year', 'top'),
    ('Unmanufactured tobacco', 'Tobacco leaf production', 'raw tobacco harvested in a year', 'top'),
    ('Hops', 'Hops production', 'hops harvested in a year', 'top'),
    ('Wheat', 'Wheat harvest', 'wheat harvested in a year', 'top'),
    ('Rice', 'Rice harvest', 'paddy rice harvested in a year', 'top'),
    ('Potatoes', 'Potato harvest', 'potatoes harvested in a year', 'top'),
    ('Apples', 'Apple harvest', 'apples harvested in a year', 'top'),
    ('Soya beans', 'Soybean harvest', 'soybeans harvested in a year', 'top'),
    ('Tomatoes', 'Tomato harvest', 'tomatoes harvested in a year', 'top'),
    ('Coffee, green', 'Coffee harvest', 'green coffee beans harvested in a year', 'top'),
    ('Cocoa beans', 'Cocoa harvest', 'cocoa beans harvested in a year', 'top'),
    ('Tea leaves', 'Tea leaf harvest', 'tea leaves harvested in a year', 'top'),
    ('Fruit Primary', 'Total fruit production', 'fruit harvested in a year', 'top'),
    ('Vegetables Primary', 'Total vegetable production', 'vegetables harvested in a year', 'top'),
    ('Pulses, Total', 'Pulse production', 'pulses (beans, peas and lentils) harvested in a year', 'top'),
    ('Treenuts, Total', 'Tree nut production', 'tree nuts harvested in a year', 'top'),
    ('Citrus Fruit, Total', 'Citrus fruit production', 'citrus fruit harvested in a year', 'top'),
    ('Roots and Tubers, Total', 'Root and tuber production', 'roots and tubers harvested in a year', 'top'),
    ('Natural honey', 'Honey production', 'natural honey produced in a year', 'top'),
    ('Beer of barley, malted', 'Beer production', 'barley beer brewed in a year', 'top'),
]

for item, title, what, d in CROPS:
    add_fao(qcl, item, 'Production', title, what, TONNES, adj=MOST, dirs=d, missing_note=False)

# ---------- Livestock numbers, meat, dairy and eggs ----------
ANIMALS = [
    ('Cattle', 'Cattle population', 'cattle kept on farms', 'top'),
    ('Swine / pigs', 'Pig population', 'pigs kept on farms', 'top'),
    ('Sheep', 'Sheep population', 'sheep kept on farms', 'top'),
    ('Goats', 'Goat population', 'goats kept on farms', 'top'),
    ('Chickens', 'Chicken population', 'chickens kept on farms', 'top'),
    ('Ducks', 'Duck population', 'ducks kept on farms', 'top'),
    ('Turkeys', 'Turkey population', 'turkeys kept on farms', 'top'),
    ('Buffalo', 'Water buffalo population', 'water buffalo kept on farms', 'top'),
    ('Horses', 'Horse population', 'horses kept on farms', 'top'),
    ('Camels', 'Camel population', 'camels kept on farms', 'top'),
    ('Asses', 'Donkey population', 'donkeys kept on farms', 'top'),
    ('Bees', 'Beehives', 'managed beehives', 'top'),
]
for item, title, what, d in ANIMALS:
    # FAO reports Chickens/Ducks/Turkeys in 1000 head; handle unit cleanly.
    sub = qcl[(qcl['name'] == item) & (qcl['element'] == 'Stocks')]
    if sub.empty:
        continue
    unit = str(sub['unit'].iloc[0])
    mult = 1000 if '1000' in unit else 1
    p = sub.pivot_table(index='c', columns='year', values='v', aggfunc='first', observed=True) * mult
    p.columns = [int(y) for y in p.columns]
    vals, when = latest(p, since=2019)
    fmt = '{h} hives' if item == 'Bees' else '{h}'
    M.append(Metric(title, what, vals, fmt, f'{FAO}, {when}', adj=MOST, dirs=d, missing_note=False))

ANIMAL_PROD = [
    ('Meat, Total', 'Total meat production', 'meat produced in a year'),
    ('Meat of cattle with the bone, fresh or chilled', 'Beef production', 'beef produced in a year'),
    ('Meat of pig with the bone, fresh or chilled', 'Pork production', 'pork produced in a year'),
    ('Meat of chickens, fresh or chilled', 'Chicken meat production', 'chicken meat produced in a year'),
    ('Meat of sheep, fresh or chilled', 'Lamb and mutton production', 'sheep meat produced in a year'),
    ('Meat of goat, fresh or chilled', 'Goat meat production', 'goat meat produced in a year'),
    ('Meat of turkeys, fresh or chilled', 'Turkey meat production', 'turkey meat produced in a year'),
    ('Meat of ducks, fresh or chilled', 'Duck meat production', 'duck meat produced in a year'),
    ('Milk, Total', 'Milk production', 'milk produced in a year'),
    ('Raw milk of cattle', 'Cow milk production', 'cow milk produced in a year'),
    ('Raw milk of goats', 'Goat milk production', 'goat milk produced in a year'),
    ('Raw milk of sheep', 'Sheep milk production', 'sheep milk produced in a year'),
    ('Raw milk of buffalo', 'Buffalo milk production', 'buffalo milk produced in a year'),
    ('Cheese (All Kinds)', 'Cheese production', 'cheese produced in a year'),
    ('Butter and Ghee', 'Butter and ghee production', 'butter and ghee produced in a year'),
    ('Hen eggs in shell, fresh', 'Egg production', 'hen eggs produced in a year'),
]
for item, title, what in ANIMAL_PROD:
    add_fao(qcl, item, 'Production', title, what, TONNES, adj=MOST, dirs='top', missing_note=False)

# ---------- Crop yields (tonnes per hectare) ----------
YIELDS = [
    ('Wheat', 'Wheat yields', 'wheat yield per hectare'),
    ('Rice', 'Rice yields', 'paddy rice yield per hectare'),
    ('Maize (corn)', 'Maize yields', 'maize yield per hectare'),
    ('Potatoes', 'Potato yields', 'potato yield per hectare'),
    ('Barley', 'Barley yields', 'barley yield per hectare'),
    ('Soya beans', 'Soybean yields', 'soybean yield per hectare'),
    ('Tomatoes', 'Tomato yields', 'tomato yield per hectare'),
    ('Sugar cane', 'Sugar cane yields', 'sugar cane yield per hectare'),
    ('Cassava, fresh', 'Cassava yields', 'cassava yield per hectare'),
    ('Grapes', 'Grape yields', 'grape yield per hectare'),
    ('Apples', 'Apple yields', 'apple yield per hectare'),
    ('Bananas', 'Banana yields', 'banana yield per hectare'),
    ('Oranges', 'Orange yields', 'orange yield per hectare'),
    ('Coffee, green', 'Coffee yields', 'coffee yield per hectare'),
    ('Cocoa beans', 'Cocoa yields', 'cocoa yield per hectare'),
]
for item, title, what in YIELDS:
    try:
        sub = qcl[(qcl['name'] == item) & (qcl['element'] == 'Yield')]
        if sub.empty:
            continue
        unit = str(sub['unit'].iloc[0]).lower()
        # FAOSTAT QCL Yield is usually kg/ha or 100 g/ha; convert to tonnes/ha.
        div = 1000.0 if 'kg' in unit else (10000.0 if '100 g' in unit else 1.0)
        p = sub.pivot_table(index='c', columns='year', values='v', aggfunc='first', observed=True) / div
        p.columns = [int(y) for y in p.columns]
        # Require at least 10,000 ha harvested in latest year to avoid tiny-plot outliers.
        area = frame(qcl, item, 'Area harvested')
        av, _ = latest(area, since=2019)
        yv, when = latest(p, since=2019)
        yv = {c: v for c, v in yv.items() if av.get(c, 0) >= 10000}
        if len(yv) >= 20:
            M.append(Metric(title, what, yv, TONNES_HA, f'{FAO}, {when}', note='Countries with at least 10,000 ha harvested.', dirs='top', missing_note=False))
    except KeyError:
        pass

# ---------- Diets: daily food supply per person (FAO Food Balance Sheets) ----------
KCAL = '{0} kcal/day'
GRAMS = '{1} g/day'
KG_YR = '{1} kg/year'

DIET_KCAL = [
    ('Grand Total', 'Daily calorie supply', 'average daily calories supplied per person', 'both'),
    ('Animal Products', 'Calories from animal foods', 'daily calories per person from animal products', 'both'),
    ('Vegetal Products', 'Calories from plant foods', 'daily calories per person from plant products', 'both'),
    ('Cereals - Excluding Beer', 'Calories from cereals', 'daily calories per person from grains and cereals', 'both'),
    ('Rice and products', 'Calories from rice', 'daily calories per person from rice', 'top'),
    ('Wheat and products', 'Calories from wheat', 'daily calories per person from wheat', 'both'),
    ('Maize and products', 'Calories from maize', 'daily calories per person from maize', 'top'),
    ('Potatoes and products', 'Calories from potatoes', 'daily calories per person from potatoes', 'top'),
    ('Cassava and products', 'Calories from cassava', 'daily calories per person from cassava', 'top'),
    ('Starchy Roots', 'Calories from roots and tubers', 'daily calories per person from starchy roots', 'both'),
    ('Sugar & Sweeteners', 'Calories from sugar', 'daily calories per person from sugar and sweeteners', 'both'),
    ('Meat', 'Calories from meat', 'daily calories per person from meat', 'both'),
    ('Milk - Excluding Butter', 'Calories from milk and dairy', 'daily calories per person from milk and dairy', 'both'),
    ('Eggs', 'Calories from eggs', 'daily calories per person from eggs', 'top'),
    ('Fish, Seafood', 'Calories from seafood', 'daily calories per person from fish and seafood', 'top'),
    ('Vegetable Oils', 'Calories from vegetable oils', 'daily calories per person from vegetable oils', 'both'),
    ('Olive Oil', 'Calories from olive oil', 'daily calories per person from olive oil', 'top'),
    ('Palm Oil', 'Calories from palm oil', 'daily calories per person from palm oil', 'top'),
    ('Fruits - Excluding Wine', 'Calories from fruit', 'daily calories per person from fruit', 'both'),
    ('Vegetables', 'Calories from vegetables', 'daily calories per person from vegetables', 'both'),
    ('Pulses', 'Calories from pulses', 'daily calories per person from beans, peas and lentils', 'top'),
    ('Nuts and products', 'Calories from nuts', 'daily calories per person from nuts', 'top'),
    ('Alcoholic Beverages', 'Calories from alcohol', 'daily calories per person from alcoholic drinks', 'top'),
    ('Beer', 'Calories from beer', 'daily calories per person from beer', 'top'),
    ('Wine', 'Calories from wine', 'daily calories per person from wine', 'top'),
]
for item, title, what, d in DIET_KCAL:
    try:
        vals, when = latest(frame(fbs, item, 'Food supply (kcal/capita/day)'), since=2019)
        if d == 'top':
            vals = {c: v for c, v in vals.items() if v >= 0}
        M.append(Metric(title, what, vals, KCAL, f'{FAO}, {when}', dirs=d, max_missing=12))
    except KeyError:
        pass

for item, title, what in [
    ('Grand Total', 'Daily protein supply', 'average daily protein supplied per person'),
    ('Animal Products', 'Animal protein supply', 'daily animal protein supplied per person'),
    ('Vegetal Products', 'Plant protein supply', 'daily plant protein supplied per person'),
    ('Meat', 'Protein from meat', 'daily protein supplied per person from meat'),
    ('Fish, Seafood', 'Protein from seafood', 'daily protein supplied per person from fish and seafood'),
    ('Milk - Excluding Butter', 'Protein from dairy', 'daily protein supplied per person from milk and dairy'),
]:
    add_fao(fbs, item, 'Protein supply quantity (g/capita/day)', title, what, GRAMS, max_missing=12)

for item, title, what in [
    ('Grand Total', 'Daily fat supply', 'average daily fat supplied per person'),
    ('Animal Products', 'Animal fat supply', 'daily animal fat supplied per person'),
    ('Vegetable Oils', 'Fat from vegetable oils', 'daily fat supplied per person from vegetable oils'),
]:
    add_fao(fbs, item, 'Fat supply quantity (g/capita/day)', title, what, GRAMS, max_missing=12)

# Per-person food supply in kg/year (convert from element if present).
for item, title, what in [
    ('Meat', 'Meat supply per person', 'meat supplied per person in a year'),
    ('Bovine Meat', 'Beef supply per person', 'beef supplied per person in a year'),
    ('Pigmeat', 'Pork supply per person', 'pork supplied per person in a year'),
    ('Poultry Meat', 'Poultry supply per person', 'poultry meat supplied per person in a year'),
    ('Mutton & Goat Meat', 'Lamb and goat supply per person', 'sheep and goat meat supplied per person in a year'),
    ('Fish, Seafood', 'Seafood supply per person', 'fish and seafood supplied per person in a year'),
    ('Milk - Excluding Butter', 'Milk supply per person', 'milk supplied per person in a year'),
    ('Eggs', 'Egg supply per person', 'eggs supplied per person in a year'),
    ('Rice and products', 'Rice supply per person', 'rice supplied per person in a year'),
    ('Wheat and products', 'Wheat supply per person', 'wheat supplied per person in a year'),
    ('Potatoes and products', 'Potato supply per person', 'potatoes supplied per person in a year'),
    ('Bananas', 'Banana supply per person', 'bananas supplied per person in a year'),
    ('Apples and products', 'Apple supply per person', 'apples supplied per person in a year'),
    ('Oranges, Mandarines', 'Citrus supply per person', 'oranges and mandarins supplied per person in a year'),
    ('Tomatoes and products', 'Tomato supply per person', 'tomatoes supplied per person in a year'),
    ('Coffee and products', 'Coffee supply per person', 'coffee supplied per person in a year'),
    ('Tea (including mate)', 'Tea supply per person', 'tea supplied per person in a year'),
    ('Cocoa Beans and products', 'Cocoa supply per person', 'cocoa products supplied per person in a year'),
    ('Sugar (Raw Equivalent)', 'Sugar supply per person', 'sugar supplied per person in a year'),
    ('Beer', 'Beer supply per person', 'beer supplied per person in a year'),
    ('Wine', 'Wine supply per person', 'wine supplied per person in a year'),
    ('Pulses', 'Pulse supply per person', 'beans, peas and lentils supplied per person in a year'),
    ('Fruits - Excluding Wine', 'Fruit supply per person', 'fruit supplied per person in a year'),
    ('Vegetables', 'Vegetable supply per person', 'vegetables supplied per person in a year'),
]:
    try:
        vals, when = latest(frame(fbs, item, 'Food supply quantity (kg/capita/yr)'), since=2019)
        M.append(Metric(title, what, vals, KG_YR, f'{FAO}, {when}', dirs='both', max_missing=12))
    except KeyError:
        pass

# ---------- Cost of a healthy diet (FAO CAHD) ----------
for item, title, what, fmt, d in [
    ('Cost of a healthy diet (PPP dollar per person per day)', 'Cost of a healthy diet', 'daily cost of a healthy diet per person (PPP dollars)', '${2}/day', 'both'),
    ('Prevalence of unaffordability (PUA), percent', 'Cannot afford a healthy diet', 'share of people unable to afford a healthy diet', '{1}%', 'top'),
    ('Number of people unable to afford a healthy diet (NUA), million', 'People unable to afford a healthy diet', 'number of people unable to afford a healthy diet', '{1} million', 'top'),
]:
    try:
        vals, when = latest(frame(cahd, item, 'Value'), since=2019)
        M.append(Metric(title, what, vals, fmt, f'{FAO}, {when}', dirs=d, max_missing=12))
    except KeyError:
        pass

# ---------- Farming inputs and land use ----------
for item, title, what in [
    ('Nutrient nitrogen N (total)', 'Nitrogen fertiliser use', 'nitrogen fertiliser used on cropland per hectare'),
    ('Nutrient phosphate P2O5 (total)', 'Phosphate fertiliser use', 'phosphate fertiliser used on cropland per hectare'),
    ('Nutrient potash K2O (total)', 'Potash fertiliser use', 'potash fertiliser used on cropland per hectare'),
]:
    add_fao(rfn, item, 'Use per area of cropland', title, what, '{1} kg/ha', max_missing=10)

for item, title, what in [
    ('Nutrient nitrogen N (total)', 'Total nitrogen fertiliser', 'nitrogen fertiliser used in a year'),
]:
    add_fao(rfn, item, 'Agricultural Use', title, what, TONNES, adj=MOST, dirs='top', max_missing=10)

for item, title, what in [
    ('Pesticides (total)', 'Pesticide use per hectare', 'pesticides applied per hectare of cropland'),
    ('Herbicides', 'Herbicide use per hectare', 'herbicides applied per hectare of cropland'),
    ('Insecticides', 'Insecticide use per hectare', 'insecticides applied per hectare of cropland'),
    ('Fungicides and Bactericides', 'Fungicide use per hectare', 'fungicides applied per hectare of cropland'),
]:
    add_fao(rp, item, 'Use per area of cropland', title, what, '{2} kg/ha', max_missing=12)

for item, el, title, what, fmt in [
    ('Agriculture area under organic agric.', 'Share in Agricultural land', 'Organic farming share', 'share of farmland farmed organically', '{2}%'),
    ('Agriculture area under organic agric.', 'Area', 'Organic farmland', 'area of farmland farmed organically', '{h} km²'),
    ('Cropland area actually irrigated', 'Share in Cropland', 'Irrigated cropland share', 'share of cropland that is irrigated', '{1}%'),
    ('Permanent meadows and pastures', 'Share in Agricultural land', 'Pasture share of farmland', 'share of agricultural land used as pasture', '{1}%'),
]:
    try:
        f = frame(rl, item, el)
        if el == 'Area':
            f = f * 10  # 1000 ha -> km²
        vals, when = latest(f, since=2018)
        M.append(Metric(title, what, vals, fmt, f'{FAO}, {when}', dirs='top' if el == 'Area' else 'both', max_missing=12))
    except KeyError:
        pass

# ---------- World Bank agriculture and fisheries ----------
add_wb('AG.LND.AGRI.ZS', 'Agricultural land share', 'share of land area used for farming', '{1}%', 'FAO via World Bank')
add_wb('AG.LND.ARBL.ZS', 'Arable land share', 'share of land area used for crops', '{1}%', 'FAO via World Bank')
add_wb('AG.LND.CROP.ZS', 'Permanent cropland share', 'share of land area in orchards, vineyards and other permanent crops', '{2}%', 'FAO via World Bank')
add_wb('AG.LND.ARBL.HA.PC', 'Arable land per person', 'hectares of arable land per person', '{2} ha', 'FAO via World Bank')
add_wb('AG.PRD.CROP.XD', 'Crop production index', 'change in total crop production compared to 2014–2016 (100)', '{1}', 'FAO via World Bank')
add_wb('AG.PRD.LVSK.XD', 'Livestock production index', 'change in total livestock output compared to 2014–2016 (100)', '{1}', 'FAO via World Bank')
add_wb('AG.YLD.CREL.KG', 'Cereal yields', 'cereal grain harvested per hectare', '{0} kg/ha', 'FAO via World Bank')
add_wb('ER.FSH.CAPT.MT', 'Wild fish catch', 'fish and seafood caught in the wild in a year', TONNES, 'FAO via World Bank', adj=MOST, dirs='top')
add_wb('ER.FSH.AQUA.MT', 'Fish farming output', 'fish, shellfish and seaweed farmed in a year', TONNES, 'FAO via World Bank', adj=MOST, dirs='top')
add_wb('ER.FSH.PROD.MT', 'Total fisheries output', 'total wild and farmed fish and seafood produced in a year', TONNES, 'FAO via World Bank', adj=MOST, dirs='top')
add_wb('NV.AGR.TOTL.ZS', 'Farming share of GDP', 'share of GDP from agriculture, forestry and fishing', '{1}%', 'World Bank')
add_wb('SL.AGR.EMPL.ZS', 'Workers in farming', 'share of workers employed in agriculture', '{1}%', 'ILO via World Bank')
add_wb('SN.ITK.MSFI.ZS', 'Food insecurity', 'share of people facing moderate or severe food insecurity', '{1}%', 'FAO via World Bank', dirs='top', max_missing=20)
add_wb('TM.VAL.FOOD.ZS.UN', 'Food share of imports', 'share of merchandise imports that are food', '{1}%', 'UN Comtrade via World Bank')
add_wb('TX.VAL.FOOD.ZS.UN', 'Food share of exports', 'share of merchandise exports that are food', '{1}%', 'UN Comtrade via World Bank')

# ---------- Our World in Data food spending ----------
add_owid('share-of-consumer-expenditure-spent-on-food', 'Household spending on food', 'share of household spending that goes on food', '{1}%', 'USDA', max_missing=20)
add_owid('food-expenditure-per-person-per-year', 'Food spending per person', 'average yearly spending on food per person (US dollars)', '${h}', 'USDA', max_missing=20)


if __name__ == '__main__':
    build('food', M)
