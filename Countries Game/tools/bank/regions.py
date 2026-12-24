"""Regions topics: blocs, language groups and geographic groups crossed with World Bank series.

Memberships were checked in December 2026 (CIA World Factbook, the organisations' own lists, Wikipedia).
"""
from geography import ISLANDS, LANDLOCKED, capitals, factbook
from kit import AFRICA, INFO, Metric, NAMES, SCOPES, Scope, build, latest, owid, wb

GROUPS = []


def group(id_, label, where, codes, size=None, note='', borderline=''):
    """borderline: countries a player might argue about; the note is shown when they affect the answer."""
    codes = set(codes.split() if isinstance(codes, str) else codes)
    assert codes <= set(NAMES) and (size is None or len(codes) == size), (id_, len(codes), codes - set(NAMES))
    SCOPES[id_] = Scope(id_, label, where, codes, note, set(borderline.split()))
    GROUPS.append(id_)
    return codes


def sub(*names):
    return {c for c in NAMES if INFO[c]['subregion'] in names}


# ---------- Blocs ----------
group('eu', 'European Union', 'in the European Union',
      'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE', 27)
group('euro', 'euro area', 'in the euro area', 'AT BE BG HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES', 21,
      'Bulgaria joined in 2026.', 'BG')
group('nato', 'NATO', 'among NATO members',
      'AL BE BG CA HR CZ DK EE FI FR DE GR HU IS IT LV LT LU ME NL MK NO PL PT RO SK SI ES SE TR GB US', 32)
group('commonwealth', 'Commonwealth', 'in the Commonwealth',
      'AG AU BS BD BB BZ BW BN CM CA CY DM SZ FJ GA GM GH GD GY IN JM KE KI LS MW MY MV MT MU MZ NA NR NZ NG PK PG RW KN LC VC WS SC SL SG SB ZA LK '
      'TZ TG TO TT TV UG GB VU ZM', 56)
group('g20', 'G20', 'among G20 countries', 'AR AU BR CA CN DE FR GB ID IN IT JP KR MX RU SA TR US ZA', 19)
group('oecd', 'OECD', 'among OECD members',
      'AU AT BE CA CL CO CR CZ DK EE FI FR DE GR HU IS IE IL IT JP KR LV LT LU MX NL NZ NO PL PT SK SI ES SE CH TR GB US', 38)
group('arab', 'Arab League', 'in the Arab League', 'DZ BH KM DJ EG IQ JO KW LB LY MR MA OM PS QA SA SO SD SY TN AE YE', 22)
group('apec', 'Asia-Pacific (APEC)', 'among members of Asia-Pacific Economic Cooperation (APEC)',
      'AU BN CA CL CN ID JP KR MX MY NZ PE PG PH RU SG TH TW US VN', 20)
group('sadc', 'Southern Africa (SADC)', 'in the Southern African Development Community (SADC)', 'AO BW KM CD LS MG MW MU MZ NA SC SZ TZ ZA ZM ZW', 16)
group('soviet', 'former Soviet republics', 'among the former Soviet republics', 'AM AZ BY EE GE KZ KG LV LT MD RU TJ TM UA UZ', 15)

# ---------- Languages, religion and government ----------
group('french', 'French-speaking countries', 'among countries where French is an official language',
      'BE BJ BI CM CA CF TD KM CG CD CI DJ GQ FR GA GN HT LU MC MG RW SN SC CH TG VU', 26)
group('spanish', 'Spanish-speaking countries', 'among countries where Spanish is an official language',
      'AR BO CL CO CR CU DO EC SV GQ GT HN MX NI PA PY PE ES UY VE', 20)
group('english', 'English-speaking countries', 'among countries where English is an official or main language',
      'AG AU BS BB BZ BW BI CM CA DM SZ FJ GM GH GD GY IN IE JM KE KI LS LR MW MT MH FM NA NR NZ NG PK PW PG PH RW KN LC VC WS SC SL SG SB ZA SS SD '
      'TZ TO TT TV UG GB US VU ZM ZW', 57)
