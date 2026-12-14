import { test, expect } from '@playwright/test';
import { vehicle, listingPage } from '../../src/lib/structuredData';

test('discovery distinguishes sold, pending and unpriced aircraft', () => {
  const listing = { id: 'example', title: 'Example aircraft', status: 'sold', eng_hours: 0.5, price: 220000 };
  const sold = vehicle(listing);
  expect(sold.offers.availability).toBe('https://schema.org/SoldOut');
  expect(sold.additionalProperty).toHaveLength(1);
  expect(sold.additionalProperty[0].value).toBe(0.5);
  expect(vehicle({...listing, status:'active', price:null}).offers).toBeUndefined();
  expect(vehicle({...listing, status:'pending'})).toBeNull();
  expect(listingPage({...listing, status:'pending'})).toBeNull();
});
