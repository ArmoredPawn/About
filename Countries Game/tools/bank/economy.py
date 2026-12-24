"""Economy topics: World Bank, ILO, Global Findex, World Inequality Database and Our World in Data."""
import re
import pandas as pd
from kit import ISO3, NAMES, NOTABLE, SCOPES, Metric, build, fetch, latest, owid, wb

M = []
P, USD = '{1}%', '${h}'
BIG = ('Largest', 'Smallest')


def recent(frame, since=2018):
    """The newest single year (2021 on) that covers the big countries about as well as any mix of years, else each country's newest value."""
    f = frame[[y for y in frame.columns if y >= since]].dropna(how='all')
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
    M.append(Metric(title, what, vals, fmt, source, **kw))


def w(code, title, what, fmt=P, src='World Bank', db='WDI', since=2018, **kw):
    vals, when = recent(wb(code, db), since)
    add(title, what, vals, fmt, f'{src}, {when}', **kw)


def o(slug, title, what, fmt, src, col=None, since=2018, **kw):
    vals, when = recent(owid(slug, col), since)
    add(title, what, vals, fmt, f'{src} via Our World in Data, {when}', **kw)


def ilo_frame(indicator, sex=True, **where):
    """An ILOSTAT table as rows = ISO2, columns = years (up to 2025; later years are forecasts)."""
    path = fetch(f'https://rplumber.ilo.org/data/indicator/?id={indicator}_A&timefrom=2015{"&sex=SEX_T" if sex else ""}'
                 '&type=code&format=.csv', f'ilo_{indicator}.csv')
    d = pd.read_csv(path, low_memory=False)
    for col, want in where.items():
        d = d[d[col] == want]
    d = d.assign(c=d['ref_area'].map(ISO3))
    d = d[d['c'].notna() & (d['time'] <= 2025)]
    return d.pivot_table(index='c', columns='time', values='obs_value', aggfunc='first')


def ilo(frame, title, what, fmt=P, since=2018, src='ILO', **kw):
    vals, when = recent(frame, since)
    add(title, what, vals, fmt, f'{src}, {when}', **kw)


# Debt and aid figures only exist for low- and middle-income countries, so those topics say so
# and name just the big developing countries without data.
RICH = set('US JP DE GB FR IT CA RU KR AU ES NL SA CH PL TW BE SE IE AT IL AE SG NO DK RO CL CZ FI PT GR NZ'.split())


def dev(code, title, what, fmt, src='World Bank', since=2020, rule='Low- and middle-income countries only.', scopes=('world', 'africa', 'asia', 'americas'), **kw):
    vals, when = recent(wb(code), since)
    vals = {c: v for c, v in vals.items() if c not in RICH}
    for scope in scopes:
        gone = [NAMES[c] for c in NOTABLE if c in SCOPES[scope].codes and c not in RICH and c not in vals]
        note = rule + (' No data for ' + ' or '.join(filter(None, [', '.join(gone[:-1]), gone[-1]])) + '.' if gone else '')
        add(title, what, vals, fmt, f'{src}, {when}', note=note, missing_note=False, scopes=(scope,), **kw)


# ---------- Size, income and growth ----------
w('NY.GDP.MKTP.CD', 'GDP (nominal)', 'gross domestic product in US dollars', USD, adj=BIG)
w('NY.GDP.PCAP.CD', 'GDP per capita', 'gross domestic product per person', USD, family='income')
w('NY.GDP.MKTP.PP.CD', 'GDP (PPP)', 'gross domestic product adjusted for local prices', USD, adj=BIG)
w('NY.GDP.PCAP.PP.CD', 'GDP per capita (PPP)', 'gross domestic product per person, adjusted for local prices', USD, family='income')
w('NY.GNP.PCAP.CD', 'National income per person', 'gross national income per person', USD, family='income')
w('NY.GNP.PCAP.PP.CD', 'National income per person (PPP)', 'gross national income per person, adjusted for local prices', USD, family='income')
w('NY.GDP.MKTP.KD.ZG', 'Economic growth', 'yearly growth in gross domestic product', P, since=2022)
w('NY.GDP.PCAP.KD.ZG', 'Growth in GDP per person', 'yearly growth in gross domestic product per person', P, since=2022, family='Economic growth')


