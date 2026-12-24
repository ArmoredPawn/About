"""Energy topics: Ember electricity data, Our World in Data energy and CO2, and World Bank."""
import pandas as pd
from kit import CACHE, ISO3, Metric, build, latest, owid, wb

M = []
MOST = ('Most', 'Fewest')
PCT = '{1}%'
TWH = '{h} TWh'
GW = '{1} GW'
MT = '{h} Mt'


def ember_frame(source, col):
    sub = _ember[(_ember['Electricity source'] == source) & _ember[col].notna()]
    if sub.empty:
        raise KeyError(f'Missing Ember series: {source} / {col}')
    out = sub.pivot_table(index='c', columns='Year', values=col, aggfunc='first')
    out.columns = [int(y) for y in out.columns]
    return out


_ember = pd.read_csv(
    CACHE / 'ember_yearly.csv',
    usecols=['ISO 3 code', 'Year', 'Area type', 'Electricity source', 'Generation (TWh)',
             'Share of generation (%)', 'Capacity (GW)', 'Emissions (MtCO2e)', 'Emissions intensity (gCO2e/kWh)'],
)
_ember = _ember[(_ember['Area type'] == 'Country or economy') & _ember['ISO 3 code'].isin(ISO3)].copy()
_ember['c'] = _ember['ISO 3 code'].map(ISO3)

_oe = pd.read_csv(CACHE / 'owid_energy_data.csv')
_oe = _oe[_oe['iso_code'].isin(ISO3)].copy()
_oe['c'] = _oe['iso_code'].map(ISO3)

_co2 = pd.read_csv(CACHE / 'owid_co2_data.csv')
_co2 = _co2[_co2['iso_code'].isin(ISO3)].copy()
_co2['c'] = _co2['iso_code'].map(ISO3)


def oe_frame(col):
    sub = _oe[_oe[col].notna()]
    out = sub.pivot_table(index='c', columns='year', values=col, aggfunc='first')
    out.columns = [int(y) for y in out.columns]
    return out


def co2_frame(col):
    sub = _co2[_co2[col].notna()]
    out = sub.pivot_table(index='c', columns='year', values=col, aggfunc='first')
    out.columns = [int(y) for y in out.columns]
    return out


def add_ember(source, col, title, what, fmt, since=2019, **kw):
    try:
        vals, when = latest(ember_frame(source, col), since=since)
    except KeyError:
        return
    M.append(Metric(title, what, vals, fmt, f'Ember, {when}', **kw))


