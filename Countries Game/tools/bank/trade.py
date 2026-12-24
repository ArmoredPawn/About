"""Trade topics: CEPII BACI bilateral merchandise trade, World Bank trade/services/logistics, and FAO forestry."""
import io, zipfile
import pandas as pd
from kit import CACHE, ISO3, Metric, build, code_of, latest, wb

M = []
MOST = ('Most', 'Fewest')
PCT = '{1}%'
USD = '${h}'
BACI_SRC = 'CEPII BACI, 2024'


def load_baci_2024():
    """Aggregate BACI HS22 2024 trade values (in USD thousands) by exporter/importer and HS2/HS4/HS6."""
    pkl = CACHE / 'baci_2024_agg.pkl'
    if pkl.exists():
        return pd.read_pickle(pkl)
    with zipfile.ZipFile(CACHE / 'baci_HS22_V202601.zip') as z:
        cc = pd.read_csv(z.open('country_codes_V202601.csv'))
        cmap = {}
        for _, r in cc.iterrows():
            iso3 = str(r['country_iso3'])
            c = ISO3.get(iso3)
            if not c and pd.notna(r['country_name']):
                c = code_of(r['country_name'])
            if c:
                cmap[int(r['country_code'])] = c
        # Stream 366 MB CSV into compact totals.
        exp_tot, imp_tot = {}, {}
        exp_p, imp_p = {}, {}
        hs2_exp, hs2_imp = {}, {}
        hs4_exp, hs4_imp = {}, {}
        hs6_exp, hs6_imp = {}, {}
        for chunk in pd.read_csv(
            z.open('BACI_HS22_Y2024_V202601.csv'),
            usecols=['i', 'j', 'k', 'v'],
            dtype={'i': 'int32', 'j': 'int32', 'k': 'int32', 'v': 'float64'},
            chunksize=1_000_000,
        ):
            chunk['ie'] = chunk['i'].map(cmap)
            chunk['im'] = chunk['j'].map(cmap)
            c = chunk.dropna(subset=['ie', 'im'])
            c = c.assign(k=c['k'].astype(str).str.zfill(6))
            c = c.assign(h2=c['k'].str[:2], h4=c['k'].str[:4])

            for k, v in c.groupby('ie')['v'].sum().items():
                exp_tot[k] = exp_tot.get(k, 0.0) + v
            for k, v in c.groupby('im')['v'].sum().items():
                imp_tot[k] = imp_tot.get(k, 0.0) + v
            for k, v in c.groupby(['ie', 'h2'])['v'].sum().items():
                hs2_exp[k] = hs2_exp.get(k, 0.0) + v
            for k, v in c.groupby(['im', 'h2'])['v'].sum().items():
                hs2_imp[k] = hs2_imp.get(k, 0.0) + v
            for k, v in c.groupby(['ie', 'h4'])['v'].sum().items():
                hs4_exp[k] = hs4_exp.get(k, 0.0) + v
            for k, v in c.groupby(['im', 'h4'])['v'].sum().items():
                hs4_imp[k] = hs4_imp.get(k, 0.0) + v
            # Keep partner counts per country (sets of partners with >= $100k trade).
            for (ie, im), v in c.groupby(['ie', 'im'])['v'].sum().items():
                if v >= 100:
                    exp_p.setdefault(ie, set()).add(im)
                    imp_p.setdefault(im, set()).add(ie)
        data = {
            'exp_tot': {k: v * 1000 for k, v in exp_tot.items()},
            'imp_tot': {k: v * 1000 for k, v in imp_tot.items()},
            'exp_partners': {k: len(s) for k, s in exp_p.items()},
            'imp_partners': {k: len(s) for k, s in imp_p.items()},
            'hs2_exp': {k: v * 1000 for k, v in hs2_exp.items()},
            'hs2_imp': {k: v * 1000 for k, v in hs2_imp.items()},
            'hs4_exp': {k: v * 1000 for k, v in hs4_exp.items()},
            'hs4_imp': {k: v * 1000 for k, v in hs4_imp.items()},
        }
        pd.to_pickle(data, pkl)
        return data


baci = load_baci_2024()
exp_tot = baci['exp_tot']
imp_tot = baci['imp_tot']


def by_hs(table, code):
    return {c: v for (c, h), v in table.items() if h == code and v > 0}