def change(code, start, title, what, fmt='{0}%', **kw):
    f = wb(code)
    end = max(y for y in f.columns if f[y].notna().sum() > 150)
    vals = ((f[end] / f[start] - 1) * 100).dropna().to_dict()
    add(title, what, vals, fmt, f'World Bank, {start}–{end}', **kw)


change('NY.GDP.MKTP.KD', 2000, 'Economic growth since 2000', 'total growth of the economy, after inflation, since 2000')
change('NY.GDP.MKTP.KD', 2015, 'Economic growth since 2015', 'total growth of the economy, after inflation, since 2015')
change('NY.GDP.MKTP.KD', 2019, 'Economic growth since 2019', 'total growth of the economy, after inflation, since 2019', fmt=P)
change('NY.GDP.PCAP.KD', 2000, 'Growth in GDP per person since 2000', 'total growth in GDP per person, after inflation, since 2000',
       family='Economic growth since 2000')
change('NY.GDP.PCAP.KD', 1990, 'Growth in GDP per person since 1990', 'total growth in GDP per person, after inflation, since 1990')

area = wb('AG.LND.TOTL.K2').ffill(axis=1).iloc[:, -1]
gdp, gdp_year = recent(wb('NY.GDP.MKTP.CD'))
add('GDP per square kilometre', 'gross domestic product for every square kilometre of land',
    {c: v / area[c] for c, v in gdp.items() if c in area}, USD, f'World Bank, {gdp_year}')
w('NE.CON.PRVT.PP.CD', 'Consumer spending', 'yearly spending by households, adjusted for local prices', USD, dirs='top')
w('NE.CON.PCAP.PP.CD', 'Consumer spending per person', 'yearly household spending per person, adjusted for local prices', USD)
w('NE.CON.PRVT.ZS', 'Household spending as a share of GDP', 'share of GDP that is spent by households')

# ---------- What economies are made of ----------
w('NV.AGR.TOTL.ZS', 'Farming as a share of GDP', 'share of GDP from farming, forestry and fishing')
w('NV.IND.TOTL.ZS', 'Industry as a share of GDP', 'share of GDP from industry, including mining and construction')
w('NV.IND.MANF.ZS', 'Manufacturing as a share of GDP', 'share of GDP from manufacturing')
w('NV.SRV.TOTL.ZS', 'Services as a share of GDP', 'share of GDP from services')
w('NV.AGR.TOTL.CD', 'Value of farming', 'value added by farming, forestry and fishing in a year', USD, dirs='top')
w('NV.IND.MANF.CD', 'Value of manufacturing', 'value added by manufacturing in a year', USD, dirs='top')
w('NV.SRV.TOTL.CD', 'Value of services', 'value added by services in a year', USD, dirs='top')
w('NV.AGR.EMPL.KD', 'Farm output per worker', 'yearly value added per farm worker', USD)
w('NV.IND.EMPL.KD', 'Industrial output per worker', 'yearly value added per industrial worker', USD)
w('NV.SRV.EMPL.KD', 'Service output per worker', 'yearly value added per service worker', USD)
UNIDO = 'UNIDO via World Bank'
w('NV.MNF.FBTO.ZS.UN', 'Food and drink manufacturing', 'share of factory output from food, drink and tobacco', src=UNIDO, max_missing=13)
w('NV.MNF.TXTL.ZS.UN', 'Textile and clothing manufacturing', 'share of factory output from textiles and clothing', src=UNIDO, max_missing=13)
w('NV.MNF.CHEM.ZS.UN', 'Chemical manufacturing', 'share of factory output from chemicals', src=UNIDO, max_missing=13)
w('NV.MNF.MTRN.ZS.UN', 'Machinery and vehicle manufacturing', 'share of factory output from machinery and vehicles', src=UNIDO, max_missing=13)
w('NY.GDP.TOTL.RT.ZS', 'Natural resource income', 'share of GDP earned from oil, gas, coal, minerals and forests', dirs='top')
w('NY.GDP.MINR.RT.ZS', 'Mining income', 'share of GDP earned from minerals, above the cost of extracting them', dirs='top')
w('NY.GDP.PETR.RT.ZS', 'Oil income', 'share of GDP earned from oil, above the cost of extracting it', dirs='top')

