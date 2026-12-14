import { test, expect } from '@playwright/test';
import { familyForModel } from '../../src/lib/landing';
import { parseAiQuery } from '../../src/lib/parseAiQuery';
import { filterByTboRemaining } from '../../src/lib/aircraftQuery';
import { searchSeed } from '../../src/lib/searchSeed';
import { initialFilters, toQueryFilters } from '../../src/lib/filterReducer';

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

test('smart search separates price, year, hours and location from the aircraft name', () => {
  for (const [text, expected] of [
    ['Find a 2005 Cessna 182 with IFR in Brisbane, QLD for under $300,000 AUD', {query:'182', yearFrom:'2005', state:'QLD', maxPrice:'300000', ifrOnly:true}],
    ['Twin engine turboprops in VIC', {query:'', cat:'Turboprop', state:'VIC', engineCounts:['2']}],
    ['Show me a Cessna 182 in Brisbane under $300k', {query:'182', make:'Cessna', state:'QLD', maxPrice:'300000'}],
    ['a Cirrus SR22 with less than 1,000 hours', {query:'SR22', maxHours:'1000', maxPrice:''}],
    ['2018 Cessna 172S in QLD', {query:'172S', yearFrom:'2018', yearTo:'2018'}],
    ['C182 between 2005 and 2010', {query:'182', yearFrom:'2005', yearTo:'2010', minPrice:''}],
    ['Piper PA28 under AUD 300,000', {query:'PA-28', maxPrice:'300000'}],
    ['Robinson R44 helicopters', {query:'R44', cat:'Helicopter'}],
    ['a light sport aircraft for sale in New Zealand', {query:'', cat:'LSA', country:'NZ', cond:''}],
    ['Pilatus PC12 under 500 engine hours and under $2 million', {query:'PC-12', smohMax:'500', maxHours:'', maxPrice:'2000000'}],
    ['IFR Cessna in Western Australia', {query:'', state:'WA', ifrOnly:true}],
  ]) expect(parseAiQuery(text), text).toMatchObject(expected);
});

test('generic jets cover all three jet classes and explicit models retain zero-hour limits', () => {
  expect(searchSeed(parseAiQuery('Jets under $2 million in Australia'))).toMatchObject({
    search:'', countries:['AU'], maxPrice:'2000000', categories:['Light Jet','Midsize Jet','Heavy Jet'],
  });
  expect(searchSeed(parseAiQuery('SR22 SMOH under 0'))).toMatchObject({search:'SR22', smohMax:'0'});
});

test('smart searches match the seller catalogue and legacy manufacturer names with one chip', () => {
  for (const [term, current, previous, model] of [
    ['Low-hours Robinson R44', 'Robinson Helicopter', 'Robinson', 'R44'],
    ['Diamond DA42', 'Diamond Aircraft', 'Diamond', 'DA42'],
    ['Sling TSi', 'Sling Aircraft', 'Sling', 'TSi'],
    ['Bristell NG5', 'Bristell', 'BRM Aero', 'NG5'],
  ]) {
    const state = searchSeed(parseAiQuery(term));
    expect(state.manufacturers).toEqual([current]);
    expect(state.search).toBe(model);
    expect(toQueryFilters(state).manufacturers).toEqual([current, previous]);
  }
});