religion = owid('most-common-religion')[2020]
group('muslim', 'Muslim-majority countries', 'among countries where Muslims are the largest religious group', {c for c, r in religion.items() if r == 'Muslims'}, 52)
monarchies = {c for c, d in factbook().items() if 'monarch' in d['Government'].get('Government type', {}).get('text', '') and c != 'BB'} | {'AD'}
group('monarchies', 'monarchies', 'among monarchies', monarchies, 43, 'Includes the Commonwealth realms.', 'CA AU NZ JM PG BS BZ')

# ---------- Geography ----------
group('landlocked', 'landlocked countries', 'among landlocked countries', LANDLOCKED)
group('islands', 'island countries', 'among island countries', ISLANDS)
group('mediterranean', 'Mediterranean', 'among countries on the Mediterranean Sea', 'ES FR MC IT SI HR BA ME AL GR TR SY LB IL PS EG LY TN DZ MA MT CY', 22,
      'Includes the Adriatic coast.', 'SI HR BA ME AL')
group('mideast', 'Middle East', 'in the Middle East', 'BH EG IR IQ IL JO KW LB OM PS QA SA SY TR AE YE', 16, 'Includes Egypt, Iran and Turkey.', 'EG IR TR')
group('latam', 'Latin America', 'in Latin America', 'AR BO BR CL CO CR CU DO EC SV GT HN HT MX NI PA PY PE UY VE', 20)
group('caribbean', 'Central America and Caribbean', 'in Central America and the Caribbean', sub('Caribbean', 'Central America') - {'MX'}, 20,
      'Mexico is not included.', 'MX')
group('ssa', 'Sub-Saharan Africa', 'in Sub-Saharan Africa', AFRICA - set('DZ EG LY MA TN'.split()), 49)
group('westafrica', 'West Africa', 'in West Africa', sub('Western Africa'), 16)
group('eastafrica', 'East Africa', 'in East Africa', sub('Eastern Africa') | {'SS'}, 18, 'Uses the UN definition, from Eritrea to Zimbabwe.', 'ZW MZ ZM MW')
group('oceania', 'Oceania', 'in Oceania', sub('Australia and New Zealand', 'Melanesia', 'Micronesia', 'Polynesia'), 14)
group('south', 'countries south of the equator', 'among countries whose capital is south of the equator', {c for c, r in capitals().items() if r.lat < 0})

# ---------- Size ----------
people, _ = latest(wb('SP.POP.TOTL'))
group('big', 'countries of over 50 million', 'among countries with over 50 million people', {c for c, v in people.items() if v > 50e6})
group('small', 'countries of under 1 million', 'among countries with under 1 million people', {c for c, v in people.items() if v < 1e6} | {'VA'})

M = []


def w(code, title, what, fmt, src='World Bank', db='WDI', since=2015, k=1, **kw):
    vals, when = latest(wb(code, db), since)
    kw = {'max_missing': 12, 'min_pool': 14, **kw}
    source = src if src == 'World Bank' else f'{src} via World Bank'
    M.append(Metric(title, what, {c: v * k for c, v in vals.items()}, fmt, f'{source}, {when}', scopes=tuple(GROUPS), **kw))


MOST, BIG, TOP = ('Most', 'Fewest'), ('Largest', 'Smallest'), dict(dirs='top')
P, UN, ILO, WHO, IMF = '{1}%', 'UN', 'ILO', 'WHO', 'IMF'
A100, YEARS = '{1} per 1,000', '{1} years'