# ---------- Prices and money ----------
IMF = 'IMF via World Bank'
w('FP.CPI.TOTL.ZG', 'Inflation', 'yearly rise in consumer prices', P, src=IMF, since=2022)


def prices(start):
    f = wb('FP.CPI.TOTL')
    end = max(y for y in f.columns if f[y].notna().sum() > 150)
    add(f'Price rises since {start}', f'total rise in consumer prices between {start} and {end}',
        ((f[end] / f[start] - 1) * 100).dropna().to_dict(), '{0}%', f'{IMF}, {start}–{end}')


prices(2010)
prices(2020)
w('PA.NUS.PRVT.PLI', 'Cost of living', 'price level for household goods, where the United States is 100', '{1}', since=2022)
w('PA.NUS.FCRF', 'Currency units per US dollar', 'number of local currency units needed to buy one US dollar', '{h}', src=IMF, since=2024, dirs='top')
w('FM.LBL.BMNY.GD.ZS', 'Money supply', 'amount of money in cash and bank accounts compared with GDP', '{0}% of GDP', src=IMF, max_missing=16)
w('FI.RES.TOTL.CD', 'International reserves including gold', 'value of foreign currency and gold held by the central bank', USD, src=IMF,
  dirs='top')
w('FI.RES.TOTL.MO', 'Reserves in months of imports', 'number of months of imports that national reserves could pay for', '{1} months', src=IMF)

# ---------- Saving, investment and money from abroad ----------
w('NY.GNS.ICTR.ZS', 'National savings', 'share of GDP that is saved rather than spent')
w('NE.GDI.TOTL.ZS', 'Investment as a share of GDP', 'share of GDP invested in buildings, machinery and other assets')
w('NE.GDI.TOTL.CD', 'Total investment', 'amount invested in buildings, machinery and other assets in a year', USD, dirs='top')
w('BX.KLT.DINV.CD.WD', 'Foreign direct investment received', 'amount of new foreign direct investment in a year', USD, dirs='top')
w('BX.KLT.DINV.WD.GD.ZS', 'Foreign investment as a share of GDP', 'new foreign direct investment as a share of GDP', dirs='top')
w('BM.KLT.DINV.CD.WD', 'Investment made abroad', 'amount of new direct investment made in other countries in a year', USD, dirs='top')
w('BN.CAB.XOKA.CD', 'Current account balance', 'balance of payments with the rest of the world in a year', USD, src=IMF)
w('BN.CAB.XOKA.GD.ZS', 'Current account balance as a share of GDP', 'balance of payments with the rest of the world as a share of GDP', src=IMF)
w('BX.TRF.PWKR.CD.DT', 'Remittances received', 'amount of money sent home by people working abroad', USD, dirs='top')
w('BX.TRF.PWKR.DT.GD.ZS', 'Remittances as a share of GDP', 'money sent home by people abroad as a share of GDP')
w('BM.TRF.PWKR.CD.DT', 'Remittances sent abroad', 'amount of money sent to other countries by foreign workers', USD, dirs='top')

