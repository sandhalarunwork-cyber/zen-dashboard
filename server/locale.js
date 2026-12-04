// Regional audiences. Most channels target all of India (geo IN, English/Hinglish). A channel listed here is
// researched for its own region instead: Google Trends for its states, YouTube autocomplete in its language,
// AI picks and titles written for that audience, and ranking searches in that language.
// Research geos: 'IN' (all India) or a regional key below ('IN-TE' = Telugu states). gl stays IN everywhere;
// Google Trends only takes one state per query, so trendsGeo picks the main one.
export const REGIONS = {
  'IN-TE': {
    key: 'IN-TE', label: 'Telugu states', trendsGeo: 'IN-TG', states: ['IN-TG', 'IN-AP'], hl: 'te', lang: 'telugu',
    keyword: 'telugu',
    audience: 'A Telugu-language tech channel for viewers in Andhra Pradesh and Telangana (Hyderabad, Vijayawada, Visakhapatnam, Tirupati, Warangal…) and the Telugu diaspora. ' +
      'Viewers search in English with "telugu" added ("best phone under 20000 telugu", "laptop review in telugu") or in Tenglish/Telugu script. ' +
      'Prices in rupees; local buying habits (Hyderabad stores, festival sales around Sankranti, Ugadi, Dasara, Diwali), students and first-time buyers matter a lot.'
  }
};
// Own channels with a regional audience, by handle.
export const CHANNEL_REGION = {'@techumtelugu': 'IN-TE'};

export const regionOf = geo => REGIONS[geo] ?? null;
export const channelRegion = path => REGIONS[CHANNEL_REGION[String(path ?? '').toLowerCase()]] ?? null;
// Two-letter country for gl / Trending now.
export const countryOf = geo => String(geo || 'IN').slice(0, 2).toUpperCase();
// Geo for Google Trends explore (a state code for a region, else the country).
export const trendsGeoOf = geo => regionOf(geo)?.trendsGeo ?? geo;