# People
w('SP.DYN.LE00.IN', 'Life expectancy', 'life expectancy at birth', YEARS, UN)
w('SP.DYN.TFRT.IN', 'Children per woman', 'average number of children per woman', '{2} children', UN)
w('SP.DYN.CBRT.IN', 'Birth rate', 'number of births per 1,000 people', A100, UN)
w('SP.POP.GROW', 'Population growth', 'yearly population growth', '{2}%', UN)
w('EN.POP.DNST', 'Population density', 'number of people per km²', '{1} per km²')
w('SP.URB.TOTL.IN.ZS', 'City dwellers', 'share of people living in towns and cities', P, UN)
w('SP.POP.0014.TO.ZS', 'Children under 15', 'share of the population aged under 15', P, UN)
w('SP.POP.65UP.TO.ZS', 'People over 65', 'share of the population aged 65 and over', P, UN)
w('SP.POP.TOTL.FE.ZS', 'Share of women', 'share of the population that is female', '{2}%', UN)
w('SM.POP.TOTL.ZS', 'Immigrant population', 'share of residents born abroad', P, UN, since=2010)
w('SP.DYN.IMRT.IN', 'Infant mortality', 'number of babies dying before their first birthday per 1,000 births', A100, 'UNICEF')
w('SM.POP.NETM', 'Net migration', 'number of immigrants minus emigrants in a year', '{h}', UN)

# Economy
w('NY.GDP.MKTP.CD', 'GDP', 'total economic output', '${h}', adj=BIG)
w('NY.GDP.PCAP.CD', 'GDP per person', 'economic output per person', '${h}')
w('NY.GDP.PCAP.PP.CD', 'GDP per person (PPP)', 'economic output per person, adjusted for local prices', '${h}')
w('NY.GDP.MKTP.KD.ZG', 'Economic growth', 'yearly growth in GDP', P)
w('FP.CPI.TOTL.ZG', 'Inflation', 'yearly rise in consumer prices', P, IMF)
w('SL.UEM.TOTL.ZS', 'Unemployment', 'share of the labour force without a job', P, ILO)
w('SL.UEM.1524.ZS', 'Youth unemployment', 'share of the labour force aged 15–24 without a job', P, ILO)
w('PA.NUS.PRVT.PLI', 'Cost of living', 'price level, where the world average is 100', '{0}')
w('BX.KLT.DINV.WD.GD.ZS', 'Foreign investment', 'foreign direct investment as a share of GDP', P, IMF, **TOP)
w('BX.TRF.PWKR.DT.GD.ZS', 'Money sent home from abroad', 'money sent home by workers abroad as a share of GDP', P)
w('NV.IND.MANF.ZS', 'Manufacturing', 'share of the economy that comes from manufacturing', P)
w('NV.AGR.TOTL.ZS', 'Farming in the economy', 'share of the economy that comes from farming, forestry and fishing', P)
w('NV.SRV.TOTL.ZS', 'Services in the economy', 'share of the economy that comes from services', P)
w('NY.GDP.TOTL.RT.ZS', 'Natural resource wealth', 'share of GDP earned from oil, gas, minerals and forests', P, **TOP)
w('NE.EXP.GNFS.ZS', 'Exports as a share of GDP', 'exports of goods and services as a share of GDP', P)
w('NE.IMP.GNFS.ZS', 'Imports as a share of GDP', 'imports of goods and services as a share of GDP', P)
w('BN.CAB.XOKA.GD.ZS', 'Current account balance', 'current account balance as a share of GDP', P, IMF)
w('FI.RES.TOTL.CD', 'Foreign reserves', 'foreign currency and gold reserves', '${h}', IMF, adj=BIG)
w('SL.GDP.PCAP.EM.KD', 'Output per worker', 'economic output per worker', '${h}', ILO)
w('NY.GNS.ICTR.ZS', 'National savings', 'share of GDP that is saved', P)
w('NE.GDI.TOTL.ZS', 'Investment', 'share of GDP spent on buildings, machines and other investment', P)
w('NE.CON.GOVT.ZS', 'Government spending on services', 'government spending on goods and services as a share of GDP', P)
w('GC.TAX.TOTL.GD.ZS', 'Tax revenue', 'central government tax revenue as a share of GDP', P, IMF)

