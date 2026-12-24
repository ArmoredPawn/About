"""Education topics: UNESCO Institute for Statistics, World Bank, OECD PISA and Our World in Data."""
import json
import pandas as pd
from kit import ISO3, Metric, build, fetch, latest, owid, wb

M = []


# Returns that cannot be right (one-off partial counts), found by reading each country's own series
BAD = {'PTRHC.02': ['PK', 'SE'], 'XGDP.5T8.FSGOV': ['ZW'], 'GER.1': ['SO'], 'GER.2T3': ['SO'], 'X.US.FSGOV': ['VE'], 'GER.5T8': ['TV'],
       '25053': ['TV'], 'SLE.5T8': ['TV'], 'PTRHC.2T3': ['SS'], 'FOSGP.5T8.F400': ['KI'], '26420': ['TG'], '26637': ['TG'], 'MSEP.5T8': ['MV']}


def uis(code):
    """UNESCO UIS series as a frame: rows = ISO2, columns = years."""
    rows = json.loads(fetch(f'https://api.uis.unesco.org/api/public/data/indicators?indicator={code}', f'uis_{code}.json').read_text('utf8'))['records']
    d = pd.DataFrame([r for r in rows if r['geoUnit'] in ISO3 and r['value'] is not None])
    d['c'] = d.geoUnit.map(ISO3)
    d = d[~d.c.isin(BAD.get(code, []))]
    return d.pivot_table(index='c', columns='year', values='value', aggfunc='first')


def steady(frame, factor=2.2):
    """Blank years far from a country's own typical value: UNESCO's files hold some incomplete returns."""
    typical = frame.median(axis=1)
    enough = frame.notna().sum(axis=1) >= 3
    ratio = frame.div(typical, axis=0)
    return frame.where(~(enough & (typical > 0)).values[:, None] | ((ratio > 1 / factor) & (ratio < factor)))


def add(frame, title, what, fmt, src, since=2013, drop=(), clean=False, **kw):
    """drop: countries whose figure is plainly incomplete; clean: apply steady()."""
    frame = frame[[y for y in frame.columns if y >= since]].drop(index=['VA', *drop], errors='ignore')
    vals, when = latest(steady(frame) if clean else frame, since)
    kw.setdefault('max_missing', 14)
    M.append(Metric(title, what, vals, fmt, f'{src}, {when}', **kw))


def u(code, title, what, fmt, **kw):
    f = uis(code) * kw.pop('scale', 1)
    if kw.pop('positive', False):   # a zero here is a missing return, not a fact
        f = f[f > 0]
    add(f, title, what, fmt, 'UNESCO', **{'clean': True, **kw})


def w(code, title, what, fmt, src='UNESCO via World Bank', db='WDI', **kw):
    add(wb(code, db), title, what, fmt, src, **kw)


def o(slug, title, what, fmt, src, col=None, **kw):
    add(owid(slug, col), title, what, fmt, f'{src} via Our World in Data', **kw)


P, Y, H = '{1}%', '{1} years', '{h}'
BIG = ('Biggest', 'Smallest')