# ---------- Government money ----------
UNU = 'UNU-WIDER'
o('tax-revenues-as-a-share-of-gdp-unu-wider', 'Tax revenue as a share of GDP', 'taxes collected as a share of GDP, including social contributions', P, UNU)
w('GC.REV.XGRT.GD.ZS', 'Government revenue', 'government revenue as a share of GDP', max_missing=16)
w('GC.XPN.TOTL.GD.ZS', 'Government spending', 'government spending as a share of GDP', max_missing=16)
w('NE.CON.GOVT.ZS', 'Public services as a share of GDP', 'government spending on running public services as a share of GDP')
w('GC.NLD.TOTL.GD.ZS', 'Government budget balance', 'government budget balance as a share of GDP', since=2022, max_missing=16)
w('GC.XPN.INTP.RV.ZS', 'Interest on government debt', 'share of government revenue that goes on debt interest', max_missing=16)
w('GC.XPN.COMP.ZS', 'Public sector wage bill', 'share of government spending that goes on staff pay', max_missing=16)
w('GC.XPN.TRFT.ZS', 'Government benefits and subsidies', 'share of government spending on benefits and subsidies', max_missing=16)
o('taxes-on-incomes-of-individuals-and-corporations-gdp', 'Income taxes', 'taxes on incomes and company profits as a share of GDP', P, UNU)
o('taxes-on-goods-and-services-gdp', 'Sales taxes', 'taxes on goods and services as a share of GDP', P, UNU)
w('GC.TAX.INTT.RV.ZS', 'Government income from trade taxes', 'share of government revenue from customs duties', dirs='top',
  max_missing=18)

# ---------- Debt and aid (developing countries) ----------
dev('DT.DOD.DECT.CD', 'Foreign debt of developing countries', 'total debt owed to foreign lenders', USD, dirs='top', adj=BIG)
dev('DT.DOD.DECT.GN.ZS', 'Foreign debt compared with income', 'foreign debt as a share of national income', '{0}%')
dev('DT.TDS.DECT.EX.ZS', 'Cost of repaying foreign debt', 'foreign debt payments as a share of export earnings', P)
dev('DT.DOD.DIMF.CD', 'Debt to the IMF', 'debt owed to the International Monetary Fund', USD, dirs='top', adj=BIG)
dev('DT.DOD.MWBG.CD', 'Debt to the World Bank', 'debt owed to the World Bank', USD, dirs='top', adj=BIG)
AID, OECD = 'Countries that qualify for aid only.', 'OECD via World Bank'
dev('DT.ODA.ODAT.CD', 'Foreign aid received', 'amount of official foreign aid received in a year', USD, OECD, dirs='top', rule=AID)
dev('DT.ODA.ODAT.GN.ZS', 'Foreign aid compared with income', 'foreign aid received as a share of national income', P, OECD, dirs='top', rule=AID)
dev('DT.ODA.ODAT.PC.ZS', 'Foreign aid per person', 'foreign aid received per person', USD, OECD, dirs='top', rule=AID)
for code, who in (('USA', 'the United States'), ('JPN', 'Japan'), ('DEU', 'Germany'), ('FRA', 'France'), ('GBR', 'the United Kingdom'),
                  ('AUS', 'Australia')):
    dev(f'DC.DAC.{code}L.CD', f'Foreign aid from {who}', f'amount of direct foreign aid received from {who} in a year', USD, OECD,
        dirs='top', rule=AID, scopes=('world',), since=2022)
GIVE = dict(dirs='top', missing_note=False, note='Covers donors that report to the OECD.', scopes=('world', 'europe'))
o('foreign-aid-given-net', 'Foreign aid given', 'amount of foreign aid given to other countries in a year', USD, 'OECD', **GIVE)
o('foreign-aid-given-as-a-share-of-national-income', 'Generosity of foreign aid', 'foreign aid given as a share of national income', '{2}%', 'OECD', **GIVE)
o('foreign-aid-given-per-capita', 'Foreign aid given per person', 'foreign aid given for every person in the donor country', USD, 'OECD',
  family='Generosity of foreign aid', **GIVE)

