"""Health topics: World Bank / WHO series and Our World in Data."""
from kit import CACHE, ISO3, Metric, build, fetch, latest, owid, wb
import json
import pandas as pd

M = []


def w(code, title, what, fmt, src='World Bank', db='WDI', since=2015, **kw):
    vals, when = latest(wb(code, db), since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def o(slug, title, what, fmt, src, col=None, since=2015, **kw):
    vals, when = latest(owid(slug, col), since)
    M.append(Metric(title, what, vals, fmt, f'{src} via Our World in Data, {when}', **kw))


def gho(code, sex='SEX_BTSX', since=2015):
    """WHO Global Health Observatory series: ({code: value}, year)."""
    rows = json.loads(fetch(f'https://ghoapi.azureedge.net/api/{code}', f'gho_{code}.json').read_text('utf8'))['value']
    d = pd.DataFrame([r for r in rows if r['SpatialDim'] in ISO3 and (r['Dim1'] or sex) == sex and r['NumericValue'] is not None])
    d['c'] = d.SpatialDim.map(ISO3)
    return latest(d.pivot_table(index='c', columns='TimeDim', values='NumericValue', aggfunc='first'), since)


def g(code, title, what, fmt, sex='SEX_BTSX', since=2015, **kw):
    vals, when = gho(code, sex, since)
    M.append(Metric(title, what, vals, fmt, f'WHO, {when}', **kw))


WHO, UNICEF, UN = 'WHO via World Bank', 'UN IGME via World Bank', 'UN via World Bank'
P, R = '{1}%', '{1} per 100,000'

w('SH.MED.PHYS.ZS', 'Doctors per person', 'number of doctors for every 1,000 people', '{2} per 1,000', WHO)
w('SH.MED.NUMW.P3', 'Nurses and midwives per person', 'number of nurses and midwives for every 1,000 people', '{2} per 1,000', WHO)
w('SH.MED.BEDS.ZS', 'Hospital beds per person', 'number of hospital beds for every 1,000 people', '{2} per 1,000', WHO)
w('SH.MED.SAOP.P5', 'Surgical specialists', 'number of surgeons, anaesthetists and obstetricians per 100,000 people', R, WHO, max_missing=10)
w('SH.XPD.CHEX.GD.ZS', 'Health spending as a share of GDP', 'total health spending as a share of GDP', P, WHO)
w('SH.XPD.CHEX.PP.CD', 'Health spending per person (PPP)', 'health spending per person, adjusted for local prices', '${h}', WHO)
w('SH.XPD.GHED.GD.ZS', 'Government health spending', 'government health spending as a share of GDP', P, WHO)
w('SH.XPD.GHED.GE.ZS', 'Health share of the government budget', 'share of government spending that goes on health', P, WHO)
w('SH.XPD.GHED.PC.CD', 'Government health spending per person', 'government health spending per person', '${h}', WHO)
w('SH.XPD.GHED.CH.ZS', 'Publicly funded healthcare', 'share of health spending paid by the government', P, WHO)
w('SH.XPD.OOPC.CH.ZS', 'Healthcare paid out of pocket', 'share of health spending paid directly by patients', P, WHO)
w('SH.XPD.OOPC.PC.CD', 'Out-of-pocket health costs', 'average amount each person pays directly for healthcare in a year', '${h}', WHO)
w('SH.XPD.PVTD.CH.ZS', 'Private healthcare spending', 'share of health spending that is private', P, WHO, family='Healthcare paid out of pocket')
w('SH.XPD.EHEX.CH.ZS', 'Healthcare funded from abroad', 'share of health spending funded by foreign aid and donors', P, WHO, dirs='top', max_missing=30)
w('SH_UHC_SCI', 'Universal health coverage index', 'score (0–100) for access to essential health services', '{0}', WHO, ties=3)
w('SH_UHC_SCI_NCD', 'Long-term illness care index', 'score (0–100) for access to care for non-communicable diseases', '{0}', WHO, ties=3)
w('SH_UHC_SCI_RMNCH', 'Mother and child care index', 'score (0–100) for access to maternal, newborn and child healthcare', '{0}', WHO, ties=3)
w('SH_UHC_SCI_ID', 'Infectious disease care index', 'score (0–100) for access to infectious disease services', '{0}', WHO, ties=3)
w('SH_UHC_SCI_CAPACITY', 'Health system capacity index', 'score (0–100) for health service capacity and access', '{0}', WHO, ties=3)
w('SH.STA.DIAB.ZS', 'Diabetes', 'share of adults aged 20–79 with diabetes', P, 'IDF via World Bank')
w('SH.ALC.PCAP.LI', 'Alcohol consumption', 'yearly alcohol consumption per person aged 15 and over', '{1} litres of pure alcohol', WHO)
w('SH.ALC.PCAP.FE.LI', 'Alcohol consumption by women', 'yearly alcohol consumption per woman aged 15 and over', '{1} litres of pure alcohol', WHO, family='Alcohol consumption', dirs='top')
w('SH.PRV.SMOK.MA', 'Tobacco use among men', 'share of men who use tobacco', P, WHO)
w('SH.PRV.SMOK.FE', 'Tobacco use among women', 'share of women who use tobacco', P, WHO)
w('SH.STA.SUIC.MA.P5', 'Suicide rate among men', 'suicide rate among men', R, WHO, dirs='bottom')
w('SH.STA.TRAF.P5', 'Road deaths', 'rate of deaths from road traffic crashes', R, WHO)
w('SH.STA.AIRP.P5', 'Deaths from air pollution', 'age-adjusted death rate from indoor and outdoor air pollution', R, WHO)
w('SH.STA.WASH.P5', 'Deaths from unsafe water', 'death rate from unsafe water, sanitation and poor hygiene', R, WHO)
w('SH.STA.POIS.P5', 'Deaths from accidental poisoning', 'death rate from accidental poisoning', '{2} per 100,000', WHO)
w('SH.DTH.NCOM.ZS', 'Deaths from non-communicable diseases', 'share of deaths caused by diseases such as cancer and heart disease', P, WHO)
w('SH.DTH.COMM.ZS', 'Deaths from infectious causes', 'share of deaths from infectious, maternal, newborn and nutritional causes', P, WHO)
w('SH.DTH.INJR.ZS', 'Deaths from injuries', 'share of deaths caused by injuries', P, WHO)
w('SH.DYN.NCOM.ZS', 'Early deaths from chronic disease', 'risk of dying between 30 and 70 from heart disease, cancer, diabetes or lung disease', P, WHO)
w('SH.DYN.MORT', 'Child mortality', 'number of children dying before age five per 1,000 births', '{1} per 1,000 births', UNICEF)
w('SH.DYN.NMRT', 'Newborn mortality', 'number of babies dying in their first month per 1,000 births', '{1} per 1,000 births', UNICEF)
w('SH.DYN.1519', 'Death risk for teenagers', 'risk of a 15-year-old dying before turning 20', '{1} per 1,000', UNICEF)
w('SH.DYN.2024', 'Death risk in the early twenties', 'risk of a 20-year-old dying before turning 25', '{1} per 1,000', UNICEF)
w('SH.DTH.MORT', 'Child deaths', 'number of deaths of children under five in a year', '{h}', UNICEF, dirs='top')
w('SH.STA.MMRT', 'Maternal mortality', 'number of mothers dying per 100,000 births', '{0} per 100,000 births', WHO, ties=3)
w('SH.MMR.DTHS', 'Maternal deaths', 'number of women dying from pregnancy or childbirth in a year', '{h}', WHO, dirs='top')
w('SP.DYN.AMRT.MA', 'Adult mortality among men', 'number of 15-year-old boys per 1,000 who would die before 60', '{0} per 1,000', UN)
w('SP.DYN.AMRT.FE', 'Adult mortality among women', 'number of 15-year-old girls per 1,000 who would die before 60', '{0} per 1,000', UN)
w('SP.DYN.LE00.FE.IN', 'Life expectancy of women', 'life expectancy at birth for women', '{1} years', UN)
w('SP.DYN.LE00.MA.IN', 'Life expectancy of men', 'life expectancy at birth for men', '{1} years', UN)
w('SH.DYN.AIDS.ZS', 'HIV prevalence', 'share of people aged 15–49 living with HIV', P, 'UNAIDS via World Bank', dirs='top', max_missing=20)
w('SH.HIV.ARTC.ZS', 'HIV treatment', 'share of people with HIV who receive antiretroviral therapy', '{0}%', 'UNAIDS via World Bank', max_missing=16, ties=3)
w('SH.IMM.MEAS', 'Measles vaccination', 'share of one-year-olds vaccinated against measles', '{0}%', WHO, dirs='bottom', ties=3)
w('SH.IMM.IDPT', 'DTP vaccination', 'share of one-year-olds vaccinated against diphtheria, tetanus and whooping cough', '{0}%', WHO, dirs='bottom', ties=3)
w('SH.IMM.HEPB', 'Hepatitis B vaccination', 'share of one-year-olds vaccinated against hepatitis B', '{0}%', WHO, dirs='bottom', ties=3, max_missing=12)
w('SH.ANM.ALLW.ZS', 'Anaemia among women', 'share of women aged 15–49 with anaemia', P, WHO)
w('SH.ANM.CHLD.ZS', 'Anaemia among children', 'share of children under five with anaemia', P, WHO)
w('SH.PRG.ANEM', 'Anaemia in pregnancy', 'share of pregnant women with anaemia', P, WHO)
w('SH.STA.STNT.ME.ZS', 'Child stunting', 'share of children under five who are too short for their age', P, 'UNICEF via World Bank', max_missing=20)
w('SH.STA.OWGH.ME.ZS', 'Overweight children', 'share of children under five who are overweight', P, 'UNICEF via World Bank', max_missing=20)
w('SH.STA.WAST.ZS', 'Child wasting', 'share of children under five who are too thin for their height', P, 'UNICEF via World Bank', dirs='top', max_missing=25)
w('SH.STA.BRTW.ZS', 'Low birthweight', 'share of babies born weighing under 2.5 kg', P, 'UNICEF via World Bank', max_missing=14)
w('SH.STA.BFED.ZS', 'Exclusive breastfeeding', 'share of babies under six months who are only breastfed', P, 'UNICEF via World Bank', max_missing=30)
w('SH.STA.BRTC.ZS', 'Births with skilled staff', 'share of births attended by skilled health workers', P, 'UNICEF via World Bank', dirs='bottom', max_missing=10)
w('SH.H2O.BASW.ZS', 'Access to basic drinking water', 'share of people with at least a basic drinking water service', P, 'WHO/UNICEF via World Bank', dirs='bottom')
w('SH.STA.BASS.ZS', 'Access to basic sanitation', 'share of people with at least basic toilets and sanitation', P, 'WHO/UNICEF via World Bank', dirs='bottom')
w('SH.STA.ODFC.ZS', 'Open defecation', 'share of people with no toilet to use', P, 'WHO/UNICEF via World Bank', dirs='top')
w('SH.H2O.SMDW.ZS', 'Safely managed drinking water', 'share of people with safe drinking water at home, available when needed', P, 'WHO/UNICEF via World Bank', dirs='bottom', max_missing=20)
w('SN.ITK.DEFC.ZS', 'Undernourishment', 'share of people who do not get enough calories', P, 'FAO via World Bank', dirs='top', max_missing=10)
w('SP.ADO.TFRT', 'Teenage birth rate', 'number of births per 1,000 girls aged 15–19', '{1} per 1,000', UN)
w('SP.DYN.CONU.ZS', 'Contraceptive use', 'share of married women using any contraception', P, UN, max_missing=20)
w('SP.DYN.TO65.MA.ZS', 'Men surviving to 65', 'share of newborn boys expected to reach 65', P, UN)
w('HD_HCIP_HLTH_TO', 'Human capital: health score', 'health score in the Human Capital Index Plus (0–50)', '{1}')

o('share-of-adults-defined-as-obese', 'Adult obesity', 'share of adults who are obese', P, 'WHO', 'obesity_among_adults__bmi__gt__30_kg_m2__crude_estimate__pct__sex_both_sexes__age_group_18plus__years_of_age')
_ob = owid('obesity-in-men-vs-obesity-in-women', 'obesity_among_adults__bmi__gt__30_kg_m2__age_standardized_estimate__pct__sex_male__age_group_18plus__years_of_age')
_of = owid('obesity-in-men-vs-obesity-in-women', 'obesity_among_adults__bmi__gt__30_kg_m2__age_standardized_estimate__pct__sex_female__age_group_18plus__years_of_age')
_y = _ob.columns.max()
M.append(Metric('Obesity among women', 'age-adjusted share of women who are obese', _of[_y].to_dict(), P, f'WHO via Our World in Data, {_y}', family='Adult obesity'))
M.append(Metric('Obesity gap between women and men', 'obesity rate among women minus the rate among men', (_of[_y] - _ob[_y]).to_dict(), '{1} points', f'WHO via Our World in Data, {_y}', dirs='top'))
o('share-of-adults-defined-as-obese', 'Rise in adult obesity since 1990', 'rise in the share of adults who are obese since 1990', '+{1} points', 'WHO', dirs='top')
_c = owid('share-of-adults-defined-as-obese')
M[-1].values = (_c[_c.columns.max()] - _c[1990]).dropna().to_dict()
M[-1].source = f'WHO via Our World in Data, 1990–{_c.columns.max()}'
o('healthy-life-expectancy-at-birth', 'Healthy life expectancy', 'number of years a newborn can expect to live in good health', '{1} years', 'WHO')
o('hypertension-adults-30-79', 'High blood pressure', 'share of adults aged 30–79 with high blood pressure', P, 'WHO')
o('death-rate-from-cancer', 'Cancer deaths', 'number of cancer deaths per 100,000 people', R, 'WHO')
o('death-rate-from-ischaemic-heart-disease-who-ghe-age-standardized', 'Heart disease deaths', 'age-adjusted death rate from coronary heart disease', R, 'WHO')
o('death-rate-from-strokes-who', 'Stroke deaths', 'age-adjusted death rate from strokes', R, 'WHO')
o('death-rate-from-alzheimers-other-dementias-ghe', 'Dementia deaths', 'number of deaths from dementia per 100,000 people', R, 'WHO')
o('incidence-of-malaria', 'Malaria cases per person', 'number of malaria cases per 1,000 people at risk', '{1} per 1,000', 'WHO', dirs='top', missing_note=False)
o('number-of-deaths-from-malaria-ghe', 'Malaria deaths', 'number of deaths from malaria in a year', '{h}', 'WHO', dirs='top', scopes=('world', 'africa', 'asia'))
o('death-rate-from-falls', 'Deaths from falls', 'number of deaths from falls per 100,000 people', R, 'WHO')
o('death-rate-from-fires-and-burns-who', 'Deaths from fires and burns', 'number of deaths from fires and burns per 100,000 people', '{2} per 100,000', 'WHO')
o('death-rate-from-drowning-ghe', 'Drowning', 'number of drowning deaths per 100,000 people', '{2} per 100,000', 'WHO')
o('death-rates-from-drug-use-disorders-who', 'Drug deaths', 'number of deaths from drug use disorders per 100,000 people', '{2} per 100,000', 'WHO')
o('death-rate-from-snakebite-envenoming', 'Snakebite deaths', 'age-adjusted death rate from venomous snakebites', '{2} per 100,000', 'IHME', dirs='top', missing_note=False)
o('dentistry-personnel-per-1000', 'Dentists per person', 'number of dentists for every 1,000 people', '{2} per 1,000', 'WHO', max_missing=10)
o('pharmaceutical-personnel-per-1000', 'Pharmacists per person', 'number of pharmacists for every 1,000 people', '{2} per 1,000', 'WHO', max_missing=10)
o('average-height-of-men', 'Average height of men', 'average height of men born in 1996', '{1} cm', 'NCD-RisC', since=1996, adj=('Tallest', 'Shortest'))
o('average-height-of-women', 'Average height of women', 'average height of women born in 1996', '{1} cm', 'NCD-RisC', since=1996, adj=('Tallest', 'Shortest'))
o('difference-in-female-and-male-life-expectancy-at-birth', 'Life expectancy gap between women and men', 'number of extra years that women live compared with men', '{1} years', 'UN')
o('beer-consumption-per-person', 'Beer drinking', 'amount of alcohol drunk as beer per person aged 15 and over', '{2} litres of alcohol', 'WHO', dirs='top')
o('number-of-tuberculosis-cases', 'New tuberculosis cases', 'number of people falling ill with tuberculosis in a year', '{h}', 'WHO', dirs='top')
g('NCD_PAC', 'Physical inactivity', 'share of adults who do not get enough exercise', P)
g('WHOSIS_000015', 'Life expectancy at 60', 'number of years a 60-year-old can expect to go on living', '{1} years')
g('SA_0000001739', 'Binge drinking', 'share of people aged 15 and over who drank heavily in the past month', P, dirs='top')
g('WHS4_115', 'Caesarean births', 'share of births by caesarean section', P, sex=None, since=2010, max_missing=18)
_deaths = pd.read_csv(fetch('https://ourworldindata.org/grapher/cumulative-covid-deaths-region.csv?csvType=full&useColumnShortNames=true', 'owid_cumulative-covid-deaths-region.csv'))
_deaths = _deaths[_deaths.code.isin(ISO3)].groupby('code').total_deaths.max()
_deaths.index = _deaths.index.map(ISO3)
_pop = wb('SP.POP.TOTL')[2021]
M.append(Metric('COVID-19 death rate', 'number of confirmed COVID-19 deaths per million people', (_deaths / _pop * 1e6).dropna().to_dict(), '{0} per million', 'WHO via Our World in Data, 2020 onwards', dirs='top'))

if __name__ == '__main__':
    build('health', M)