# Years of schooling and what adults have completed
o('years-of-schooling', 'Average years of schooling', 'average number of years adults spent at school', Y, 'UNDP')
u('SLE.1T8', 'Expected years of education', 'number of years a child starting school can expect to stay in education', Y)
u('SLE.02', 'Expected years of preschool', 'number of years a child can expect to spend in preschool', '{2} years')
u('SLE.5T8', 'Expected years at university', 'number of years a young person can expect to spend in higher education', '{2} years')
w('SE.PRM.CUAT.ZS', 'Adults who finished primary school', 'share of adults aged 25 and over who completed primary school', P, dirs='bottom')
w('SE.SEC.CUAT.LO.ZS', 'Adults who finished lower secondary school', 'share of adults aged 25 and over who completed lower secondary school', P)
w('SE.SEC.CUAT.UP.ZS', 'Adults who finished high school', 'share of adults aged 25 and over who completed upper secondary school', P)
w('SE.TER.CUAT.BA.ZS', 'Adults with a degree', 'share of adults aged 25 and over with at least a bachelor’s degree', P)
w('SE.TER.CUAT.MS.ZS', 'Adults with a master’s degree', 'share of adults aged 25 and over with at least a master’s degree', P, dirs='top')
w('SE.TER.CUAT.DO.ZS', 'Adults with a doctorate', 'share of adults aged 25 and over with a doctorate', '{2}%', dirs='top')
w('SE.TER.CUAT.BA.FE.ZS', 'Women with a degree', 'share of women aged 25 and over with at least a bachelor’s degree', P, family='Adults with a degree')
_deg = wb('SE.TER.CUAT.BA.FE.ZS') - wb('SE.TER.CUAT.BA.MA.ZS')
add(_deg, 'Graduate gap: women ahead of men', 'gap between the share of women and the share of men with a degree', '{1} points', 'UNESCO via World Bank', dirs='top', adj=BIG)
add(-_deg, 'Graduate gap: men ahead of women', 'gap between the share of men and the share of women with a degree', '{1} points', 'UNESCO via World Bank', dirs='top', adj=BIG)

# Literacy: rich countries stopped measuring it (nearly everyone reads), so they cannot belong in these lists
RICH = 'Many rich countries no longer measure literacy and are left out.'
w('SE.ADT.LITR.ZS', 'Adult literacy rate', 'share of people aged 15 and over who can read and write', P, dirs='bottom', since=2000, missing_note=False, note=RICH)
w('SE.ADT.1524.LT.ZS', 'Youth literacy rate', 'share of people aged 15 to 24 who can read and write', P, dirs='bottom', since=2000, missing_note=False, note=RICH)
u('LR.AG65T99', 'Literacy among older people', 'share of people aged 65 and over who can read and write', P, dirs='bottom', since=2000, missing_note=False, note=RICH)
w('SE.ADT.LITR.FE.ZS', 'Female literacy rate', 'share of women who can read and write', P, dirs='bottom', since=2000, missing_note=False, note=RICH, family='Adult literacy rate')
add(wb('SE.ADT.LITR.MA.ZS') - wb('SE.ADT.LITR.FE.ZS'), 'Literacy gap between men and women', 'gap between the literacy rates of men and women', '{1} points', 'UNESCO via World Bank', dirs='top', adj=BIG, since=2000, missing_note=False, note=RICH)
u('ILLPOP.AG15T99', 'Adults who cannot read', 'number of adults who cannot read and write', H, dirs='top', since=2000, missing_note=False, note=RICH)

# Enrolment
w('SE.PRE.ENRR', 'Preschool enrolment', 'number of children in preschool as a share of the preschool age group', '{0}%', note='Can pass 100%.', since=2008)
u('NERA.AGM1.CP', 'Learning before primary school', 'share of children in organised learning the year before primary school', P, dirs='bottom')
u('GER.1', 'Primary school enrolment', 'number of primary pupils as a share of the primary age group', '{0}%', note='Can pass 100%.')
u('GER.2T3', 'Secondary school enrolment', 'number of secondary pupils as a share of the secondary age group', '{0}%', note='Can pass 100%.')
u('GER.5T8', 'University enrolment', 'number of students in higher education as a share of the university age group', '{0}%', note='Can pass 100%.')
w('SE.ENR.TERT.FM.ZS', 'Women per man at university', 'number of female students in higher education for every male student, adjusted for population', '{2}')
w('SE.ENR.SECO.FM.ZS', 'Girls per boy at secondary school', 'number of girls in secondary school for every boy, adjusted for population', '{2}')
w('SE.ENR.PRIM.FM.ZS', 'Girls per boy at primary school', 'number of girls in primary school for every boy, adjusted for population', '{2}', dirs='bottom')
u('ETOIP.02.PR', 'Private preschools', 'share of preschool children in private schools', P, note='Includes private schools paid for by the state.')
u('ETOIP.1.PR', 'Private primary schools', 'share of primary pupils in private schools', P, note='Includes private schools paid for by the state.')
u('ETOIP.2T3.PR', 'Private secondary schools', 'share of secondary pupils in private schools', P, note='Includes private schools paid for by the state.')
u('ETOIP.5T8.PR', 'Private universities', 'share of higher education students in private institutions', P, note='Includes private schools paid for by the state.')
u('GTVP.2T3.V', 'Vocational schooling', 'share of secondary students in vocational courses', P, dirs='top')
u('GTVP.3.V', 'Vocational upper secondary schooling', 'share of upper secondary students in vocational courses', P, dirs='top', family='Vocational schooling')
u('OAEPG.1', 'Pupils too old for their class', 'share of primary pupils at least two years older than their class should be', P, dirs='top', since=2008)
u('PRYA.FRM.12MO.AG15T24', 'Young people in education', 'share of people aged 15 to 24 in formal education or training', P, max_missing=18)

