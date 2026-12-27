/**
 * ChatImage: a picture from nice-ai's image model. Pinned here:
 *   - the request (image: true, the messages, a shape it supports, a cap
 *     on the cost) on the user's own token,
 *   - the reply's pictures, words, cost and tokens,
 *   - each refusal in words for the user,
 *   - the shape a message asks for.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/chat-image.js');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
let sent;
function answer(status, body) {
  globalThis.fetch = vi.fn(async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
}

beforeEach(() => {
  globalThis.SB = { client: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) },
    supabaseKey: 'anon', functionsUrl: 'https://x.supabase.co/functions/v1/',
  } };
});
afterEach(() => { delete globalThis.SB; delete globalThis.Subscription; });

describe('ChatImage', () => {
  it('asks nice-ai for a picture and reads it back', async () => {
    answer(200, {
      type: 'message', model: 'gemini-2-5-flash-image', stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Here it is.' }, { type: 'image', image: { url: PNG, mime_type: 'image/png' } }],
      usage: { input_tokens: 12, output_tokens: 1290 }, cost: { micros: 77408 },
    });
    const out = await ChatImage.make([{ role: 'user', content: 'a fox' }], { aspect: '16:9' });
    expect(sent.url).toBe('https://x.supabase.co/functions/v1/nice-ai');
    expect(sent.init.headers.Authorization).toBe('Bearer tok');
    expect(sent.body).toEqual({ billing_step_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i), image: true, messages: [{ role: 'user', content: 'a fox' }], aspect_ratio: '16:9', max_cost_micros: 300000 });
    expect(out).toEqual({ images: [{ url: PNG, mime: 'image/png' }], text: 'Here it is.', noImage: false, model: 'gemini-2-5-flash-image', costMicros: 77408, tokensIn: 12, tokensOut: 1290 });
  });

  it.each(['billing_step_pending', 'billing_step_charged'])('shows the original %s error and gives a fresh request another ID', async reason => {
    answer(409, { reason, error: 'This image request was already received.' });
    const ask = () => ChatImage.make([{ role: 'user', content: 'a fox' }]);
    await expect(ask()).rejects.toThrow('This image request was already received.');
    expect(fetch).toHaveBeenCalledTimes(1);
    const first = sent.body.billing_step_id;
    await expect(ask()).rejects.toThrow('This image request was already received.');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sent.body.billing_step_id).not.toBe(first);
  });

  it('sends no shape it does not support, and reads a picture that was not made', async () => {
    answer(200, { stop_reason: 'no_image', content: [{ type: 'text', text: 'No image was made (IMAGE_SAFETY). Try describing it another way.' }], usage: { input_tokens: 9, output_tokens: 0 }, cost: { micros: 6 } });
    const out = await ChatImage.make([{ role: 'user', content: 'x' }], { aspect: '7:3' });
    expect(out.text).toBe('No image was made. Try describing it another way.');
    expect(sent.body.aspect_ratio).toBeUndefined();
    expect(out.noImage).toBe(true);
    expect(out.images).toEqual([]);
    expect(out.costMicros).toBe(6);
  });

  it('gives up on a picture that never comes', async () => {
    vi.useFakeTimers();
    try {
      globalThis.fetch = vi.fn((url, { signal }) => new Promise((_, fail) => { if (signal) signal.addEventListener('abort', () => fail(signal.reason)); }));
      let said = null;
      ChatImage.make([{ role: 'user', content: 'a fox' }]).catch((e) => { said = e.message; });
      await vi.advanceTimersByTimeAsync(155000);
      expect(said).toBeNull();
      await vi.advanceTimersByTimeAsync(20000);
      expect(said).toBe("Couldn't reach NICE to make the image. Check the connection and try again.");
    } finally { vi.useRealTimers(); }
  });

  it('says why a picture was refused', async () => {
    globalThis.Subscription = { handleBillingError: vi.fn() };
    const said = async (status, body) => { answer(status, body); return ChatImage.make([{ role: 'user', content: 'x' }]).then(() => null, e => e.message); };
    expect(await said(402, { code: 'insufficient_credit' })).toBe('Not enough credit for an image (about $0.08). Add credit on the Credit page.');
    // The notice beside it is about the image too: some credit may be left,
    // and no free model makes images.
    expect(Subscription.handleBillingError).toHaveBeenLastCalledWith({ code: 'insufficient_credit', error: 'An image costs about $0.08, more than the credit you have left.' });
    await said(402, { code: 'insufficient_credit', error: 'This image needs at least $0.0774 of credit.' });
    expect(Subscription.handleBillingError).toHaveBeenLastCalledWith({ code: 'insufficient_credit', error: 'This image needs at least $0.0774 of credit.' });
    expect(await said(403, { reason: 'credit_billing_off' })).toMatch(/isn't billed that way yet/);
    expect(await said(409, { code: 'price_changed' })).toMatch(/costs more than expected/);
    expect(await said(503, { error: 'x' })).toMatch(/nothing was charged/);
    // Only one model makes pictures: there is no other to switch to.
    expect(await said(429, { error: 'Gemini is temporarily unavailable. Try again or switch models.' })).toBe('The image model is busy, so nothing was charged. Try again in a moment.');
    // The platform's own words, and an answer with none.
    for (const body of [{ message: 'Request idle timeout limit (150s) reached' }, { message: 'Function failed due to not having enough compute resources (please check logs)' }, null]) {
      expect(await said(504, body)).toBe("The image couldn't be made. Try again.");
    }
    expect(await said(400, { error: 'bad aspect_ratio' })).toBe('bad aspect_ratio');
    globalThis.SB.client.auth.getSession = async () => ({ data: { session: null } });
    expect(await said(200, {})).toBe('Sign in to make images.');
  });

  it('finds the shape a message asks for', () => {
    expect(ChatImage.ratioIn('a poster, 4:5 please')).toBe('4:5');
    expect(ChatImage.ratioIn('16x9 banner')).toBe('16:9');
    expect(ChatImage.ratioIn('a portrait of a cat')).toBe('9:16');
    expect(ChatImage.ratioIn('square logo')).toBe('1:1');
    expect(ChatImage.ratioIn('a cat at 3:15 in the afternoon')).toBe(null);
    expect(ChatImage.ratioIn('a cat')).toBe(null);
  });
});