# ---------- Banks and household money ----------
w('FB.ATM.TOTL.P5', 'Cash machines', 'number of cash machines per 100,000 adults', '{1} per 100,000', src=IMF)
w('FB.CBK.BRCH.P5', 'Bank branches', 'number of bank branches per 100,000 adults', '{1} per 100,000', src=IMF)
w('FD.AST.PRVT.GD.ZS', 'Bank lending', 'bank loans to people and companies compared with GDP', '{0}% of GDP', src=IMF)
w('FB.AST.NPER.ZS', 'Unpaid bank loans', 'share of bank loans that are not being repaid on time', src=IMF, max_missing=13)


def findex(code, title, what, **kw):
    w(code, title, what, src='Global Findex via World Bank', db='gender', since=2021, **kw)


findex('account.t.d', 'Bank account ownership', 'share of adults with a bank or mobile money account')
findex('fin10', 'Credit card ownership', 'share of adults who own a credit card')
findex('fin2.t.d', 'Debit card ownership', 'share of adults who own a debit card')
findex('save.any.t.d', 'Adults who save money', 'share of adults who saved any money in the past year')
findex('fin17a', 'Saving at a bank', 'share of adults who saved at a bank in the past year')
findex('borrow.any.t.d', 'Adults who borrow money', 'share of adults who borrowed any money in the past year')
findex('fin22b', 'Borrowing from family or friends', 'share of adults who borrowed from family or friends in the past year')
findex('fin22a', 'Borrowing from a bank', 'share of adults who borrowed from a bank in the past year')
findex('g20.any', 'Digital payments', 'share of adults who made or received a digital payment in the past year')
findex('fin26b', 'Online shopping', 'share of adults who bought something online in the past year')
findex('fin17c', 'Savings clubs', 'share of adults who saved with a savings club or someone outside the family')
findex('fin24aN', 'Unable to raise emergency money', 'share of adults who could not find emergency money within 30 days')
findex('fin24fam', 'Relying on family in an emergency', 'share of adults whose emergency money would come from family or friends')
findex('fin34c', 'Wages paid in cash', 'share of adults who received their wages only in cash')
findex('fin38', 'People receiving a public pension', 'share of adults who received a public sector pension in the past year')
findex('fin32.33', 'Adults paid by the state', 'share of adults who received public sector wages in the past year')
findex('fin42', 'Adults who sell farm products', 'share of adults who were paid for selling crops or livestock in the past year')
findex('fin22d', 'Borrowing for medical costs', 'share of adults who borrowed money for medical reasons in the past year')

# ---------- Business ----------
w('IC.BUS.NDNS.ZS', 'New companies', 'number of new companies registered each year per 1,000 working-age people', '{2} per 1,000', dirs='top')
w('IC.REG.DURS', 'Time to start a business', 'number of days needed to register a new business', '{1} days', db='gender', since=2019, dirs='top')
w('IC.REG.COST.PC.ZS', 'Cost of starting a business', 'cost of registering a business as a share of average yearly income', db='gender', since=2019,
  dirs='top')


def firms(code, title, what, fmt=P, **kw):
    w(code, title, what, fmt, src='World Bank Enterprise Surveys', **kw)


firms('IC.FRM.FEMO.ZS', 'Companies with women among the owners', 'share of companies with a woman among the owners')
firms('IC.FRM.FO.ZS', 'Foreign-owned companies', 'share of companies that are at least 10% foreign-owned')
firms('IC.FRM.EXS.ZS', 'Companies that export', 'share of companies that sell abroad')
firms('IC.FRM.BNKL.ZS', 'Companies with a bank loan', 'share of companies with a bank loan or line of credit')
firms('IC.FRM.TRNG.ZS', 'Companies that train their staff', 'share of companies that offer formal training')
firms('IC.ELC.OUTG.ZS', 'Companies hit by power cuts', 'share of companies that experience power cuts')
firms('IC.GOV.DURS.ZS', 'Red tape for managers', 'share of managers’ time spent on government rules')
firms('IC.FRM.CMPU.ZS', 'Unregistered competitors', 'share of companies with unregistered competitors')
firms('IC.FRM.LOTM.ZS', 'Companies run by their owner', 'share of companies run by their main owner')
firms('IC.TAX.METG', 'Visits from tax officials', 'average number of yearly meetings with tax officials', '{1} a year', dirs='top')