# Sizes
_pop = wb('SP.POP.TOTL')
u('20062', 'Primary school pupils', 'number of children in primary school', H, dirs='top')
u('20082', 'Secondary school students', 'number of students in secondary school', H, dirs='top')
u('25053', 'University students', 'number of students in higher education', H, dirs='top')
u('25052', 'Doctoral students', 'number of students studying for a doctorate', H, dirs='top')
u('20162', 'Primary school teachers', 'number of primary school teachers', H, dirs='top')
u('20182', 'Secondary school teachers', 'number of secondary school teachers', H, dirs='top')
u('25003', 'University teachers', 'number of teachers in higher education', H, dirs='top')


def per_head(code, title, what, scale, fmt, **kw):
    f = uis(code)
    p = _pop.reindex(columns=f.columns.union(_pop.columns)).ffill(axis=1)
    add(f / p[f.columns] * scale, title, what, fmt, 'UNESCO and World Bank', clean=True, **kw)


per_head('25053', 'University students per person', 'number of higher education students per 1,000 people', 1000, '{1} per 1,000')
per_head('25052', 'Doctoral students per person', 'number of doctoral students per 100,000 people', 1e5, '{1} per 100,000', dirs='top')
per_head('20162', 'Primary teachers per person', 'number of primary school teachers per 1,000 people', 1000, '{2} per 1,000')
per_head('20182', 'Secondary teachers per person', 'number of secondary school teachers per 1,000 people', 1000, '{2} per 1,000')

# Finishing school and missing out
u('CR.MOD.1', 'Finishing primary school', 'share of children who complete primary school', P, dirs='bottom')
u('CR.MOD.2', 'Finishing lower secondary school', 'share of young people who complete lower secondary school', P, dirs='bottom')
u('CR.MOD.3', 'Finishing high school', 'share of young people who complete upper secondary school', P)
u('SR.1.GLAST.CP', 'Staying to the end of primary school', 'share of children starting primary school who reach the last year', P, dirs='bottom', since=2012)
u('ROFST.MOD.1', 'Children out of primary school', 'share of primary-age children who are not in school', P, dirs='top')
u('ROFST.MOD.2', 'Young teenagers out of school', 'share of lower secondary age children who are not in school', P, dirs='top')
u('ROFST.MOD.3', 'Older teenagers out of school', 'share of upper secondary age teenagers who are not in school', P)
u('OFST.1T3.CP', 'Number of children out of school', 'number of children and teenagers of school age who are not in school', H, dirs='top')
u('REPR.1.CP', 'Repeating a year at primary school', 'share of primary pupils who have to repeat a year', P, dirs='top', since=2014)
w('SE.SEC.PROG.ZS', 'Moving on to secondary school', 'share of final-year primary pupils who move on to secondary school', P, dirs='bottom', since=2012)
w('SE.LPV.PRIM', 'Learning poverty', 'share of 10-year-olds who cannot read and understand a simple text', P, 'World Bank', since=2005, max_missing=20)

