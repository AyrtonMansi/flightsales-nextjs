"""Build a minimal lookup from the official CASA ZIP. The source stays outside Git."""
import csv
import datetime
import io
import json
from pathlib import Path
import re
import sys
import zipfile

DEST = Path(__file__).resolve().parents[2] / 'launch' / 'registry'
SOURCE = 'https://www.casa.gov.au/aircraft/aircraft-registration/data-files-registered-aircraft'
NAMES = {
    'CESSNA AIRCRAFT COMPANY': 'Cessna', 'PIPER AIRCRAFT CORP': 'Piper',
    'BEECH AIRCRAFT CORP': 'Beechcraft', 'CIRRUS DESIGN CORPORATION': 'Cirrus',
    'ROBINSON HELICOPTER CO': 'Robinson', 'THE BOEING COMPANY': 'Boeing',
    'DE HAVILLAND AIRCRAFT COMPANY': 'de Havilland', 'BELL HELICOPTER CO': 'Bell',
    'BELL HELICOPTER TEXTRON CANADA LIMITED': 'Bell', 'AIR TRACTOR INC': 'Air Tractor',
    'MOONEY AIRCRAFT CORP': 'Mooney', 'AMERICAN CHAMPION AIRCRAFT CORP': 'American Champion',
    'DIAMOND AIRCRAFT INDUSTRIES INC.': 'Diamond', 'PILATUS AIRCRAFT LTD': 'Pilatus',
    'AIRBUS INDUSTRIE': 'Airbus', 'AIRBUS': 'Airbus', 'AIRBUS HELICOPTERS': 'Airbus Helicopters',
    'AMATEUR BUILT AIRCRAFT': '', 'TEXTRON AVIATION INC.': 'Textron Aviation'
}


def category(row):
    frame, engine = row['Airframe'], row['Engtype']
    if frame in ('Glider', 'Motor-Glider'):
        return 'Glider'
    if frame == 'Rotorcraft' and row['Manu'] in ('ROBINSON HELICOPTER CO','BELL HELICOPTER CO',
            'BELL HELICOPTER TEXTRON CANADA LIMITED','AIRBUS HELICOPTERS','EUROCOPTER'):
        return 'Helicopter'
    if frame == 'Power Driven Aeroplane':
        if engine == 'Turboprop':
            return 'Turboprop'
        if engine == 'Piston':
            return {'1':'Single Engine Piston','2':'Multi Engine Piston',
                    '3':'Multi Engine Piston','4':'Multi Engine Piston'}.get(row['engnum'], '')
    return ''  # Never guess a jet size or infer an LSA, gyro or seaplane.


def clean(value):
    return value.strip() if value and len(value) <= 80 and not re.search(r'[<>@\x00-\x1f]', value) else ''


def project(row, date):
    mark = row['Mark'].strip().upper()
    if not re.fullmatch('[A-Z0-9]{3}', mark) or row['suspendstatus'].strip():
        return None
    expiry = row['Regexpirydate'].strip()
    if expiry and datetime.datetime.strptime(expiry, '%d/%m/%Y').date() < date:
        return None
    year, mtow = row['Yearmanu'].strip(), row['MTOW'].strip()
    make = clean(row['Manu'])
    return mark, [NAMES.get(make, make), clean(row['Model']),
                  int(year) if year.isdigit() and 1903 <= int(year) <= date.year+1 else None,
                  category(row), int(mtow) if mtow.isdigit() and 0 < int(mtow) < 1000000 else None]


def build(path):
    with zipfile.ZipFile(path) as source:
        entry = source.getinfo('acrftreg.csv')
        if entry.file_size > 20_000_000:
            raise ValueError('Unexpected register size')
        date = datetime.date(*entry.date_time[:3])
        with source.open(entry) as f:
            rows = csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))
            shards = {k:{} for k in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'}
            for row in rows:
                record = project(row, date)
                if not record:
                    continue
                mark, aircraft = record
                if mark in shards[mark[0]]:
                    raise ValueError('Ambiguous mark')
                shards[mark[0]][mark] = aircraft
    total = sum(map(len,shards.values()))
    if total < 10000 or date > datetime.date.today()+datetime.timedelta(days=1):
        raise ValueError('Incomplete register or invalid release date')
    DEST.mkdir(parents=True, exist_ok=True)
    for key, values in shards.items():
        data = {'date':str(date), 'source':SOURCE, 'attribution':
                'Adapted from the Civil Aviation Safety Authority, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/',
                'aircraft':values}
        (DEST/(key+'.json')).write_text(json.dumps(data,sort_keys=True,separators=(',',':'))+'\n')
    print(date, total, 'aircraft specifications. No holder, operator, serial or contact columns exported.')


if __name__ == '__main__':
    build(Path(sys.argv[1]))