# ---------- Work and pay ----------
JOB = 'ILO via World Bank'
w('SL.UEM.TOTL.ZS', 'Unemployment rate', 'share of the workforce that is unemployed', src=JOB)
w('SL.UEM.1524.ZS', 'Youth unemployment', 'share of the workforce aged 15–24 that is unemployed', src=JOB)
w('SL.UEM.NEET.ME.ZS', 'Young people not working or studying', 'share of people aged 15–24 who are not in work, education or training', src=JOB)
w('SL.UEM.ADVN.ZS', 'Unemployed graduates', 'unemployment rate among people with higher education', src=JOB, max_missing=13)
w('SL.EMP.TOTL.SP.ZS', 'Adults in work', 'share of people aged 15 and over who have a job', src=JOB)
w('SL.TLF.TOTL.IN', 'Workforce', 'number of people working or looking for work', '{h}', src=JOB, dirs='top')
w('SL.EMP.SELF.ZS', 'Self-employment', 'share of workers who are self-employed', src=JOB)
w('SL.EMP.MPYR.ZS', 'Employers', 'share of workers who employ other people', src=JOB)
w('SL.FAM.WORK.ZS', 'Family workers', 'share of workers who help in a family business without being an owner', src=JOB)
w('SL.TLF.PART.ZS', 'Part-time work', 'share of workers who work part time', src=JOB, max_missing=15)
w('SL.AGR.EMPL.ZS', 'Farm workers', 'share of workers employed in farming, forestry and fishing', src=JOB)
w('SL.IND.EMPL.ZS', 'Industrial workers', 'share of workers employed in industry', src=JOB)
w('SL.SRV.EMPL.ZS', 'Service workers', 'share of workers employed in services', src=JOB)
w('SL.GDP.PCAP.EM.KD', 'Output per worker', 'gross domestic product per person employed, adjusted for local prices', USD, src=JOB)
ilo(ilo_frame('GDP_2HRW_NOC_NB', False), 'Output per hour worked', 'gross domestic product per hour of work, adjusted for local prices', '${1}',
    family='Output per worker')
ilo(ilo_frame('SDG_0821_NOC_RT', False), 'Productivity growth', 'yearly growth in output per worker', since=2022)
ilo(ilo_frame('SDG_1041_NOC_RT', False), 'Workers’ share of national income', 'share of national income that goes to workers')
ilo(ilo_frame('HOW_2EMP_SEX_NB'), 'Working week', 'average working hours per week', '{1} hours', adj=('Longest', 'Shortest'))
PAY = ilo_frame('EAR_EMTA_SEX_CUR_NB', classif1='CUR_TYPE_PPP'), ilo_frame('EAR_EMTA_SEX_CUR_NB', classif1='CUR_TYPE_USD')
ilo(PAY[0], 'Average monthly pay (PPP)', 'average monthly pay, adjusted for local prices', USD, family='pay')
ilo(PAY[1], 'Average monthly pay', 'average monthly pay in US dollars', USD, family='pay')
WAGE = ilo_frame('EAR_INEE_CUR_NB', False, classif1='CUR_TYPE_PPP'), ilo_frame('EAR_INEE_CUR_NB', False, classif1='CUR_TYPE_USD')
ilo(WAGE[0], 'Minimum wage (PPP)', 'minimum monthly wage, adjusted for local prices', USD, since=2022, family='minimum wage')
ilo(WAGE[1], 'Minimum wage', 'monthly minimum wage in US dollars', USD, since=2022, family='minimum wage')
ilo(ilo_frame('EMP_2WAP_SEX_AGE_RT', classif1='AGE_YTHADULT_Y15-24'), 'Young people in work', 'share of people aged 15–24 who have a job')
ilo(ilo_frame('EAP_2WAP_SEX_AGE_RT', classif1='AGE_AGGREGATE_YGE65'), 'Working past 65', 'share of people aged 65 and over who work or want to work')
ilo(ilo_frame('EMP_NIFL_SEX_RT'), 'Informal work', 'share of workers in informal jobs', max_missing=24)
ilo(ilo_frame('SDG_0882_NOC_RT', False), 'Violations of workers’ rights', 'score (0–10) for violations of the right to organise and bargain', '{2}')