# Teachers and classes
u('PTRHC.02', 'Pupils per preschool teacher', 'number of preschool children for every teacher', '{1}')
u('PTRHC.1', 'Pupils per primary teacher', 'number of primary pupils for every teacher', '{1}')
u('PTRHC.2T3', 'Pupils per secondary teacher', 'number of secondary students for every teacher', '{1}')
w('SE.TER.ENRL.TC.ZS', 'Students per university teacher', 'number of university students for every teacher', '{1}')
u('FTP.02', 'Female preschool teachers', 'share of preschool teachers who are women', P, dirs='bottom')
u('FTP.1', 'Female primary teachers', 'share of primary school teachers who are women', P)
u('FTP.2T3', 'Female secondary teachers', 'share of secondary school teachers who are women', P)
u('FTP.5T8', 'Female university teachers', 'share of higher education teachers who are women', P)
u('TRTP.1', 'Trained primary teachers', 'share of primary teachers with the required training', P, dirs='bottom', since=2008)
u('TRTP.2T3', 'Trained secondary teachers', 'share of secondary teachers with the required training', P, dirs='bottom', since=2008)

# School buildings
u('SCHBSP.1.WELEC', 'Primary schools with electricity', 'share of primary schools with electricity', P, dirs='bottom')
u('SCHBSP.1.WINTERN', 'Primary schools with internet', 'share of primary schools with internet for teaching', P, dirs='bottom', max_missing=20)
u('SCHBSP.1.WCOMPUT', 'Primary schools with computers', 'share of primary schools with computers for teaching', P, dirs='bottom', max_missing=20)
u('SCHBSP.1.WWATA', 'Primary schools with drinking water', 'share of primary schools with basic drinking water', P, dirs='bottom', max_missing=20)
u('SCHBSP.1.WWASH', 'Primary schools with handwashing', 'share of primary schools with basic handwashing facilities', P, dirs='bottom', max_missing=20)
u('SCHBSP.3.WINTERN', 'High schools with internet', 'share of upper secondary schools with internet for teaching', P, dirs='bottom', max_missing=20)

# Money
w('SE.XPD.TOTL.GD.ZS', 'Education spending as a share of GDP', 'government spending on education as a share of GDP', P, clean=True, drop=['NG', 'ZW'], since=2008)
w('SE.XPD.TOTL.GB.ZS', 'Education share of the government budget', 'share of government spending that goes on education', P, since=2008)
u('X.US.FSGOV', 'Government education spending', 'government spending on education in a year', '${h}', scale=1e6, dirs='top')
_x = uis('X.US.FSGOV') * 1e6
add(_x / _pop.reindex(columns=_x.columns), 'Education spending per person', 'government spending on education per person', '${h}', 'UNESCO and World Bank')
u('XGDP.5T8.FSGOV', 'University spending as a share of GDP', 'government spending on higher education as a share of GDP', '{2}%', dirs='top', since=2008)
u('XGDP.02.FSGOV', 'Preschool spending as a share of GDP', 'government spending on preschools as a share of GDP', '{2}%', dirs='top', since=2008)
w('SE.XPD.PRIM.PC.ZS', 'Spending per primary pupil', 'government spending per primary pupil as a share of GDP per person', P, since=2008)
w('SE.XPD.TERT.ZS', 'University share of education spending', 'share of government education spending that goes to higher education', P, since=2008)
w('SE.XPD.PRIM.ZS', 'Primary share of education spending', 'share of government education spending that goes to primary schools', P, since=2008)
u('ODAFLOW.VOLUMESCHOLARSHIP', 'Scholarship aid received', 'amount of foreign aid received for scholarships', '${h}', dirs='top', missing_note=False, adj=('Largest', 'Smallest'))

# Study abroad
_since = dict(since=2015, dirs='top', max_missing=16)
_origin = dict(since=2015, dirs='top', missing_note=False, note='No figures from China, Taiwan, Singapore or the UAE.')
u('26637', 'International students hosted', 'number of students from abroad in higher education', H, **_since)
u('MSEP.5T8', 'International students as a share', 'share of higher education students who come from abroad', P, since=2016)
u('OE.5T8.40510', 'Students who study abroad', 'number of university students studying in another country', H, dirs='top')
u('MOR.5T8.40510', 'Share of students who go abroad', 'number of students abroad compared with students at home', P, note='Can pass 100%.')
u('MENF.5T8', 'Net gain of international students', 'number of foreign students arriving minus students leaving', H, dirs='top')
for code, who in (('26420', 'Africa'), ('26519', 'Asia'), ('26571', 'Europe')):
    u(code, f'Students hosted from {who}', f'number of university students from {who} studying in the country', H, scopes=('world', 'europe'), **_origin)
