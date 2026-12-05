// Bubble's built-in tracker & ad blocklist.
//
// Hostname-based blocking: a request is cancelled when its hostname is listed
// here, or when it is a subdomain of a listed host (ads.example.com matches
// "example.com"). Main-frame navigations are never blocked, so pages always
// load — only their trackers and ads are dropped.
//
// This is a hand-curated list of well-known advertising, analytics and
// tracking hosts. It is deliberately conservative (no CDNs, no consent
// managers, no bot-protection services that would break sites) and it is
// trivial to extend: just add a hostname.
'use strict'

module.exports = [
  // ---- Google advertising / analytics ----
  'doubleclick.net',
  'doubleclick.com',
  'googlesyndication.com',
  'googletagservices.com',
  'googleadservices.com',
  'googletagmanager.com',
  'google-analytics.com',
  'app-measurement.com',
  '2mdn.net',
  'adservice.google.com',
  'analytics.google.com',
  'crashlytics.com',

  // ---- Meta / Facebook tracking ----
  'facebook.net',
  'atdmt.com',

  // ---- Web analytics, session recording, heatmaps ----
  'scorecardresearch.com',
  'quantserve.com',
  'quantcount.com',
  'chartbeat.com',
  'chartbeat.net',
  'chartbeat.io',
  'mixpanel.com',
  'segment.io',
  'segment.com',
  'amplitude.com',
  'hotjar.com',
  'hotjar.io',
  'mouseflow.com',
  'fullstory.com',
  'logrocket.com',
  'logrocket.io',
  'luckyorange.com',
  'crazyegg.com',
  'inspectlet.com',
  'sessioncam.com',
  'smartlook.com',
  'clicktale.com',
  'clicktale.net',
  'heap.io',
  'heapanalytics.com',
  'pendo.io',
  'kissmetrics.com',
  'kissmetrics.io',
  'matomo.cloud',
  'plausible.io',
  'usefathom.com',
  'clarity.ms',
  'statcounter.com',
  'histats.com',
  'sitemeter.com',
  'extreme-dm.com',
  'liveinternet.ru',
  'mc.yandex.ru',
  'mc.yandex.com',
  'an.yandex.ru',
  'hm.baidu.com',
  'cloudflareinsights.com',
  'newrelic.com',
  'nr-data.net',
  'bugsnag.com',
  'sentry-cdn.com',
  'raygun.io',

  // ---- Data management platforms / audience tracking ----
  'demdex.net',
  'omtrdc.net',
  'everesttech.net',
  'bluekai.com',
  'krxd.net',
  'exelator.com',
  'crwdcntrl.net',
  'adsafeprotected.com',
  'doubleverify.com',
  'moatads.com',
  'brandmetrics.com',
  'imrworldwide.com',
  'tynt.com',
  'cxense.com',

  // ---- Ad exchanges / SSPs / RTB ----
  'adnxs.com',
  'criteo.com',
  'criteo.net',
  'casalemedia.com',
  'rubiconproject.com',
  'pubmatic.com',
  'openx.net',
  'smartadserver.com',
  'smartadserver.net',
  'teads.tv',
  'teads.net',
  'adform.net',
  'bidswitch.net',
  '33across.com',
  'undertone.com',
  'sharethrough.com',
  'rhythmone.com',
  'sonobi.com',
  'sovrn.com',
  'lijit.com',
  'indexexchange.com',
  'yieldmo.com',
  'media.net',
  'adition.com',
  'districtm.io',
  'adtech.de',
  'adtech.com',
  'advertising.com',
  'adsrvr.org',
  'amazon-adsystem.com',
  'adriver.ru',
  'adfox.ru',

  // ---- Content recommendation / native ads ----
  'taboola.com',
  'outbrain.com',
  'outbrainimg.com',
  'ligatus.com',
  'revcontent.com',
  'mgid.com',
  'zemanta.com',
  'addthis.com',
  'addthisedge.com',
  'flashtalking.com',
  'sizmek.com',

  // ---- Retargeting / remarketing ----
  'adroll.com',
  'perfectaudience.com',

  // ---- Popunder / popup networks ----
  'adcash.com',
  'exoclick.com',
  'exosrv.com',
  'propellerads.com',
  'popads.net',
  'popcash.net',
  'adsterra.com',
  'adsterratech.com',
  'zedo.com',
  'bidvertiser.com',
  'infolinks.com',
  'vibrantmedia.com',

  // ---- Affiliate link wrappers / redirects ----
  'skimresources.com',
  'skimlinks.com',
  'viglink.com',

  // ---- Mobile-style attribution (used on web too) ----
  'branch.io'
]
