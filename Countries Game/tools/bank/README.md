# Question bank generator

`public/js/bank/data/<theme>.js` is generated from public datasets (World Bank, WHO, UN, Our World in Data, FAO and
others). Each `<theme>.py` lists that theme's metrics; `kit.py` ranks the countries, rejects unfair topics (a tie at
the cut-off, big countries missing, near-duplicates) and writes exactly 500 topics.

    pip install pandas requests
    python health.py            # rebuild one theme
    python show.py health 20    # print 20 random topics to check
    python probe.py <slug>      # see what an Our World in Data chart contains

Downloads (about 1 GB in total) are cached in `.cache/`, or in `$BANK_CACHE` if set. Delete the cache to pick up newer
data. Then run `npm test` in the game folder.