# Work
w('SL.TLF.TOTL.IN', 'Labour force', 'labour force', '{h} people', ILO, adj=BIG)
w('SL.TLF.CACT.FE.ZS', 'Women in the labour force', 'share of women aged 15 and over working or looking for work', P, ILO)
w('SL.TLF.CACT.MA.ZS', 'Men in the labour force', 'share of men aged 15 and over working or looking for work', P, ILO)
w('SL.AGR.EMPL.ZS', 'Farm workers', 'share of workers employed in farming', P, ILO)
w('SL.IND.EMPL.ZS', 'Industrial workers', 'share of workers employed in industry', P, ILO)
w('SL.SRV.EMPL.ZS', 'Service workers', 'share of workers employed in services', P, ILO)
w('SL.EMP.SELF.ZS', 'Self-employment', 'share of workers who are self-employed', P, ILO)

# Travel, trade and technology
w('ST.INT.ARVL', 'Tourist arrivals', 'visits by foreign tourists in a year', '{h}', 'UN Tourism', since=2015, adj=MOST)
w('IS.AIR.PSGR', 'Air passengers', 'passengers carried by the country’s airlines in a year', '{h}', 'ICAO', adj=MOST, **TOP)
w('IS.SHP.GOOD.TU', 'Container port traffic', 'containers handled by ports in a year', '{h}', 'UNCTAD', adj=MOST, max_missing=20, **TOP)
w('TX.VAL.MRCH.CD.WT', 'Goods exports', 'value of goods exported', '${h}', 'WTO')
w('TM.VAL.MRCH.CD.WT', 'Goods imports', 'value of goods imported', '${h}', 'WTO')
w('TX.VAL.FUEL.ZS.UN', 'Fuel in exports', 'share of goods exports made up of fuel', P, **TOP)
w('TX.VAL.FOOD.ZS.UN', 'Food in exports', 'share of goods exports made up of food', P)
w('TX.VAL.MANF.ZS.UN', 'Factory goods in exports', 'share of goods exports made up of manufactured products', P)
w('TX.VAL.TECH.MF.ZS', 'High-tech exports', 'share of manufactured exports that is high-tech', P)
w('IT.NET.USER.ZS', 'Internet users', 'share of people using the internet', P, 'ITU')
w('IT.CEL.SETS.P2', 'Mobile phone subscriptions', 'number of mobile subscriptions per 100 people', '{0} per 100', 'ITU')
w('IT.NET.BBND.P2', 'Home broadband', 'number of fixed broadband subscriptions per 100 people', '{1} per 100', 'ITU')
w('IP.JRN.ARTC.SC', 'Scientific papers', 'scientific and technical papers published in a year', '{h}', 'US National Science Foundation', adj=MOST)
w('LP.LPI.OVRL.XQ', 'Ease of shipping goods', 'score (1–5) for how well goods can be shipped', '{1}', ties=3)