def add_oe(col, title, what, fmt, src='Energy Institute via Our World in Data', since=2018, **kw):
    if col not in _oe.columns:
        return
    vals, when = latest(oe_frame(col), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def add_co2(col, title, what, fmt, src='Global Carbon Project via Our World in Data', since=2018, **kw):
    if col not in _co2.columns:
        return
    vals, when = latest(co2_frame(col), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def add_wb(code, title, what, fmt, src='World Bank', since=2015, **kw):
    vals, when = latest(wb(code), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def add_owid(slug, title, what, fmt, src, col=None, since=2015, **kw):
    vals, when = latest(owid(slug, col), since=since)
    M.append(Metric(title, what, vals, fmt, f'{src} via Our World in Data, {when}', **kw))


# ---------- Ember electricity: generation (TWh) ----------
EMBER_GEN = [
    ('Solar', 'Solar electricity output', 'electricity generated from solar power in a year', 'top'),
    ('Wind', 'Wind electricity output', 'electricity generated from wind power in a year', 'top'),
    ('Hydro', 'Hydropower output', 'electricity generated from hydropower in a year', 'top'),
    ('Bioenergy', 'Bioenergy electricity', 'electricity generated from bioenergy in a year', 'top'),
    ('Nuclear', 'Nuclear electricity output', 'electricity generated from nuclear power in a year', 'top'),
    ('Coal', 'Coal electricity output', 'electricity generated from coal in a year', 'top'),
    ('Gas', 'Gas electricity output', 'electricity generated from natural gas in a year', 'top'),
    ('Other fossil', 'Oil and other fossil power', 'electricity generated from oil and other fossil fuels in a year', 'top'),
    ('Wind and solar', 'Wind and solar electricity', 'electricity generated from wind and solar power combined in a year', 'top'),
    ('Clean', 'Clean electricity output', 'electricity generated from low-carbon sources in a year', 'top'),
    ('Fossil', 'Fossil fuel electricity', 'electricity generated from fossil fuels in a year', 'top'),
    ('Renewables', 'Renewable electricity output', 'electricity generated from renewable sources in a year', 'top'),
    ('Total generation', 'Total electricity output', 'electricity generated from all sources in a year', 'both'),
    ('Demand', 'Electricity demand', 'total electricity consumed in a year', 'both'),
]
for src_name, title, what, d in EMBER_GEN:
    add_ember(src_name, 'Generation (TWh)', title, what, TWH, dirs=d, missing_note=False if src_name in ('Nuclear', 'Coal', 'Wind', 'Solar', 'Hydro', 'Bioenergy', 'Gas') else True)

# ---------- Ember electricity: share of generation (%) ----------
EMBER_SHARE = [
    ('Solar', 'Solar share of electricity', 'share of electricity generated from solar power', 'top'),
    ('Wind', 'Wind share of electricity', 'share of electricity generated from wind power', 'top'),
    ('Hydro', 'Hydro share of electricity', 'share of electricity generated from hydropower', 'top'),
    ('Bioenergy', 'Bioenergy share of electricity', 'share of electricity generated from bioenergy', 'top'),
    ('Nuclear', 'Nuclear share of electricity', 'share of electricity generated from nuclear power', 'top'),
    ('Coal', 'Coal share of electricity', 'share of electricity generated from coal', 'top'),
    ('Gas', 'Gas share of electricity', 'share of electricity generated from natural gas', 'top'),
    ('Wind and solar', 'Wind and solar share of power', 'share of electricity generated from wind and solar combined', 'top'),
    ('Clean', 'Clean electricity share', 'share of electricity generated from low-carbon sources', 'both'),
    ('Fossil', 'Fossil share of electricity', 'share of electricity generated from fossil fuels', 'both'),
    ('Renewables', 'Renewable electricity share', 'share of electricity generated from renewable sources', 'both'),
    ('Other fossil', 'Oil share of electricity', 'share of electricity generated from oil and other fossil fuels', 'top'),
]
for src_name, title, what, d in EMBER_SHARE:
    add_ember(src_name, 'Share of generation (%)', title, what, PCT, dirs=d, max_missing=10)

# ---------- Ember electricity: installed capacity (GW) ----------
for src_name, title, what in [
    ('Solar', 'Installed solar capacity', 'installed solar power capacity'),
    ('Wind', 'Installed wind capacity', 'installed wind power capacity'),
    ('Hydro', 'Hydropower capacity', 'installed hydropower capacity'),
    ('Nuclear', 'Nuclear power capacity', 'installed nuclear power capacity'),
    ('Coal', 'Coal power capacity', 'installed coal power plant capacity'),
    ('Gas', 'Gas power capacity', 'installed natural gas power plant capacity'),
    ('Bioenergy', 'Bioenergy power capacity', 'installed bioenergy power capacity'),
    ('Renewables', 'Renewable power capacity', 'installed renewable power capacity'),
    ('Fossil', 'Fossil power capacity', 'installed fossil fuel power capacity'),
    ('Total generation', 'Total power capacity', 'total installed electricity generating capacity'),
]:
    add_ember(src_name, 'Capacity (GW)', title, what, '{h} GW', dirs='top', missing_note=False if src_name in ('Nuclear', 'Coal', 'Wind', 'Solar', 'Hydro', 'Bioenergy', 'Gas') else True)

# ---------- Ember electricity: emissions and carbon intensity ----------
add_ember('Total generation', 'Emissions (MtCO2e)', 'Power sector emissions', 'greenhouse gas emissions from electricity generation in a year', MT, dirs='top', max_missing=10)
add_ember('Coal', 'Emissions (MtCO2e)', 'Emissions from coal power', 'greenhouse gas emissions from coal power plants in a year', MT, dirs='top', missing_note=False)
add_ember('Gas', 'Emissions (MtCO2e)', 'Emissions from gas power', 'greenhouse gas emissions from gas power plants in a year', MT, dirs='top', missing_note=False)
add_ember('Total generation', 'Emissions intensity (gCO2e/kWh)', 'Carbon intensity of electricity', 'average greenhouse gas emitted per kWh of electricity', '{0} g/kWh', dirs='both', max_missing=10)

# ---------- OWID Energy: primary energy, oil, gas, coal ----------
add_oe('primary_energy_consumption', 'Primary energy use', 'total primary energy consumed in a year', TWH, dirs='both', max_missing=10)
add_oe('energy_per_capita', 'Energy use per person', 'primary energy consumed per person in a year', '{h} kWh', dirs='both', max_missing=10)
add_oe('energy_per_gdp', 'Energy intensity of GDP', 'energy used per international dollar of GDP', '{2} kWh/$', dirs='both', max_missing=14)
add_oe('per_capita_electricity', 'Electricity use per person', 'electricity generated per person in a year', '{h} kWh', dirs='both', max_missing=10)
add_oe('electricity_demand_per_capita', 'Electricity demand per person', 'electricity consumed per person in a year', '{h} kWh', dirs='both', max_missing=10)
add_oe('electricity_share_energy', 'Electricity share of energy', 'share of total energy use that comes from electricity', PCT, dirs='both', max_missing=14)
add_oe('net_elec_imports', 'Net electricity imports', 'electricity imported minus exported in a year', TWH, dirs='both', max_missing=14)
add_oe('net_elec_imports_share_demand', 'Electricity import share', 'share of electricity demand met by net imports', PCT, dirs='both', max_missing=14)

add_oe('oil_production', 'Oil output', 'crude oil and other petroleum produced in a year', TWH, dirs='top', missing_note=False)
add_oe('oil_prod_per_capita', 'Oil output per person', 'oil produced per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('oil_consumption', 'Oil use', 'oil consumed in a year', TWH, dirs='top', max_missing=25)
add_oe('oil_energy_per_capita', 'Oil use per person', 'oil consumed per person in a year', '{h} kWh', dirs='both', max_missing=25)
add_oe('oil_share_energy', 'Oil share of energy', 'share of primary energy coming from oil', PCT, dirs='both', max_missing=25)

add_oe('gas_production', 'Natural gas output', 'natural gas produced in a year', TWH, dirs='top', missing_note=False)
add_oe('gas_prod_per_capita', 'Gas output per person', 'natural gas produced per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('gas_consumption', 'Natural gas use', 'natural gas consumed in a year', TWH, dirs='top', max_missing=25)
add_oe('gas_energy_per_capita', 'Gas use per person', 'natural gas consumed per person in a year', '{h} kWh', dirs='both', max_missing=25)
add_oe('gas_share_energy', 'Gas share of energy', 'share of primary energy coming from natural gas', PCT, dirs='top', max_missing=25)

add_oe('coal_production', 'Coal output', 'coal produced in a year', TWH, dirs='top', missing_note=False)
add_oe('coal_prod_per_capita', 'Coal output per person', 'coal produced per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('coal_consumption', 'Coal use', 'coal consumed in a year', TWH, dirs='top', max_missing=25)
add_oe('coal_cons_per_capita', 'Coal use per person', 'coal consumed per person in a year', '{h} kWh', dirs='top', max_missing=25)
add_oe('coal_share_energy', 'Coal share of energy', 'share of primary energy coming from coal', PCT, dirs='top', max_missing=25)

add_oe('fossil_fuel_consumption', 'Fossil fuel consumption', 'total energy from coal, oil and gas in a year', TWH, dirs='top', max_missing=25)
add_oe('fossil_share_energy', 'Fossil share of energy', 'share of primary energy coming from fossil fuels', PCT, dirs='both', max_missing=25)
add_oe('low_carbon_consumption', 'Low-carbon energy use', 'energy from renewables and nuclear in a year', TWH, dirs='top', max_missing=25)
add_oe('low_carbon_share_energy', 'Low-carbon share of energy', 'share of primary energy from renewables and nuclear', PCT, dirs='both', max_missing=25)
add_oe('low_carbon_energy_per_capita', 'Low-carbon energy per person', 'renewable and nuclear energy per person in a year', '{h} kWh', dirs='both', max_missing=25)
add_oe('renewables_consumption', 'Renewable energy use', 'total primary energy from renewables in a year', TWH, dirs='top', max_missing=25)
add_oe('renewables_share_energy', 'Renewable share of energy', 'share of primary energy coming from renewables', PCT, dirs='both', max_missing=25)
add_oe('renewables_energy_per_capita', 'Renewable energy per person', 'renewable energy consumed per person in a year', '{h} kWh', dirs='both', max_missing=25)
add_oe('hydro_energy_per_capita', 'Hydropower per person', 'hydropower electricity per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('solar_elec_per_capita', 'Solar power per person', 'solar electricity generated per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('wind_elec_per_capita', 'Wind power per person', 'wind electricity generated per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('nuclear_elec_per_capita', 'Nuclear power per person', 'nuclear electricity generated per person in a year', '{h} kWh', dirs='top', missing_note=False)
add_oe('biofuel_production', 'Biofuel production', 'biofuels produced in a year', TWH, dirs='top', missing_note=False)
add_oe('biofuel_consumption', 'Biofuel consumption', 'biofuels consumed in a year', TWH, dirs='top', missing_note=False)
add_oe('other_renewable_exc_biofuel_electricity', 'Geothermal and other power', 'electricity from geothermal and other non-bioenergy renewables', TWH, dirs='top', missing_note=False)

# ---------- OWID CO2 and greenhouse gas emissions ----------
add_co2('co2', 'Annual CO2 emissions', 'carbon dioxide emitted from fossil fuels and industry in a year', MT, dirs='both', max_missing=8)
add_co2('co2_per_capita', 'CO2 per person', 'carbon dioxide emitted per person in a year', '{2} t', dirs='both', max_missing=8)
add_co2('co2_per_gdp', 'CO2 per dollar of GDP', 'carbon dioxide emitted per international dollar of GDP', '{3} kg/$', dirs='both', max_missing=12)
add_co2('co2_per_unit_energy', 'CO2 per unit of energy', 'carbon dioxide emitted per kWh of energy used', '{3} kg/kWh', dirs='both', max_missing=12)
add_co2('coal_co2', 'CO2 from coal', 'carbon dioxide emitted from burning coal in a year', MT, dirs='top', missing_note=False)
add_co2('oil_co2', 'CO2 from oil', 'carbon dioxide emitted from burning oil in a year', MT, dirs='top', missing_note=False)
add_co2('gas_co2', 'CO2 from natural gas', 'carbon dioxide emitted from burning natural gas in a year', MT, dirs='top', missing_note=False)
add_co2('cement_co2', 'CO2 from cement', 'carbon dioxide emitted from making cement in a year', MT, dirs='top', missing_note=False)
add_co2('flaring_co2', 'CO2 from gas flaring', 'carbon dioxide emitted from flaring natural gas in a year', MT, dirs='top', missing_note=False)
add_co2('coal_co2_per_capita', 'Coal CO2 per person', 'CO2 from coal per person in a year', '{2} t', dirs='top', missing_note=False)
add_co2('oil_co2_per_capita', 'Oil CO2 per person', 'CO2 from oil per person in a year', '{2} t', dirs='both', max_missing=10)
add_co2('gas_co2_per_capita', 'Gas CO2 per person', 'CO2 from natural gas per person in a year', '{2} t', dirs='top', missing_note=False)
add_co2('consumption_co2', 'Consumption-based CO2', 'CO2 from goods and services consumed, adjusted for trade', MT, dirs='top', max_missing=25)
add_co2('consumption_co2_per_capita', 'Consumption CO2 per person', 'trade-adjusted CO2 per person in a year', '{2} t', dirs='both', max_missing=25)
add_co2('trade_co2', 'Net CO2 in trade', 'CO2 embodied in net imports minus exports', MT, dirs='both', max_missing=25)
add_co2('cumulative_co2', 'Cumulative CO2 emissions', 'total CO2 emitted from fossil fuels and industry since 1750', MT, dirs='top', max_missing=10)
add_co2('cumulative_coal_co2', 'Cumulative coal CO2', 'total CO2 emitted from coal since 1750', MT, dirs='top', missing_note=False)
add_co2('cumulative_oil_co2', 'Cumulative oil CO2', 'total CO2 emitted from oil since 1750', MT, dirs='top', missing_note=False)
add_co2('cumulative_gas_co2', 'Cumulative gas CO2', 'total CO2 emitted from natural gas since 1750', MT, dirs='top', missing_note=False)
add_co2('total_ghg', 'Total greenhouse gases', 'total greenhouse gas emissions including land use in a year', MT, dirs='top', max_missing=8)
add_co2('ghg_per_capita', 'Greenhouse gases per person', 'total greenhouse gas emissions per person in a year', '{2} t', dirs='both', max_missing=8)
add_co2('methane', 'Methane emissions', 'total methane emissions in a year (CO2 equivalent)', MT, dirs='top', max_missing=8)
add_co2('methane_per_capita', 'Methane per person', 'methane emissions per person in a year (CO2 equivalent)', '{2} t', dirs='both', max_missing=8)
add_co2('nitrous_oxide', 'Nitrous oxide emissions', 'total nitrous oxide emissions in a year (CO2 equivalent)', MT, dirs='top', max_missing=8)
add_co2('share_of_temperature_change_from_ghg', 'Share of global warming', 'share of historical global warming caused by a country', '{2}%', dirs='top', max_missing=10)

# ---------- World Bank energy access, efficiency and sector emissions ----------
add_wb('EG.ELC.ACCS.ZS', 'Access to electricity', 'share of people with access to electricity', PCT, 'World Bank', dirs='bottom')
add_wb('EG.ELC.ACCS.RU.ZS', 'Rural electricity access', 'share of rural people with access to electricity', PCT, 'World Bank', dirs='bottom')
add_wb('EG.CFT.ACCS.ZS', 'Clean cooking fuel access', 'share of people using clean fuels for cooking', PCT, 'WHO via World Bank', dirs='bottom')
add_wb('EG.CFT.ACCS.RU.ZS', 'Rural clean cooking access', 'share of rural people using clean fuels for cooking', PCT, 'WHO via World Bank', dirs='bottom')
add_wb('EG.FEC.RNEW.ZS', 'Renewables in final energy', 'share of final energy use coming from renewables', PCT, 'World Bank')
add_wb('EG.USE.PCAP.KG.OE', 'Total energy per person', 'energy use per person (kg of oil equivalent)', '{h} kg', 'IEA via World Bank', max_missing=25)
add_wb('EG.ELC.LOSS.ZS', 'Power grid losses', 'share of electricity lost in transmission and distribution', PCT, 'IEA via World Bank', max_missing=25)
add_wb('EN.GHG.CO2.TR.MT.CE.AR5', 'Transport CO2 emissions', 'CO2 emitted by transport in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CO2.BU.MT.CE.AR5', 'Building CO2 emissions', 'CO2 emitted by buildings and heating in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CO2.IC.MT.CE.AR5', 'Industrial combustion CO2', 'CO2 emitted by burning fuel in industry in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CO2.IP.MT.CE.AR5', 'Industrial process CO2', 'CO2 emitted by chemical and industrial processes in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CO2.FE.MT.CE.AR5', 'Fugitive fuel CO2', 'CO2 leaked or flared during fuel extraction in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CH4.WA.MT.CE.AR5', 'Methane from waste', 'methane emitted by landfills and wastewater in a year', MT, 'EDGAR via World Bank', dirs='top')
add_wb('EN.GHG.CH4.FE.MT.CE.AR5', 'Methane from fossil fuels', 'methane leaked during oil, gas and coal extraction in a year', MT, 'EDGAR via World Bank', dirs='top')

# ---------- Cached OWID EVs, subsidies, reserves and electricity access ----------
for slug, title, what, fmt, src, d, mm in [
    ('electric-car-sales-share', 'Electric car sales share', 'share of new cars sold that are electric', PCT, 'IEA', 'top', 45),
    ('electric-car-stocks', 'Electric cars on the road', 'number of electric cars in use', '{h}', 'IEA', 'top', 45),
    ('share-car-stocks-electric', 'Electric share of cars', 'share of all cars on the road that are electric', PCT, 'IEA', 'top', 45),
    ('fossil-fuel-subsidies-gdp', 'Fossil fuel subsidies (% GDP)', 'fossil fuel subsidies as a share of GDP', PCT, 'IMF', 'top', 15),
    ('fossil-fuel-subsidies-per-capita', 'Fossil fuel subsidies per person', 'fossil fuel subsidies per person in a year', '${h}', 'IMF', 'top', 15),
    ('people-without-electricity-country', 'People without electricity', 'number of people living without electricity', '{h}', 'World Bank', 'top', 15),
    ('traded-energy-share-domestic', 'Net energy imports share', 'net energy imported as a share of energy use', PCT, 'World Bank', 'both', 30),
    ('renewable-electricity-generating-capacity-per-capita', 'Renewable capacity per person', 'installed renewable power capacity per person', '{0} W', 'IRENA', 'top', 15),
    ('coal-proved-reserves', 'Proven coal reserves', 'proven recoverable coal reserves', '{h} t', 'Energy Institute', 'top', 35),
    ('natural-gas-proved-reserves', 'Proven gas reserves', 'proven recoverable natural gas reserves', '{h} m³', 'Energy Institute', 'top', 35),
]:
    try:
        vals, when = latest(owid(slug), since=2018)
        M.append(Metric(title, what, vals, fmt, f'{src} via Our World in Data, {when}', dirs=d, max_missing=mm))
    except Exception:
        pass


if __name__ == '__main__':
    build('energy', M)
