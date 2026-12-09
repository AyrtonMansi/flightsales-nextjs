// Unit: the status moves offered to a seller.
//
// The database enforces the same table (block_seller_status_flip in
// supabase/schema.sql, exercised by supabase/tests/security.test.sql). This
// keeps the UI honest about it: a control that offered "Live" for an
// unreviewed listing would only ever produce an error toast.

import { test, expect } from '@playwright/test';
import { SELLER_STATUS_ACTIONS, LISTING_STATUS_LABEL } from '../../src/lib/statuses.js';

const reachable = (from) => (SELLER_STATUS_ACTIONS[from] || []).map(action => action.to);

test.describe('seller status actions', () => {
  test('an unreviewed listing can never be published by its seller', () => {
    for (const from of ['pending', 'rejected', 'archived']) {
      expect(reachable(from), from).not.toContain('active');
    }
  });

  test('a live listing can be marked sold or archived, and a sold one relisted', () => {
    expect(reachable('active')).toEqual(['sold', 'archived']);
    expect(reachable('sold')).toEqual(['active', 'archived']);
  });

  test('withdrawn and rejected listings go back through review', () => {
    expect(reachable('archived')).toEqual(['pending']);
    expect(reachable('rejected')).toContain('pending');
  });

  test('every status and every target has a seller-facing label', () => {
    for (const [from, actions] of Object.entries(SELLER_STATUS_ACTIONS)) {
      expect(LISTING_STATUS_LABEL[from], from).toBeTruthy();
      for (const action of actions) {
        expect(action.label, `${from} -> ${action.to}`).toBeTruthy();
        expect(LISTING_STATUS_LABEL[action.to], action.to).toBeTruthy();
      }
    }
  });
});