for code, title, who in (
        ('26528', 'Chinese', 'China'), ('26533', 'Indian', 'India'), ('26458', 'Nigerian', 'Nigeria'), ('26503', 'American', 'the United States'),
        ('26585', 'German', 'Germany'), ('26584', 'French', 'France'), ('26568', 'Vietnamese', 'Vietnam'), ('26508', 'Brazilian', 'Brazil'),
        ('26604', 'Russian', 'Russia'), ('26561', 'Syrian', 'Syria'), ('26552', 'Nepali', 'Nepal'), ('26454', 'Moroccan', 'Morocco')):
    u(code, f'{title} students abroad', f'number of university students from {who}', H, scopes=('world',), adj=('Largest', 'Smallest'),
      **{**_origin, 'note': 'No figures from Japan, Taiwan, Singapore or the UAE.' if title == 'Chinese' else _origin['note']})

# What graduates study
for code, subj, what in (
        ('F500600700', 'science and engineering', 'science, technology, engineering or maths'), ('F600', 'computing', 'computing and information technology'),
        ('F700', 'engineering', 'engineering, manufacturing or construction'), ('F900', 'health and welfare', 'medicine, health or social care'),
        ('F110', 'education', 'teaching or education'), ('F200', 'arts and humanities', 'the arts or humanities'),
        ('F400', 'business and law', 'business, administration or law'), ('F800', 'farming', 'agriculture, forestry, fisheries or veterinary science'),
        ('F300', 'social sciences', 'social sciences, journalism or information'), ('F500', 'natural sciences', 'natural sciences, maths or statistics')):
    u(f'FOSGP.5T8.{code}', f'Graduates in {subj}', f'share of graduates who studied {what}', P, positive=True, max_missing=20)
o('share-graduates-stem-female', 'Women among science graduates', 'share of science, technology, engineering and maths graduates who are women', P, 'UNESCO', max_missing=20)

# Test scores
_pisa = 'average-performance-of-15-year-olds-in-mathematics-reading-and-science'
_kw = dict(missing_note=False, note='Only countries that took part in the tests count.', scopes=('world', 'asia', 'europe', 'americas'), since=2022)
o(_pisa, 'PISA maths score', 'average PISA test score in maths among 15-year-olds', '{0}', 'OECD', 'pisa_math_all_average', **_kw)
o(_pisa, 'PISA reading score', 'average PISA test score in reading among 15-year-olds', '{0}', 'OECD', 'pisa_reading_all_average', **_kw)
o(_pisa, 'PISA science score', 'average PISA test score in science among 15-year-olds', '{0}', 'OECD', 'pisa_science_all_average', **_kw)
_r = 'pisa-mean-performance-on-the-reading-scale-by-sex'
add(owid(_r, 'pisa_reading_average_girls') - owid(_r, 'pisa_reading_average_boys'), 'Reading gap between girls and boys', 'lead of girls over boys in the PISA reading test', '{0} points', 'OECD via Our World in Data', adj=BIG, **_kw)
_m = 'pisa-mean-performance-on-the-mathematics-scale-by-sex'
add(owid(_m, 'pisa_math_average_boys') - owid(_m, 'pisa_math_average_girls'), 'Maths gap between boys and girls', 'lead of boys over girls in the PISA maths test', '{0} points', 'OECD via Our World in Data', dirs='top', adj=BIG, **_kw)
o('average-harmonized-learning-outcome-scores', 'School test scores worldwide', 'average school test score on a scale that lets countries be compared', '{0}', 'World Bank', since=2017)

# Freedom
o('academic-freedom-index', 'Academic freedom', 'score (0 to 1) for how free universities, teachers and researchers are', '{2}', 'V-Dem')

if __name__ == '__main__':
    build('education', M)
