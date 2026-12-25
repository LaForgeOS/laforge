/**
 * Utils.plainError: what a failure says on the page. Pages used to print
 * the failure's own text: "TypeError: Failed to fetch" on Scheduled, "Edge
 * Function returned a non-2xx status code" in a chat reply.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { installViewMocks } from './helpers/view-harness.js';

installViewMocks();

const online = (v) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(v);
afterEach(() => vi.restoreAllMocks());

describe('Utils.plainError', () => {
  it('says the same thing for every browser\'s dropped connection', () => {
    online(true);
    const want = "Couldn't reach La Forge. Check your connection and try again.";
    for (const m of ['TypeError: Failed to fetch', 'Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'Failed to send a request to the Edge Function']) {
      expect(Utils.plainError(new Error(m), 'x')).toBe(want);
    }
    expect(Utils.plainError('Failed to fetch')).toBe(want);
  });

  it('says so when the device knows it is offline', () => {
    online(false);
    expect(Utils.plainError(new Error('Failed to fetch'))).toBe("You're offline. Try again when you're back online.");
  });

  it('swaps text written for programmers for the caller\'s sentence', () => {
    online(true);
    for (const m of ['Edge Function returned a non-2xx status code', "TypeError: Cannot read properties of undefined (reading 'x')", 'x is not a function', 'PGRST116: no rows', 'duplicate key value violates unique constraint "a_b_key"', 'Could not find the table in the schema cache', '', 'y'.repeat(201)]) {
      expect(Utils.plainError(new Error(m), 'The schedule could not be saved.')).toBe('The schedule could not be saved.');
    }
    expect(Utils.plainError(null)).toBe('Something went wrong. Try again.');
  });

  // Each was read on a page: in a reply, a picture, a theme's drawing, a
  // scheduled chat.
  it('swaps a server\'s own words for a failure too', () => {
    online(true);
    for (const m of ['fetch failed', 'Overloaded', 'The reply was cut off: Overloaded', 'Empty response', 'Internal error', 'Internal Server Error', 'The signal has been aborted',
      'Request idle timeout limit (150s) reached', 'Function failed due to not having enough compute resources (please check logs)',
      'error sending request for url (https://x.test/): client error (Connect)', "The image couldn't be made (502)."]) {
      expect(Utils.plainError(new Error(m), 'Try again.'), m).toBe('Try again.');
    }
    for (const m of ['network error', 'The reply was cut off: network error']) {
      expect(Utils.plainError(new Error(m), 'x'), m).toBe("Couldn't reach La Forge. Check your connection and try again.");
    }
  });

  it('passes through a message already written for people', () => {
    online(true);
    expect(Utils.plainError(new Error('Sign in again to choose tools.'), 'x')).toBe('Sign in again to choose tools.');
    expect(Utils.plainError({ message: 'Add credit to use this model.' }, 'x')).toBe('Add credit to use this model.');
    for (const m of ['Gemini is temporarily unavailable. Try again or switch models.', 'The model is overloaded. Please try again later.', 'Not enough credit for an image (about $0.08). Add credit on the Credit page.']) {
      expect(Utils.plainError(new Error(m), 'x')).toBe(m);
    }
  });

  it('tells a dropped connection from other failures', () => {
    expect(Utils.isNetworkError(new Error('Load failed'))).toBe(true);
    expect(Utils.isNetworkError(new Error('Not allowed'))).toBe(false);
  });
});
