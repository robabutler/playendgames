/* playendgames+ – js/guideurl.js (from v11.0): where a published guide is.
   Once the guides' own site answers at playendgames.com/guides/ (tools/guides/README.md), make GUIDES_SITE true: until
   then guide.html shows them. The test copy always uses guide.html. Imports nothing. */
const GUIDES_SITE = false;
export const guideUrl = slug => GUIDES_SITE && !/^uat\.|\.pages\.dev$/.test(location.hostname) ? "/guides/" + slug : "guide.html?g=" + encodeURIComponent(slug);