def add_baci(table, code, title, what, d='top', **kw):
    vals = by_hs(table, code)
    if len(vals) >= 18:
        M.append(Metric(title, what, vals, USD, BACI_SRC, dirs=d, missing_note=False, **kw))


# ---------- BACI overall goods trade ----------
M.append(Metric('Goods exports', 'value of merchandise exported in a year', exp_tot, USD, BACI_SRC, dirs='both', max_missing=10))
M.append(Metric('Goods imports', 'value of merchandise imported in a year', imp_tot, USD, BACI_SRC, dirs='both', max_missing=10))
balance = {c: exp_tot[c] - imp_tot[c] for c in set(exp_tot) & set(imp_tot)}
M.append(Metric('Goods trade balance', 'goods trade balance (exports minus imports) in a year', balance, USD, BACI_SRC, dirs='both', max_missing=10))
M.append(Metric('Export destinations', 'countries buying at least $100,000 of goods', baci['exp_partners'], '{0}', BACI_SRC, adj=MOST, dirs='both', max_missing=10))
M.append(Metric('Import suppliers', 'countries supplying at least $100,000 of goods', baci['imp_partners'], '{0}', BACI_SRC, adj=MOST, dirs='both', max_missing=10))

# ---------- BACI HS2 chapter exports ----------
HS2_EXP = [
    ('02', 'Meat exports', 'value of meat exported in a year'),
    ('03', 'Seafood exports', 'value of fish and seafood exported in a year'),
    ('04', 'Dairy and egg exports', 'value of dairy products, eggs and honey exported in a year'),
    ('06', 'Cut flower and plant exports', 'value of live plants and cut flowers exported in a year'),
    ('07', 'Vegetable exports', 'value of vegetables exported in a year'),
    ('08', 'Fruit and nut exports', 'value of fruit and nuts exported in a year'),
    ('09', 'Coffee, tea and spice exports', 'value of coffee, tea and spices exported in a year'),
    ('10', 'Grain exports', 'value of cereals exported in a year'),
    ('12', 'Oilseed exports', 'value of oilseeds such as soybeans exported in a year'),
    ('15', 'Cooking oil and fat exports', 'value of animal and vegetable oils exported in a year'),
    ('17', 'Sugar exports', 'value of sugar and confectionery exported in a year'),
    ('18', 'Cocoa and chocolate exports', 'value of cocoa and chocolate exported in a year'),
    ('22', 'Beverage exports', 'value of drinks, wine, beer and spirits exported in a year'),
    ('24', 'Tobacco exports', 'value of tobacco products exported in a year'),
    ('26', 'Ore exports', 'value of metal ores exported in a year'),
    ('27', 'Fuel exports', 'value of oil, gas, coal and electricity exported in a year'),
    ('30', 'Pharmaceutical exports', 'value of medicines and vaccines exported in a year'),
    ('31', 'Fertiliser exports', 'value of fertilisers exported in a year'),
    ('33', 'Cosmetics and perfume exports', 'value of perfumes and cosmetics exported in a year'),
    ('39', 'Plastics exports', 'value of plastics and plastic goods exported in a year'),
    ('40', 'Rubber exports', 'value of rubber and tyres exported in a year'),
    ('42', 'Leather bag and luggage exports', 'value of handbags, luggage and leather goods exported in a year'),
    ('44', 'Wood and timber exports', 'value of wood and timber exported in a year'),
    ('48', 'Paper and cardboard exports', 'value of paper and cardboard exported in a year'),
    ('52', 'Cotton exports', 'value of cotton yarn, fabric and fibre exported in a year'),
    ('61', 'Knitted clothing exports', 'value of knitted clothes exported in a year'),
    ('62', 'Woven clothing exports', 'value of woven clothes exported in a year'),
    ('64', 'Footwear exports', 'value of shoes and boots exported in a year'),
    ('69', 'Ceramic exports', 'value of ceramics, tiles and pottery exported in a year'),
    ('70', 'Glass exports', 'value of glass and glassware exported in a year'),
    ('71', 'Gold, gem and jewellery exports', 'value of gold, gems and jewellery exported in a year'),
    ('72', 'Iron and steel exports', 'value of iron and steel exported in a year'),
    ('74', 'Copper exports', 'value of copper and copper goods exported in a year'),
    ('76', 'Aluminium exports', 'value of aluminium and aluminium goods exported in a year'),
    ('84', 'Machinery exports', 'value of machinery and computers exported in a year'),
    ('85', 'Electronics exports', 'value of electrical goods and electronics exported in a year'),
    ('86', 'Railway rolling stock exports', 'value of trains and railway equipment exported in a year'),
    ('87', 'Vehicle exports', 'value of cars, trucks and vehicle parts exported in a year'),
    ('88', 'Aircraft exports', 'value of aircraft, spacecraft and parts exported in a year'),
    ('89', 'Ship and boat exports', 'value of ships, boats and floating structures exported in a year'),
    ('90', 'Medical and optical gear exports', 'value of optical, measuring and medical instruments exported in a year'),
    ('91', 'Watch and clock exports', 'value of watches and clocks exported in a year'),
    ('92', 'Musical instrument exports', 'value of musical instruments exported in a year'),
    ('93', 'Arms and ammunition exports', 'value of firearms and ammunition exported in a year'),
    ('94', 'Furniture exports', 'value of furniture, bedding and lighting exported in a year'),
    ('95', 'Toy and sports gear exports', 'value of toys, games and sports gear exported in a year'),
    ('97', 'Art and antique exports', 'value of artwork, collectors’ items and antiques exported in a year'),
]
for code, title, what in HS2_EXP:
    add_baci(baci['hs2_exp'], code, title, what, d='top')

