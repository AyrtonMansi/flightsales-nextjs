import { test, expect } from '@playwright/test';
import { familyForModel } from '../../src/lib/landing';
import { parseAiQuery } from '../../src/lib/parseAiQuery';
import { filterByTboRemaining } from '../../src/lib/aircraftQuery';
import { searchSeed } from '../../src/lib/searchSeed';
import { initialFilters } from '../../src/lib/filterReducer';

for (const model of ['Cessna 182', 'Cirrus SR22', 'Piper PA-28', 'Robinson R44', 'Bell 206', 'PC-12', 'Cessna 172S']) {
  test(model + ' has no implied price', () => {
    expect(parseAiQuery(model)).toMatchObject({ minPrice: '', maxPrice: '' });
  });
}
test('separate model text, price, equipment and place', () => {
  expect(parseAiQuery('Cessna 182 under $300k in New South Wales')).toMatchObject({
    make: 'Cessna', query: '182', maxPrice: '300000', state: 'NSW', cond: ''
  });
  expect(parseAiQuery('IFR turboprop in QLD')).toMatchObject({query: '', ifrOnly: true, cat: 'Turboprop', state: 'QLD'});
  expect(parseAiQuery('Bell 206')).toMatchObject({make: 'Bell', cat: 'Helicopter'});
  expect(parseAiQuery('Low-hours Robinson R44')).toMatchObject({maxHours:'1000', query:'R44'});
  expect(parseAiQuery('under 1000 hours')).toMatchObject({minPrice:'', maxPrice:'', maxHours:'1000'});
  expect(parseAiQuery('Cessna 182 $250k to $1.5m')).toMatchObject({minPrice:'250000',maxPrice:'1500000',query:'182'});
});
test('manual constraints are not reset by the text parser', () => {
  expect(searchSeed(parseAiQuery('Cessna'), {...initialFilters, minPrice:'100000',states:['VIC'],glassOnly:true})).toMatchObject({minPrice:'100000',states:['VIC'],glassOnly:true});
});
test('zero hours is full engine life, absent hours are unknown', () => {
  const rows = [0,500,null].map(eng_hours=>({eng_tbo:2000,eng_hours}));
  expect(filterByTboRemaining(rows,75)).toEqual(rows.slice(0,2));
});

test('family discovery accepts attached variant letters without merging unrelated numbers',()=>{
  expect(familyForModel('cessna','172S Skyhawk')?.slug).toBe('172');
  expect(familyForModel('cessna','1720')).toBeNull();
});
