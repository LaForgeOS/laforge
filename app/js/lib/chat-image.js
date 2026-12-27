/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatImage
   Pictures in a chat. With Image on (the chat's switch), a message goes to
   nice-ai's image model instead of the chat's own, with the conversation's
   words and its latest picture, so "now make it blue" edits the last one.
   It is billed like any reply, by the tokens it used, from the account's
   credit: about $0.08 a picture. The picture comes back as a data URL and
   stays on this device (FileStore), as files sent with a message do.
═══════════════════════════════════════════════════════════════════ */
const ChatImage = (() => {
  const MODEL = 'gemini-2-5-flash-image';
  const LABEL = 'Gemini 2.5 Flash Image';
  const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
  // About what one picture costs (1,290 tokens out, and the words in).
  const PRICE_MICROS = 80000;
  // The most one picture may cost: nice-ai refuses one that would cost more.
  const MAX_COST_MICROS = 300000;

  /** The shape the message asks for, if it names one ("16:9", "wide", "portrait"). */
  function ratioIn(text) {
    const s = String(text || '').toLowerCase();
    const named = s.match(/\b(\d{1,2})\s*[:x×]\s*(\d{1,2})\b/g) || [];
    for (const n of named) {
      const r = n.replace(/\s/g, '').replace(/[x×]/, ':');
      if (RATIOS.includes(r)) return r;
    }
    if (/\b(widescreen|wide|landscape|banner|panoramic)\b/.test(s)) return '16:9';
    if (/\b(portrait|tall|vertical|phone wallpaper|story)\b/.test(s)) return '9:16';
    if (/\b(square)\b/.test(s)) return '1:1';
    return null;
  }

  // What a refusal from nice-ai says to the user.
  function _refusal(status, body) {
    const b = body || {};
    if (status === 401) return 'Sign in to make images.';
    if (status === 402 || b.code === 'insufficient_credit') {
      const why = typeof b.error === 'string' && b.error ? b.error : 'An image costs about $0.08, more than the credit you have left.';
      if (typeof Subscription !== 'undefined' && Subscription.handleBillingError) Subscription.handleBillingError({ code: 'insufficient_credit', error: why });
      const said = 'Not enough credit for an image (about $0.08). Add credit on the Credit page.';
      return typeof Subscription !== 'undefined' && Subscription.creditPage ? Subscription.creditPage(said) : said;
    }
    if (b.reason === 'credit_billing_off') return "Images are billed from credit in dollars, and this account isn't billed that way yet.";
    if (status === 409 && (b.reason === 'billing_step_pending' || b.reason === 'billing_step_charged')) {
      return Utils.plainError(b.error, 'This image request was already received. Check your credit history before trying again.');
    }
    if (status === 409 || b.code === 'price_changed') return 'An image costs more than expected right now, so none was made. Try again in a moment.';
    if (status === 503) return "The image model didn't answer, so nothing was charged. Try again in a moment.";
    // Its own words are a chat model's: they say to switch, and there is no other.
    if (status === 429) return 'The image model is busy, so nothing was charged. Try again in a moment.';
    const said = typeof b.error === 'string' ? b.error : (b.error && b.error.message) || b.message;
    return Utils.plainError(said, "The image couldn't be made. Try again.");
  }

  /**
   * Makes a picture from the conversation: messages as nice-ai takes them,
   * text and data-URL images. Gives { images: [{ url, mime }], text,
   * noImage, model, costMicros, tokensIn, tokensOut }, or throws with words
   * for the user.
   */
  async function make(messages, { aspect } = {}) {
    const client = (typeof SB !== 'undefined' && SB.client) || {};
    let res;
    try {
      const { data: { session } = {} } = client.auth ? await client.auth.getSession() : { data: {} };
      const key = client.supabaseKey;
      const base = client.functionsUrl ? String(client.functionsUrl.href || client.functionsUrl).replace(/\/$/, '') : '';
      if (!session || !session.access_token) throw Object.assign(new Error('Sign in to make images.'), { said: true });
      res = await Utils.fetchWithin(base + '/nice-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token, ...(key ? { apikey: key } : {}) },
        body: JSON.stringify({ billing_step_id: Utils.billingStepId(), image: true, messages, ...(RATIOS.includes(aspect) ? { aspect_ratio: aspect } : {}), max_cost_micros: MAX_COST_MICROS }),
      });
    } catch (e) {
      if (e && e.said) throw e;
      throw new Error("Couldn't reach NICE to make the image. Check the connection and try again.");
    }
    let body = null;
    try { body = await res.json(); } catch { /* no body */ }
    if (!res.ok) throw new Error(_refusal(res.status, body));
    const content = Array.isArray(body && body.content) ? body.content : [];
    const images = content
      .filter(p => p && p.type === 'image' && p.image && /^data:image\/(png|jpeg|webp|gif);base64,/.test(String(p.image.url || '')))
      .map(p => ({ url: p.image.url, mime: p.image.mime_type || String(p.image.url).slice(5, String(p.image.url).indexOf(';')) }));
    let text = content.filter(p => p && p.type === 'text' && p.text).map(p => String(p.text)).join('\n\n').trim();
    // Why none was made comes as the maker's code: "(IMAGE_SAFETY)".
    if (!images.length) text = text.replace(/ \([A-Z_]+\)/, '');
    const cost = (body && body.cost) || {};
    const usage = (body && body.usage) || {};
    const n = (v) => (typeof v === 'number' && v >= 0 ? Math.floor(v) : null);
    return {
      images, text,
      noImage: !images.length || (body && body.stop_reason === 'no_image'),
      model: (body && body.model) || MODEL,
      costMicros: n(cost.micros),
      tokensIn: n(usage.input_tokens != null ? usage.input_tokens : cost.tokens_in),
      tokensOut: n(usage.output_tokens != null ? usage.output_tokens : cost.tokens_out),
    };
  }

  return { MODEL, LABEL, RATIOS, PRICE_MICROS, MAX_COST_MICROS, ratioIn, make };
})();

if (typeof window !== 'undefined') window.ChatImage = ChatImage;