# ---------- BACI HS2 chapter imports ----------
HS2_IMP = [
    ('02', 'Meat imports', 'value of meat imported in a year'),
    ('03', 'Seafood imports', 'value of fish and seafood imported in a year'),
    ('04', 'Dairy and egg imports', 'value of dairy products and eggs imported in a year'),
    ('08', 'Fruit and nut imports', 'value of fruit and nuts imported in a year'),
    ('09', 'Coffee, tea and spice imports', 'value of coffee, tea and spices imported in a year'),
    ('10', 'Grain imports', 'value of cereals imported in a year'),
    ('18', 'Cocoa and chocolate imports', 'value of cocoa and chocolate imported in a year'),
    ('22', 'Beverage imports', 'value of drinks, wine, beer and spirits imported in a year'),
    ('26', 'Ore imports', 'value of metal ores imported in a year'),
    ('27', 'Fuel imports', 'value of oil, gas, coal and electricity imported in a year'),
    ('30', 'Pharmaceutical imports', 'value of medicines and vaccines imported in a year'),
    ('31', 'Fertiliser imports', 'value of fertilisers imported in a year'),
    ('33', 'Cosmetics and perfume imports', 'value of perfumes and cosmetics imported in a year'),
    ('61', 'Knitted clothing imports', 'value of knitted clothes imported in a year'),
    ('64', 'Footwear imports', 'value of shoes and boots imported in a year'),
    ('71', 'Gold, gem and jewellery imports', 'value of gold, gems and jewellery imported in a year'),
    ('72', 'Iron and steel imports', 'value of iron and steel imported in a year'),
    ('84', 'Machinery imports', 'value of machinery and computers imported in a year'),
    ('85', 'Electronics imports', 'value of electrical goods and electronics imported in a year'),
    ('87', 'Vehicle imports', 'value of cars, trucks and vehicle parts imported in a year'),
    ('88', 'Aircraft imports', 'value of aircraft, spacecraft and parts imported in a year'),
    ('90', 'Medical and optical gear imports', 'value of optical, measuring and medical instruments imported in a year'),
    ('91', 'Watch and clock imports', 'value of watches and clocks imported in a year'),
    ('94', 'Furniture imports', 'value of furniture, bedding and lighting imported in a year'),
    ('95', 'Toy and sports gear imports', 'value of toys, games and sports gear imported in a year'),
]
for code, title, what in HS2_IMP:
    add_baci(baci['hs2_imp'], code, title, what, d='top')