SECTORS = ilo_frame('EMP_2EMP_SEX_ECO_NB', classif1='ECO_ISIC4_TOTAL')
MODEL = 'ILO modelled estimates'
for letter, title, what, kw in [
    ('B', 'Miners', 'employed in mining and quarrying', {}),
    ('C', 'Factory workers', 'employed in manufacturing', {}),
    ('F', 'Construction workers', 'employed in construction', {}),
    ('G', 'Shop and market workers', 'employed in shops, markets, wholesale and vehicle repair', {}),
    ('H', 'Transport workers', 'employed in transport, storage and delivery', {}),
    ('I', 'Hotel and restaurant workers', 'employed in hotels, restaurants and bars', {}),
    ('J', 'Media and tech workers', 'employed in media, telecoms and computing', {}),
    ('K', 'Finance workers', 'employed in banking and insurance', {}),
    ('O', 'Government workers', 'employed in public administration and defence', {}),
    ('P', 'Education workers', 'employed in education', {}),
    ('Q', 'Health and care workers', 'employed in health and social care', {}),
    ('R', 'Arts and entertainment workers', 'employed in arts, entertainment and leisure', {}),
    ('T', 'Domestic workers', 'employed in private homes, such as cleaners and nannies', {'dirs': 'top'}),
]:
    jobs = ilo_frame('EMP_2EMP_SEX_ECO_NB', classif1=f'ECO_ISIC4_{letter}')
    ilo(jobs / SECTORS * 100, title, f'share of workers {what}', '{1}%' if letter in 'CFGIOP' else '{2}%', src=MODEL, **kw)
    if letter in 'BCFI':
        ilo((jobs * 1000).round(), f'Number of {title.lower()}', f'number of people {what}', '{h}', src=MODEL, dirs='top', scopes=('world', 'africa', 'europe'))

# ---------- Poverty and inequality ----------
SURVEY = dict(src='World Bank household surveys', max_missing=13)
w('SI.POV.DDAY', 'Extreme poverty', 'share of people living on less than $3 a day', dirs='top', **SURVEY)
w('SI.POV.UMIC', 'People living on under $8.30 a day', 'share of people living on under $8.30 a day', **SURVEY)
w('SI.POV.SOPO', 'Relative poverty', 'share of people who are poor by local standards', **SURVEY)
w('SI.POV.GINI', 'Income inequality', 'income inequality on the Gini index (0–100)', '{1}', **SURVEY)
w('SI.DST.10TH.10', 'Income share of the richest tenth', 'share of income going to the richest 10%', family='Income inequality', **SURVEY)
w('SI.DST.FRST.20', 'Income share of the poorest fifth', 'share of income going to the poorest 20%', family='poor share', **SURVEY)
w('SI.DST.03RD.20', 'Income share of the middle fifth', 'share of income going to the middle 20%', family='poor share', **SURVEY)
WID = 'World Inequality Database'
o('wealth-share-richest', 'Wealth of the richest 1%', 'share of national wealth owned by the richest 1% of people', P, WID)
o('income-share-top-1-before-tax-wid', 'Income of the richest 1%', 'share of national income before tax that goes to the richest 1%', P, WID)

if __name__ == '__main__':
    build('economy', M)