# Society, health and education
w('SG.GEN.PARL.ZS', 'Women in parliament', 'share of parliament seats held by women', P, 'Inter-Parliamentary Union')
w('MS.MIL.XPND.GD.ZS', 'Military spending', 'military spending as a share of GDP', P, 'SIPRI')
w('MS.MIL.TOTL.P1', 'Armed forces', 'number of people in the armed forces', '{h}', 'IISS')
w('VC.IHR.PSRC.P5', 'Murder rate', 'murder rate', '{1} per 100,000', 'UN', since=2012)
w('SH.XPD.CHEX.GD.ZS', 'Health spending', 'health spending as a share of GDP', P, WHO)
w('SH.XPD.CHEX.PC.CD', 'Health spending per person', 'health spending per person', '${h}', WHO)
w('SH.MED.PHYS.ZS', 'Doctors', 'number of doctors per 1,000 people', '{1} per 1,000', WHO)
w('SH.ALC.PCAP.LI', 'Alcohol consumption', 'yearly alcohol consumption per person aged 15 and over', '{1} litres', WHO)
w('SH.PRV.SMOK', 'Smoking', 'share of adults who use tobacco', P, WHO)
w('SH.STA.DIAB.ZS', 'Diabetes', 'share of adults with diabetes', P, 'International Diabetes Federation')
w('SH.STA.TRAF.P5', 'Road deaths', 'yearly rate of deaths in road crashes', '{1} per 100,000', WHO)
w('SH.TBS.INCD', 'Tuberculosis', 'yearly rate of new tuberculosis cases', '{1} per 100,000', WHO)
w('SH.H2O.SMDW.ZS', 'Safe drinking water', 'share of people with safe drinking water at home', P, 'WHO and UNICEF', dirs='bottom')
w('SE.XPD.TOTL.GD.ZS', 'Education spending', 'government spending on education as a share of GDP', P, 'UNESCO')
w('SE.TER.ENRR', 'University enrolment', 'enrolment in higher education, as a share of the usual student age group', P, 'UNESCO')
w('SE.PRM.ENRL.TC.ZS', 'Pupils per teacher', 'average number of primary school pupils per teacher', '{1}', 'UNESCO', since=2012)
w('SE.ADT.LITR.ZS', 'Adult literacy', 'share of adults who can read and write', P, 'UNESCO', since=2010, dirs='bottom')
w('SP.ADO.TFRT', 'Teenage births', 'number of births per 1,000 girls aged 15–19', A100, UN)

# Land, energy and environment
w('AG.LND.TOTL.K2', 'Land area', 'land area', '{h} km²', 'FAO', adj=BIG)
w('AG.LND.FRST.ZS', 'Forest cover', 'share of land covered by forest', P, 'FAO')
w('AG.LND.AGRI.ZS', 'Farmland', 'share of land used for farming', P, 'FAO')
w('AG.LND.ARBL.HA.PC', 'Arable land per person', 'area of arable land per person', '{0} m²', 'FAO', k=10000, adj=BIG)
w('ER.PTD.TOTL.ZS', 'Protected land and sea', 'share of land and coastal waters that is protected', P, 'UNEP-WCMC')
w('ER.H2O.INTR.PC', 'Freshwater per person', 'amount of renewable freshwater per person', '{h} m³', 'FAO')
w('EN.ATM.PM25.MC.M3', 'Air pollution', 'average level of fine dust (PM2.5) in the air people breathe', '{1} µg/m³', 'Global Burden of Disease')
w('EN.GHG.CO2.PC.CE.AR5', 'CO₂ per person', 'CO₂ emissions per person', '{1} tonnes', 'EDGAR')
w('EN.GHG.ALL.PC.CE.AR5', 'Greenhouse gases per person', 'greenhouse gas emissions per person', '{1} tonnes', 'EDGAR')
w('EG.ELC.ACCS.ZS', 'Access to electricity', 'share of people with electricity', P, dirs='bottom')
w('EG.ELC.RNEW.ZS', 'Renewable electricity', 'share of electricity from renewable sources', P, 'IEA')
w('EG.USE.ELEC.KH.PC', 'Electricity use per person', 'yearly electricity use per person', '{h} kWh', 'IEA')
w('EG.FEC.RNEW.ZS', 'Renewable energy', 'share of all energy used that is renewable', P, 'IEA')
w('EN.MAM.THRD.NO', 'Threatened mammals', 'mammal species at risk of extinction', '{0} species', 'IUCN', adj=MOST)
w('EN.BIR.THRD.NO', 'Threatened birds', 'bird species at risk of extinction', '{0} species', 'IUCN', adj=MOST)
w('AG.YLD.CREL.KG', 'Cereal harvest per hectare', 'amount of grain harvested per hectare', '{h} kg', 'FAO')
w('AG.PRD.CREL.MT', 'Cereal harvest', 'amount of grain harvested in a year', '{h} tonnes', 'FAO', **TOP)
w('ER.FSH.PROD.MT', 'Fish production', 'amount of fish caught and farmed in a year', '{h} tonnes', 'FAO', **TOP)

if __name__ == '__main__':
    build('regions', M)