# ---------- BACI specific HS4 flagship products (exports) ----------
HS4_EXP = [
    ('0406', 'Cheese exports', 'value of cheese exported in a year'),
    ('0901', 'Coffee exports', 'value of coffee exported in a year'),
    ('0902', 'Tea exports', 'value of tea exported in a year'),
    ('1001', 'Wheat exports', 'value of wheat exported in a year'),
    ('1005', 'Maize exports', 'value of maize exported in a year'),
    ('1006', 'Rice exports', 'value of rice exported in a year'),
    ('1201', 'Soybean exports', 'value of soybeans exported in a year'),
    ('1509', 'Olive oil exports', 'value of olive oil exported in a year'),
    ('1511', 'Palm oil exports', 'value of palm oil exported in a year'),
    ('1806', 'Chocolate exports', 'value of chocolate exported in a year'),
    ('2204', 'Wine exports', 'value of wine exported in a year'),
    ('2203', 'Beer exports', 'value of beer exported in a year'),
    ('2208', 'Spirits exports', 'value of whisky, vodka and other spirits exported in a year'),
    ('2701', 'Coal exports', 'value of coal exported in a year'),
    ('2709', 'Crude oil exports', 'value of crude oil exported in a year'),
    ('2710', 'Refined fuel exports', 'value of petrol, diesel and refined oils exported in a year'),
    ('2711', 'Natural gas and LNG exports', 'value of natural gas and LNG exported in a year'),
    ('3004', 'Packaged medicine exports', 'value of packaged medicines exported in a year'),
    ('3303', 'Perfume exports', 'value of perfumes exported in a year'),
    ('4011', 'Tyre exports', 'value of new rubber tyres exported in a year'),
    ('7102', 'Diamond exports', 'value of diamonds exported in a year'),
    ('7108', 'Gold exports', 'value of unwrought gold exported in a year'),
    ('8471', 'Computer exports', 'value of computers and laptops exported in a year'),
    ('8507', 'Battery exports', 'value of electric batteries exported in a year'),
    ('8517', 'Phone and telecom gear exports', 'value of phones and telecom equipment exported in a year'),
    ('8541', 'Solar cell and diode exports', 'value of solar cells, LEDs and diodes exported in a year'),
    ('8542', 'Microchip exports', 'value of integrated circuits and microchips exported in a year'),
    ('8703', 'Passenger car exports', 'value of passenger cars exported in a year'),
    ('8704', 'Truck exports', 'value of delivery trucks and vans exported in a year'),
    ('8708', 'Car parts exports', 'value of motor vehicle parts exported in a year'),
    ('8711', 'Motorcycle exports', 'value of motorcycles exported in a year'),
    ('8712', 'Bicycle exports', 'value of bicycles exported in a year'),
    ('8802', 'Aeroplane exports', 'value of aeroplanes and helicopters exported in a year'),
    ('9101', 'Luxury watch exports', 'value of watches in precious metal exported in a year'),
    ('9102', 'Wristwatch exports', 'value of standard wristwatches exported in a year'),
    ('9503', 'Toy exports', 'value of toys, dolls and scale models exported in a year'),
]
for code, title, what in HS4_EXP:
    add_baci(baci['hs4_exp'], code, title, what, d='top')

# ---------- BACI specific HS4 imports ----------
for code, title, what in [
    ('2709', 'Crude oil imports', 'value of crude oil imported in a year'),
    ('2711', 'Natural gas and LNG imports', 'value of natural gas and LNG imported in a year'),
    ('2701', 'Coal imports', 'value of coal imported in a year'),
    ('8542', 'Microchip imports', 'value of integrated circuits and microchips imported in a year'),
    ('8703', 'Passenger car imports', 'value of passenger cars imported in a year'),
    ('7108', 'Gold imports', 'value of unwrought gold imported in a year'),
    ('8471', 'Computer imports', 'value of computers and laptops imported in a year'),
    ('8517', 'Phone and telecom gear imports', 'value of phones and telecom equipment imported in a year'),
    ('1001', 'Wheat imports', 'value of wheat imported in a year'),
    ('1201', 'Soybean imports', 'value of soybeans imported in a year'),
]:
    add_baci(baci['hs4_imp'], code, title, what, d='top')

# ---------- World Bank trade, services, logistics, shipping and tourism ----------
def add_wb(code, title, what, fmt, src='World Bank', since=2015, **kw):
    vals, when = latest(wb(code), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


add_wb('NE.TRD.GNFS.ZS', 'Trade openness', 'total exports plus imports as a share of GDP', PCT, max_missing=10)
add_wb('NE.EXP.GNFS.ZS', 'Exports as a share of GDP', 'exports of goods and services as a share of GDP', PCT, max_missing=10)
add_wb('NE.IMP.GNFS.ZS', 'Imports as a share of GDP', 'imports of goods and services as a share of GDP', PCT, max_missing=10)
add_wb('BX.GSR.NFSV.CD', 'Service exports', 'value of services exported in a year', USD, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('BM.GSR.NFSV.CD', 'Service imports', 'value of services imported in a year', USD, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('BX.GSR.CCIS.CD', 'ICT service exports', 'value of computer, software and telecom services exported', USD, 'IMF via World Bank', dirs='top', max_missing=12)
add_wb('BX.GSR.CCIS.ZS', 'Tech share of service exports', 'share of service exports from ICT and software', PCT, 'IMF via World Bank', dirs='top', max_missing=12)
add_wb('BX.GSR.TRVL.ZS', 'Travel share of service exports', 'share of service exports from tourism and travel', PCT, 'IMF via World Bank', dirs='both', max_missing=12)
add_wb('BX.GSR.TRAN.ZS', 'Transport share of service exports', 'share of service exports from shipping and transport', PCT, 'IMF via World Bank', dirs='top', max_missing=12)
add_wb('BX.GSR.INSF.ZS', 'Finance share of service exports', 'share of service exports from finance and insurance', PCT, 'IMF via World Bank', dirs='top', max_missing=14)
add_wb('BX.GSR.ROYL.CD', 'Intellectual property receipts', 'royalties and licence fees received from abroad', USD, 'IMF via World Bank', dirs='top', max_missing=16)
add_wb('BM.GSR.ROYL.CD', 'Intellectual property payments', 'royalties and licence fees paid abroad', USD, 'IMF via World Bank', dirs='top', max_missing=14)
add_wb('BX.TRF.PWKR.CD.DT', 'Remittances received', 'money sent home by workers abroad in a year', USD, 'World Bank', dirs='top', max_missing=12)
add_wb('BX.TRF.PWKR.DT.GD.ZS', 'Remittances (% of GDP)', 'money sent home by workers abroad as a share of GDP', PCT, 'World Bank', dirs='top', max_missing=12)
add_wb('BM.TRF.PWKR.CD.DT', 'Remittances paid abroad', 'money sent abroad by foreign workers in a year', USD, 'World Bank', dirs='top', max_missing=14)
add_wb('BX.KLT.DINV.CD.WD', 'Foreign investment inflows', 'net foreign direct investment received in a year', USD, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('BX.KLT.DINV.WD.GD.ZS', 'Foreign investment (% of GDP)', 'net foreign direct investment inflows as a share of GDP', PCT, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('BM.KLT.DINV.CD.WD', 'Foreign investment outflows', 'net foreign direct investment sent abroad in a year', USD, 'IMF via World Bank', dirs='top', max_missing=12)
add_wb('BN.CAB.XOKA.CD', 'Current account balance', 'current account balance in US dollars', USD, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('BN.CAB.XOKA.GD.ZS', 'Current account (% of GDP)', 'current account balance as a share of GDP', PCT, 'IMF via World Bank', dirs='both', max_missing=10)
add_wb('IS.SHP.GOOD.TU', 'Container port traffic', 'shipping containers handled at ports (TEU) in a year', '{h} TEU', 'UNCTAD via World Bank', dirs='top', missing_note=False)
add_wb('IS.SHP.GCNW.XQ', 'Shipping connectivity', 'UNCTAD score for connections to global container shipping lines', '{1}', 'UNCTAD via World Bank', dirs='both', max_missing=30)
add_wb('LP.LPI.OVRL.XQ', 'Logistics performance score', 'World Bank score (1 to 5) for trade logistics efficiency', '{2}', 'World Bank', dirs='both', max_missing=20)
add_wb('LP.LPI.CUST.XQ', 'Customs efficiency score', 'World Bank score (1 to 5) for customs clearance speed', '{2}', 'World Bank', dirs='both', max_missing=20)
add_wb('LP.LPI.INFR.XQ', 'Trade infrastructure score', 'World Bank score (1 to 5) for ports, roads and trade links', '{2}', 'World Bank', dirs='both', max_missing=20)
add_wb('ST.INT.ARVL', 'International tourist arrivals', 'international tourist arrivals in a year', '{h}', 'UN Tourism via World Bank', dirs='top', max_missing=12)
add_wb('ST.INT.RCPT.CD', 'International tourism receipts', 'spending by foreign visitors in a year', USD, 'UN Tourism via World Bank', dirs='top', max_missing=14)
add_wb('ST.INT.XPND.CD', 'Tourism spending abroad', 'spending by residents travelling abroad in a year', USD, 'UN Tourism via World Bank', dirs='top', max_missing=16)


if __name__ == '__main__':
    build('trade', M)
