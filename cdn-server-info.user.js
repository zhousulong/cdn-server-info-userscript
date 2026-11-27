// ==UserScript==
// @name         CDN & Server Info Displayer (UI Overhaul)
// @name:en      CDN & Server Info Displayer (UI Overhaul)
// @namespace    http://tampermonkey.net/
// @version      7.66.8
// @description  [v7.66.8] 折叠入口改为 130×46px 品牌状态签；展开为边缘航图面板，显示节点、TTFB 与缓存，并适配亮暗主题。
// @description:en [v7.66.8] Replaces the collapsed orb with a 130×46px brand status tag and an edge-atlas panel showing node, TTFB and cache in light and dark themes.
// @author       Zhou Sulong
// @license      MIT
// @match        *://*/*
// @downloadURL  https://raw.githubusercontent.com/zhousulong/cdn-server-info-userscript/main/cdn-server-info.user.js
// @updateURL    https://raw.githubusercontent.com/zhousulong/cdn-server-info-userscript/main/cdn-server-info.user.js
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_getResourceText
// @grant        GM_registerMenuCommand
// @resource     cdn_rules https://raw.githubusercontent.com/zhousulong/cdn-server-info-userscript/main/cdn_rules.json?v=7.66.8
// @connect      dns.alidns.com
// @connect      dns.google
// @connect      1.1.1.1
// @grant        GM_xmlhttpRequest
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    // --- Configuration ---
    const config = {
        initialPosition: { bottom: '20px', right: '20px' },
        initial_delay: 2500,
        retry_delay: 7000,
        max_retries: 4,
        excludePatterns: [
            /\/wp-admin/i,
            /\/wp-login\.php/i,
            /(\/|&)pay(pal|ment)/i,
            /\/checkout|\/billing/i,
            /\/login|\/signin|\/auth/i,
            /\/phpmyadmin/i,
            /(\/ads\/|ad_id=|advertisement)/i,
            /doubleclick\.net/i,
        ],
        // Default settings
        settings: {
            theme: 'auto', // 'auto', 'dark' or 'light'
            panelPosition: 'bottom-right', // 'top-left', 'top-right', 'bottom-left', 'bottom-right'
            dnsLookup: true,
            disabledSites: [],
        },
        // Initial position for custom placement
        initialPosition: {
            bottom: '20px',
            right: '20px',
        },
    };

    if (typeof window !== 'undefined') {
        window.cdnScriptStatus = window.cdnScriptStatus || {};
    }

    // --- Core Info Parsing Functions ---
    function normalizeCacheToken(value) {
        if (!value) return 'N/A';
        const upperVal = String(value).trim().toUpperCase();
        if (!upperVal) return 'N/A';
        if (/(?:^|[^A-Z0-9])(NOCACHE|NOSTORE|BYPASS|PASS)(?:[^A-Z0-9]|$)/.test(upperVal)) {
            return 'BYPASS';
        }
        if (/(?:^|[^A-Z0-9])DYNAMIC(?:[^A-Z0-9]|$)/.test(upperVal)) return 'DYNAMIC';
        if (/(?:^|[^A-Z0-9])(REVALIDATED|EXPIRED|MISS)(?:[^A-Z0-9]|$)/.test(upperVal)) {
            return 'MISS';
        }
        if (
            /(?:^|[^A-Z0-9])(STALE|UPDATING|PRERENDER|REFRESHHIT|HIT)(?:[^A-Z0-9]|$)/.test(upperVal)
        ) {
            return 'HIT';
        }
        return 'N/A';
    }

    function getServerTimingCache(h) {
        const serverTiming = h.get('server-timing');
        if (!serverTiming) return 'N/A';
        const descMatch = serverTiming.match(/cdn-cache;\s*desc="?([^",;\s]+)"?/i);
        if (descMatch && descMatch[1]) {
            const status = normalizeCacheToken(descMatch[1]);
            if (status !== 'N/A') return status;
        }
        const tokenMatch = serverTiming.match(
            /(?:^|[,\s])cdn-cache-(hit|miss|bypass|dynamic|stale|expired|revalidated|refreshhit)(?:[,\s;]|$)/i
        );
        if (tokenMatch && tokenMatch[1]) {
            return normalizeCacheToken(tokenMatch[1]);
        }
        return 'N/A';
    }

    function getCacheStatus(h) {
        const headersToCheck = [
            h.get('mpulse_cdn_cache'), // Akamai mPulse (reliable with fetch)
            h.get('akamai-cache-status'),
            h.get('eo-cache-status'), // Prioritize specific headers
            h.get('x-swifty-cache-status'),
            h.get('hittype'),
            h.get('hascache'), // Kestrel-based CDN
            h.get('x-77-cache'),
            h.get('x-keycdn-cache'),
            h.get('x-cache'),
            h.get('x-bdcdn-cache-status'),
            h.get('x-response-cache'),
            h.get('x-qc-cache'),
            h.get('x-qnm-cache'),
            h.get('x-cache-lookup'),
            h.get('cache-status'),
            h.get('x-cache-status'),
            h.get('x-edge-cache-status'),
            h.get('x-sucuri-cache'),
            h.get('x-vercel-cache'),
            h.get('cf-cache-status'),
            h.get('cdn-cache'),
            h.get('bunny-cache-state'),
            h.get('x-site-cache-status'),
            h.get('x-litespeed-cache'),
            h.get('x-lsadc-cache'),
        ];
        for (const value of headersToCheck) {
            if (!value) continue;
            const firstValue = value.split(',')[0].trim();
            const normalized = normalizeCacheToken(firstValue);
            if (normalized !== 'N/A') return normalized;
        }
        // Kestrel-based CDN: "hascache: 1" means hit, "0" miss.
        const hasCache = h.get('hascache');
        if (hasCache === '1') return 'HIT';
        if (hasCache === '0') return 'MISS';
        const serverTimingCache = getServerTimingCache(h);
        if (serverTimingCache !== 'N/A') return serverTimingCache;
        if (parseInt(h.get('age'), 10) > 0) return 'HIT (inferred)';
        return 'N/A';
    }

    // CDN Providers Configuration
    // --- Rule Loading & Custom Handlers ---
    let cdnRules = {};

    // Custom handlers for complex extraction logic that can't be easily JSON-ified
    function getAlibabaViaPop(via) {
        if (!via) return 'N/A';
        const nodePattern =
            /(?:^|[\s,])(?:ens-)?cache\d+\.((?:l2)?[a-z]{2}\d+(?:-\d+)?)(?=\[|\s|,|$)/gi;
        let match;
        let fallback = 'N/A';
        while ((match = nodePattern.exec(via)) !== null) {
            const code = match[1].toUpperCase();
            if (code.startsWith('L2')) {
                fallback = `L2-${code.slice(2)}`;
            } else {
                return code;
            }
        }
        return fallback;
    }

    function getByteViaPop(via) {
        if (!via) return 'N/A';
        const pop = getAlibabaViaPop(via);
        if (pop !== 'N/A') return pop;
        let match = via.match(/cache\d+\.(?!l2)([a-z]{3,})/i);
        if (match && match[1]) return match[1].toUpperCase();
        match = via.match(/(?:ens-)?live\d+\.(cn\d+)/i);
        return match && match[1] ? match[1].toUpperCase() : 'N/A';
    }

    function getQiniuFamilyInfo(h, provider) {
        let cache = 'N/A';
        const qnmCache = h.get('x-qnm-cache');
        if (qnmCache) {
            cache = normalizeCacheToken(qnmCache.split(',')[0]);
        }
        if (cache === 'N/A') cache = getCacheStatus(h);

        let pop = 'N/A';
        const mLog = h.get('x-m-log');
        if (mLog) {
            const match = mLog.match(/\bQNM:([a-z]{2,}\d+[a-z0-9-]*)/i);
            if (match && match[1]) pop = match[1].toUpperCase();
        }

        const zone = h.get('x-qiniu-zone');
        const reqId = h.get('x-m-reqid') || h.get('x-reqid');
        const extraParts = [];
        if (zone) extraParts.push(`Zone: ${zone}`);
        if (reqId) extraParts.push(`Req-ID: ${reqId}`);

        return {
            provider,
            cache,
            pop,
            popKind: 'node-code',
            extra: extraParts.length ? extraParts.join(' · ') : 'N/A',
        };
    }

    const customHandlers = {
        Cloudflare: {
            getInfo: (h) => {
                let cache = normalizeCacheToken(h.get('cf-cache-status'));
                if (cache === 'N/A' && parseInt(h.get('age'), 10) > 0) {
                    cache = 'HIT (inferred)';
                }
                const cfRay = h.get('cf-ray');
                const popMatch = cfRay ? cfRay.match(/([A-Z]{3})$/i) : null;
                return {
                    provider: 'Cloudflare',
                    cache,
                    pop: popMatch ? popMatch[1].toUpperCase() : 'N/A',
                    extra: `cf-ray: ${cfRay || 'N/A'}`,
                };
            },
        },
        'AWS CloudFront': {
            getInfo: (h) => {
                let cache = normalizeCacheToken((h.get('x-cache') || '').split(',')[0]);
                if (cache === 'N/A') cache = getServerTimingCache(h);
                if (cache === 'N/A' && parseInt(h.get('age'), 10) > 0) {
                    cache = 'HIT (inferred)';
                }
                let pop = 'N/A';
                const cfPop = h.get('x-amz-cf-pop');
                const popMatch = cfPop ? cfPop.match(/^([A-Z]{3})/i) : null;
                if (popMatch && popMatch[1]) {
                    pop = popMatch[1].toUpperCase();
                } else {
                    const stMatch = (h.get('server-timing') || '').match(
                        /cdn-pop;\s*desc="?([A-Z]{3})/i
                    );
                    if (stMatch && stMatch[1]) pop = stMatch[1].toUpperCase();
                }
                return {
                    provider: 'AWS CloudFront',
                    cache,
                    pop,
                    extra: `x-amz-cf-id: ${h.get('x-amz-cf-id') || 'N/A'}`,
                };
            },
        },
        Fastly: {
            getInfo: (h) => {
                const xCache = h.get('x-cache');
                let cache = 'N/A';
                if (xCache) {
                    const hops = xCache
                        .split(',')
                        .map((part) => part.trim())
                        .filter(Boolean);
                    if (hops.length > 0) {
                        cache = normalizeCacheToken(hops[hops.length - 1]);
                    }
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                let pop = 'N/A';
                const servedBy = h.get('x-served-by');
                if (servedBy) {
                    const match = servedBy.trim().match(/-([A-Z0-9]{3,4})$/i);
                    if (match && match[1]) pop = match[1].toUpperCase();
                }
                return {
                    provider: 'Fastly',
                    cache,
                    pop,
                    extra: `x-fastly-request-id: ${h.get('x-fastly-request-id') || 'N/A'}`,
                };
            },
        },
        Vercel: {
            getInfo: (h) => {
                let cache = normalizeCacheToken(h.get('x-vercel-cache'));
                if (cache === 'N/A') cache = getCacheStatus(h);
                let pop = 'N/A';
                const vercelPop = h.get('x-vercel-pop');
                const vercelId = h.get('x-vercel-id');
                if (vercelPop) {
                    const popMatch = vercelPop.match(/^([A-Z]{3})/i);
                    if (popMatch && popMatch[1]) pop = popMatch[1].toUpperCase();
                }
                if (pop === 'N/A' && vercelId) {
                    const idMatch = vercelId.match(/^([a-z]{3})\d*/i);
                    if (idMatch && idMatch[1]) pop = idMatch[1].toUpperCase();
                }
                return {
                    provider: 'Vercel',
                    cache,
                    pop,
                    extra: `x-vercel-id: ${vercelId || 'N/A'}`,
                };
            },
        },
        'Microsoft Azure CDN': {
            getInfo: (h) => {
                let cache = normalizeCacheToken((h.get('x-cache') || '').split(',')[0]);
                if (cache === 'N/A' && parseInt(h.get('age'), 10) > 0) {
                    cache = 'HIT (inferred)';
                }
                let pop = 'N/A';
                const azureRef = h.get('x-azure-ref') || '';
                const afdMatch = azureRef.match(
                    /^\d{8}T\d{6}Z-[a-z0-9]{16}[a-z]C\d([A-Z][A-Z0-9]{2})/
                );
                if (afdMatch && afdMatch[1]) {
                    pop = afdMatch[1].toUpperCase();
                } else {
                    const legacyMatch = azureRef.match(/Ref\s+B:\s*([A-Z]{3})EDGE/i);
                    if (legacyMatch && legacyMatch[1]) pop = legacyMatch[1].toUpperCase();
                }
                return {
                    provider: 'Microsoft Azure CDN',
                    cache,
                    pop,
                    extra: `x-azure-ref: ${azureRef || 'N/A'}`,
                };
            },
        },
        CDN77: {
            getInfo: (h) => {
                let cache = normalizeCacheToken(h.get('x-77-cache'));
                if (cache === 'N/A') cache = getCacheStatus(h);
                let pop = 'N/A';
                const popHeader = h.get('x-77-pop');
                if (popHeader) {
                    const match = popHeader.match(/([A-Za-z]{2,4}?)$/);
                    if (match && match[1]) pop = match[1].toUpperCase();
                }
                return {
                    provider: 'CDN77',
                    cache,
                    pop,
                    extra: `x-77-nzt-ray: ${h.get('x-77-nzt-ray') || 'N/A'}`,
                };
            },
        },
        'Alibaba Cloud CDN': {
            getInfo: (h) => ({
                provider: 'Alibaba Cloud CDN',
                cache: getCacheStatus(h),
                pop: getAlibabaViaPop(h.get('via')),
                popKind: 'node-code',
                extra: `EagleID: ${h.get('eagleid') || 'N/A'}`,
            }),
        },
        Akamai: {
            getInfo: (h, rule) => {
                let cache = 'N/A';

                // Priority 1: Check server-timing cdn-cache (modern Akamai)
                cache = getServerTimingCache(h);

                // Priority 2: Check akamai-cache-status ("Hit from child", "Miss from child, Hit from parent")
                if (cache === 'N/A') {
                    const akCacheStatus = h.get('akamai-cache-status');
                    if (akCacheStatus) {
                        cache = normalizeCacheToken(akCacheStatus.split(',')[0]);
                    }
                }

                // Priority 3: Check x-ak-cache / mpulse_cdn_cache (Akamai specific)
                if (cache === 'N/A') {
                    const xAkCache = h.get('x-ak-cache') || h.get('mpulse_cdn_cache');
                    if (xAkCache) {
                        const status = normalizeCacheToken(xAkCache.split(',')[0]);
                        if (status !== 'N/A') {
                            cache = status;
                        } else if (xAkCache.toUpperCase().includes('ERROR')) {
                            cache = 'ERROR';
                        }
                    }
                }

                // Priority 3: Check x-tzla-edge-cache-hit (Tesla specific)
                if (cache === 'N/A') {
                    const tzlaHit = h.get('x-tzla-edge-cache-hit');
                    if (tzlaHit) {
                        cache = tzlaHit.toUpperCase().includes('HIT') ? 'HIT' : 'MISS';
                    }
                }

                // Priority 4: Check x-age header
                if (cache === 'N/A') {
                    const xAge = h.get('x-age');
                    if (xAge !== null) {
                        const age = parseInt(xAge);
                        if (age === 0) {
                            cache = 'MISS';
                        } else if (age > 0) {
                            cache = 'HIT';
                        }
                    }
                }

                // Fallback to generic cache status
                if (cache === 'N/A') {
                    cache = h.get('x-timer')
                        ? parseInt(h.get('age'), 10) > 0
                            ? 'HIT (inferred)'
                            : 'N/A'
                        : getCacheStatus(h);
                }

                let pop = 'N/A';

                // Try multiple POP extraction strategies
                // Strategy 1: x-tzla-edge-server (Tesla's Akamai)
                const tzlaServer = h.get('x-tzla-edge-server');
                if (tzlaServer) {
                    // Extract from "sjc38p1tegvr67.teslamotors.com" -> "SJC"
                    const match = tzlaServer.match(/^([a-z]{3})\d+/i);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }

                // Strategy 2: akamai-request-bc (e.g. n=US_CA_ELSEGUNDO)
                if (pop === 'N/A') {
                    const reqBc = h.get('akamai-request-bc');
                    if (reqBc) {
                        const bcMatch = reqBc.match(/n=([A-Z]{2})_(?:[A-Z0-9]+_)?([A-Z0-9]+)/i);
                        if (bcMatch && bcMatch[1] && bcMatch[2]) {
                            pop = `${bcMatch[1].toUpperCase()}-${bcMatch[2].toUpperCase()}`;
                        }
                    }
                }

                // Strategy 3: x-served-by (standard Akamai; skip upstream Fastly x-served-by when x-timer is present)
                // e.g. "cache-lga1234-..."; capture the 3-letter POP code, not the digits.
                if (pop === 'N/A' && !h.get('x-timer') && !h.get('x-fastly-request-id')) {
                    const servedBy = h.get('x-served-by');
                    if (servedBy) {
                        const match = servedBy.match(/cache-([a-z]{3})\d*/i);
                        if (match && match[1]) pop = match[1].toUpperCase();
                    }
                }

                // Strategy 4: EdgeScape geo headers (fallback for location info)
                if (pop === 'N/A') {
                    const country = h.get('x-visitor-country');
                    const continent = h.get('x-visitor-continent');
                    if (country) {
                        // Use country code as POP indicator (e.g., "JP", "US", "CN")
                        pop = country.toUpperCase();
                        // Add continent info if available for better context
                        if (continent) {
                            pop = `${continent.toUpperCase()}-${pop}`;
                        }
                    }
                }

                // Extract request ID if available
                let requestId =
                    h.get('x-request-id') ||
                    h.get('x-akamai-request-id') ||
                    h.get('x-cache-uuid') ||
                    h.get('x-reference-error');

                // Fallback: extract from server-timing (Akamai's ak_p)
                if (!requestId) {
                    const serverTiming = h.get('server-timing');
                    if (serverTiming) {
                        const akMatch = serverTiming.match(/ak_p;\s*desc="?([^;"]+)"?/i);
                        if (akMatch) requestId = akMatch[1];
                    }
                }

                const extra = requestId
                    ? `Req-ID: ${requestId}`
                    : 'Detected via Akamai header/cookie';

                return {
                    provider: 'Akamai',
                    cache: cache,
                    pop: pop,
                    extra: extra,
                };
            },
        },
        'Tencent Cloud CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const eoCache = h.get('eo-cache-status');
                const nwsLookup = h.get('x-cache-lookup');
                if (eoCache) {
                    cache = normalizeCacheToken(eoCache);
                    if (cache === 'N/A') cache = eoCache.toUpperCase();
                } else if (nwsLookup) {
                    const firstPart = nwsLookup.split(',')[0].trim();
                    const normalizedLookup = normalizeCacheToken(
                        firstPart.replace(/hit\s*from.*/i, 'HIT')
                    );
                    cache =
                        normalizedLookup !== 'N/A'
                            ? normalizedLookup
                            : firstPart.replace(/^Cache\s+/i, '').toUpperCase();
                } else {
                    cache = getCacheStatus(h);
                }
                const logUuid = h.get('eo-log-uuid') || h.get('x-nws-log-uuid') || 'N/A';
                return {
                    provider: 'Tencent Cloud CDN',
                    cache: cache,
                    pop: 'N/A',
                    extra: `Log-UUID: ${logUuid}`,
                };
            },
        },
        'Kingsoft Cloud CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const cacheStatus = h.get('x-cache-status');
                if (cacheStatus) {
                    const match = cacheStatus.match(/^([A-Z]+)\s+from/i);
                    if (match) cache = match[1].toUpperCase();
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                let pop = 'N/A';
                if (cacheStatus) {
                    // Extract from "KS-CLOUD-YANC-MP-16-05" -> "YANC"
                    const match = cacheStatus.match(/KS-CLOUD-([A-Z]{2,6})-\w+/i);
                    if (match) {
                        pop = match[1].toUpperCase();
                    }
                }

                if (pop === 'N/A') {
                    const via = h.get('x-link-via');
                    if (via) {
                        // Extract from "ntct13:443;yancmp16:80;" -> "NTCT13"
                        const match = via.match(/([^:;]+):/);
                        if (match) pop = match[1].toUpperCase();
                    }
                }

                const requestId = h.get('x-cdn-request-id') || h.get('x-kss-request-id') || 'N/A';

                return {
                    provider: 'Kingsoft Cloud CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        Gcore: {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const rawCache = h.get('cache');
                if (rawCache) {
                    cache = normalizeCacheToken(rawCache.split(',')[0]);
                    if (cache === 'N/A') cache = rawCache.split(',')[0].trim().toUpperCase();
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                let pop = 'N/A';
                const nodeId = h.get('x-id-fe') || h.get('x-id') || '';
                const popMatch = nodeId.match(/^([a-z]{2,4}\d+)-/i);
                if (popMatch && popMatch[1]) {
                    pop = popMatch[1].toUpperCase();
                }

                const traceparent = h.get('traceparent') || h.get('x-id') || 'N/A';

                return {
                    provider: 'Gcore',
                    cache: cache,
                    pop: pop,
                    popKind: pop !== 'N/A' ? 'node-code' : undefined,
                    extra: `ID: ${traceparent.split('-')[1] || traceparent}`,
                };
            },
        },
        'BytePlus CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                // Parse from server-timing: cdn-cache;desc=miss
                const serverTiming = h.get('server-timing');
                if (serverTiming) {
                    const match = serverTiming.match(/cdn-cache;desc=([^,]+)/);
                    if (match) cache = match[1].toUpperCase();
                }
                if (cache === 'N/A') {
                    const ttTrace = h.get('x-tt-trace-tag');
                    if (ttTrace) {
                        const match = ttTrace.match(/cdn-cache=([^;]+)/);
                        if (match) {
                            const normalized = normalizeCacheToken(match[1]);
                            if (normalized !== 'N/A') cache = normalized;
                        }
                    }
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                const pop = getByteViaPop(h.get('via'));

                const requestId =
                    h.get('x-cdn-request-id') ||
                    h.get('x-tt-trace-id') ||
                    h.get('x-tt-logid') ||
                    'N/A';

                return {
                    provider: 'BytePlus CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        Sufy: {
            getInfo: (h) => getQiniuFamilyInfo(h, 'Sufy'),
        },
        'Qiniu Cloud': {
            getInfo: (h) => getQiniuFamilyInfo(h, 'Qiniu Cloud'),
        },
        CDNetworks: {
            getInfo: (h, rule) => {
                let cache = getCacheStatus(h);

                let pop = 'N/A';
                // Prioritize x-via as it contains more detailed POP info
                const via = h.get('x-via') || h.get('via');
                if (via) {
                    // Try to extract alphabetic codes first (e.g., PS-FOC, PS-NTG)
                    // Avoid pure numeric codes like CS-000
                    const regex = /(PS|CS)-([A-Z0-9]{3})-/g;
                    let match;
                    while ((match = regex.exec(via)) !== null) {
                        const code = match[2];
                        // Only accept codes that contain at least one letter
                        if (/[A-Z]/.test(code)) {
                            pop = code.toUpperCase();
                            break;
                        }
                    }
                }

                // If not found in via, try x-px header or x-ws-request-id
                if (pop === 'N/A') {
                    const altHeaders = [h.get('x-px'), h.get('x-ws-request-id')];
                    for (const val of altHeaders) {
                        if (val) {
                            const regex = /(PS|CS)-([A-Z0-9]{3})-/g;
                            let match;
                            while ((match = regex.exec(val)) !== null) {
                                const code = match[2];
                                if (/[A-Z]/.test(code)) {
                                    pop = code.toUpperCase();
                                    break;
                                }
                            }
                            if (pop !== 'N/A') break;
                        }
                    }
                }

                const requestId = h.get('x-ws-request-id') || 'N/A';

                return {
                    provider: 'CDNetworks',
                    cache: cache,
                    pop: pop,
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        'State Cloud CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const ctlStatus = h.get('ctl-cache-status');
                if (ctlStatus) {
                    const match = ctlStatus.match(/^(HIT|MISS|EXPIRED|UPDATING)/i);
                    if (match) cache = match[0].toUpperCase();
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                let pop = 'N/A';
                if (ctlStatus) {
                    // Extract from "HIT from zj-wenzhou8-ca08" -> "ZJ-WENZHOU"
                    const match = ctlStatus.match(/from ([a-z0-9-]+)/i);
                    if (match) {
                        const parts = match[1].split('-');
                        pop = (
                            parts[0] + (parts[1] ? '-' + parts[1].replace(/\d+$/, '') : '')
                        ).toUpperCase();
                    }
                }

                const requestId = h.get('x-ct-request-id') || h.get('request-id') || 'N/A';

                return {
                    provider: 'State Cloud CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        'Adobe Experience Manager': {
            getInfo: (h, rule) => {
                let cache = getCacheStatus(h);
                let pop = 'N/A';
                const dispatcher = h.get('x-dispatcher');
                if (dispatcher) {
                    // Extract region like "euwest1" from "dispatcher2euwest1-b80"
                    const match = dispatcher.match(/dispatcher\d+([a-z0-9]+)-/i);
                    if (match) pop = match[1].toUpperCase();
                }
                const vhost = h.get('x-vhost') || 'N/A';
                return {
                    provider: 'Adobe Experience Manager',
                    cache: cache,
                    pop: pop,
                    extra: `Vhost: ${vhost}`,
                };
            },
        },
        QRATOR: {
            getInfo: (h, rule) => {
                // Check for x-nextjs-cache first, then fallback to generic cache status
                let cache = h.get('x-nextjs-cache') || getCacheStatus(h);
                if (cache) cache = cache.toUpperCase();

                const instance = h.get('x-app-instance-ing') || 'N/A';

                return {
                    provider: 'QRATOR',
                    cache: cache,
                    pop: 'N/A',
                    extra: `Instance: ${instance}`,
                };
            },
        },
        'Huawei Cloud CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const xHCache = h.get('x-h-cache-status');
                const xCacheStatus = h.get('x-cache-status');
                const via = h.get('via');

                if (xHCache) {
                    const normalized = normalizeCacheToken(xHCache.split(',')[0]);
                    cache = normalized !== 'N/A' ? normalized : xHCache.toUpperCase();
                } else if (xCacheStatus) {
                    const normalized = normalizeCacheToken(xCacheStatus.split(',')[0]);
                    cache = normalized !== 'N/A' ? normalized : xCacheStatus.toUpperCase();
                } else if (h.get('nginx-hit') === '1') {
                    cache = 'HIT';
                } else if (via) {
                    const viaCacheMatch = via.match(/(?:^|[,\[])(TCP_[A-Z_]+)(?:[,\]])/i);
                    if (viaCacheMatch && viaCacheMatch[1]) {
                        cache = normalizeCacheToken(viaCacheMatch[1]);
                    }
                }
                if (cache === 'N/A') {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                if (via) {
                    const match = via.match(/(?:HCDN|CHN)-([a-zA-Z0-9]+)/i);
                    if (match) {
                        const loc = match[1];
                        const compound = loc.match(/^([a-z]{2})([a-z]+)/i);
                        if (compound) {
                            pop = (compound[1] + '-' + compound[2]).toUpperCase();
                        } else {
                            pop = loc.toUpperCase();
                        }
                    }
                }

                // Extract x-ccdn-req-id (format: x-ccdn-req-id-46b1)
                let requestId = 'N/A';
                for (const [key, value] of h.entries()) {
                    if (key.startsWith('x-ccdn-req-id')) {
                        requestId = value;
                        break;
                    }
                }
                if (requestId === 'N/A') {
                    requestId = h.get('x-obs-request-id') || h.get('x-hw-request-id') || 'N/A';
                }

                return {
                    provider: 'Huawei Cloud CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        'Baidu Cloud CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const ohcCacheHit = h.get('ohc-cache-hit');
                const xCacheStatus = h.get('x-cache-status');

                if (xCacheStatus) {
                    const normalized = normalizeCacheToken(xCacheStatus.split(',')[0]);
                    cache = normalized !== 'N/A' ? normalized : xCacheStatus.toUpperCase();
                } else if (ohcCacheHit) {
                    cache = 'HIT';
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                if (ohcCacheHit) {
                    const popMatch = ohcCacheHit.match(/([a-z]+\d+[a-z0-9]*)/i);
                    if (popMatch && popMatch[1]) {
                        pop = popMatch[1].toUpperCase();
                    }
                }

                const requestId = h.get('x-bce-request-id') || h.get('x-life-unique-id') || 'N/A';

                return {
                    provider: 'Baidu Cloud CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        'KnowSec JiaSuLe': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const bkdCache = h.get('x-bkd-cache');
                if (bkdCache) {
                    cache = bkdCache.toUpperCase();
                } else {
                    cache = getCacheStatus(h);
                }

                // x-via-jsl contains node hash (e.g., "8b19e79,-"), not geographic location
                // So we don't extract POP from it
                const viaJsl = h.get('x-via-jsl');

                return {
                    provider: 'KnowSec JiaSuLe',
                    cache: cache,
                    pop: 'N/A',
                    extra: viaJsl ? `Via-JSL: ${viaJsl}` : 'N/A',
                };
            },
        },

        'ByteDance CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';

                // Priority 1: x-bdcdn-cache-status
                const bdcdnCache = h.get('x-bdcdn-cache-status');
                if (bdcdnCache) {
                    const normalized = normalizeCacheToken(bdcdnCache.split(',')[0]);
                    cache =
                        normalized !== 'N/A'
                            ? normalized
                            : bdcdnCache.replace('TCP_', '').toUpperCase();
                } else {
                    // Priority 2: x-response-cache
                    const responseCache = h.get('x-response-cache');
                    if (responseCache) {
                        const normalized = normalizeCacheToken(responseCache.split(',')[0]);
                        cache =
                            normalized !== 'N/A'
                                ? normalized
                                : responseCache.replace('edge_', '').toUpperCase();
                    } else {
                        // Priority 3: server-timing
                        const serverTiming = h.get('server-timing');
                        if (serverTiming) {
                            const match = serverTiming.match(/cdn-cache;desc=([^,]+)/);
                            if (match) {
                                const normalized = normalizeCacheToken(match[1]);
                                cache = normalized !== 'N/A' ? normalized : match[1].toUpperCase();
                            }
                        }
                    }
                }

                // Fallback to x-tt-trace-tag or generic
                if (cache === 'N/A') {
                    const ttTrace = h.get('x-tt-trace-tag');
                    if (ttTrace) {
                        const match = ttTrace.match(/cdn-cache=([^;]+)/);
                        if (match) {
                            const normalized = normalizeCacheToken(match[1]);
                            cache = normalized !== 'N/A' ? normalized : match[1].toUpperCase();
                        }
                    }
                }
                if (cache === 'N/A') cache = getCacheStatus(h);

                const pop = getByteViaPop(h.get('via'));

                const traceId =
                    h.get('x-tt-trace-id') ||
                    h.get('x-tt-logid') ||
                    h.get('x-tos-request-id') ||
                    'N/A';

                return {
                    provider: 'ByteDance CDN',
                    cache: cache,
                    pop: pop,
                    popKind: 'node-code',
                    extra: `Trace-ID: ${traceId}`,
                };
            },
        },
        UpYun: {
            getInfo: (h) => {
                const via = h.get('via') || '';
                const match = via.match(/(?:^|[\s,])[VST]\.(mix-[a-z]{2}-[a-z]+-\d+)/i);
                return {
                    provider: 'UpYun',
                    cache: getCacheStatus(h),
                    pop: match ? match[1].toUpperCase() : 'N/A',
                    popKind: 'node-code',
                    extra: `Req-ID: ${h.get('x-request-id') || 'N/A'}`,
                };
            },
        },
        Netlify: {
            getInfo: (h, rule) => {
                let pop = 'N/A';
                const serverTiming = h.get('server-timing');
                if (serverTiming) {
                    const match = serverTiming.match(/dc;desc="?([^",]+)"?/);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }
                return {
                    provider: 'Netlify',
                    cache: getCacheStatus(h),
                    pop: pop,
                    extra: `Req-ID: ${h.get('x-nf-request-id') || 'N/A'}`,
                };
            },
        },
        BunnyCDN: {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const cdnCache = h.get('cdn-cache');
                if (cdnCache) {
                    cache = cdnCache.toUpperCase();
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                const server = h.get('server');
                if (server) {
                    // Extract POP from server header like "BunnyCDN-LA1-912" -> "LA1"
                    const match = server.match(/BunnyCDN-([A-Z0-9]+)-/i);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }

                const requestId = h.get('cdn-requestid') || 'N/A';

                return {
                    provider: 'BunnyCDN',
                    cache: cache,
                    pop: pop,
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        Medianova: {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                const cacheStatus = h.get('x-cache-status');
                if (cacheStatus) {
                    // Parse format like "Edge : HIT," or "Edge : MISS,"
                    const match = cacheStatus.match(/Edge\s*:\s*([A-Z]+)/i);
                    if (match && match[1]) {
                        cache = match[1].toUpperCase();
                    }
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                const edgeLocation = h.get('x-edge-location');
                if (edgeLocation) {
                    // Extract POP from format like "SG-378" -> "SG"
                    const match = edgeLocation.match(/^([A-Z]{2,3})-/i);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }

                const requestId = h.get('x-mnrequest-id') || 'N/A';

                return {
                    provider: 'Medianova',
                    cache: cache,
                    pop: pop,
                    extra: `Req-ID: ${requestId}`,
                };
            },
        },
        CacheFly: {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                // x-cf3: H = HIT, M = MISS, P = PASS/BYPASS, R = REVALIDATED/MISS
                const cf3 = h.get('x-cf3');
                if (cf3) {
                    const code = cf3.trim().toUpperCase();
                    if (code === 'H') {
                        cache = 'HIT';
                    } else if (code === 'M' || code === 'R') {
                        cache = 'MISS';
                    } else if (code === 'P') {
                        cache = 'BYPASS';
                    }
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                const cf1 = h.get('x-cf1');
                if (cf1) {
                    // Extract POP from format like "28787:fP.tko2:co:1765918716:cacheN.tko2-01:M"
                    // Looking for pattern like "tko2" or "cache location"
                    const match = cf1.match(/\.([a-z]{3,4}\d*)[:\-\.]/i);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }

                const requestId = h.get('x-cf-reqid') || 'N/A';
                const age = h.get('cf4age') || 'N/A';

                return {
                    provider: 'CacheFly',
                    cache: cache,
                    pop: pop,
                    extra: `Req-ID: ${requestId}, Age: ${age}s`,
                };
            },
        },
        'SwiftServe CDN': {
            getInfo: (h, rule) => {
                let cache = 'N/A';
                let pop = 'N/A';

                // Parse x-cache header: "HIT from da010.vn17.swiftserve.com:443"
                const xCache = h.get('x-cache');
                if (xCache) {
                    // Extract cache status
                    if (xCache.toUpperCase().includes('HIT')) {
                        cache = 'HIT';
                    } else if (xCache.toUpperCase().includes('MISS')) {
                        cache = 'MISS';
                    }

                    // Extract POP from domain: da010.vn17.swiftserve.com -> VN17
                    const match = xCache.match(/from\s+([a-z0-9]+)\.([a-z0-9]+)\.swiftserve\.com/i);
                    if (match && match[2]) {
                        pop = match[2].toUpperCase();
                    }
                }

                // Fallback to generic cache status if not found
                if (cache === 'N/A') {
                    cache = getCacheStatus(h);
                }

                return {
                    provider: 'SwiftServe CDN',
                    cache: cache,
                    pop: pop,
                    extra: 'Detected via x-cache header',
                };
            },
        },
        SiteGround: {
            getInfo: (h, rule) => {
                let cache = 'N/A';

                // Extract cache status from x-proxy-cache header
                const proxyCache = h.get('x-proxy-cache');
                if (proxyCache) {
                    cache = proxyCache.toUpperCase();
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                // Extract POP from x-ce header: "asia-northeast1-zp5x" -> "ASIA-NORTHEAST1"
                const xCe = h.get('x-ce');
                if (xCe) {
                    // Remove the trailing hash part (e.g., "-zp5x")
                    const match = xCe.match(/^([a-z]+-[a-z]+\d+)/i);
                    if (match && match[1]) {
                        pop = match[1].toUpperCase();
                    }
                }

                const requestId = h.get('x-proxy-cache-info') || 'N/A';

                return {
                    provider: 'SiteGround',
                    cache: cache,
                    pop: pop,
                    extra: `Cache-Info: ${requestId}`,
                };
            },
        },
        StackPath: {
            getInfo: (h, rule) => {
                let cache = 'N/A';

                // Priority 1: x-cdn-cache-status (StackCDN)
                const cdnCache = h.get('x-cdn-cache-status');
                if (cdnCache) {
                    cache = cdnCache.toUpperCase();
                } else {
                    // Priority 2: x-scp-cache-status (newer StackPath)
                    const scpCache = h.get('x-scp-cache-status');
                    if (scpCache) {
                        cache = scpCache.toUpperCase();
                    } else {
                        // Priority 3: x-proxy-cache (older configs)
                        const proxyCache = h.get('x-proxy-cache');
                        if (proxyCache) {
                            cache = proxyCache.toUpperCase();
                        } else {
                            cache = getCacheStatus(h);
                        }
                    }
                }

                let pop = 'N/A';

                // Priority 1: x-via (StackCDN) - e.g., "NRT1"
                const xVia = h.get('x-via');
                if (xVia) {
                    pop = xVia.toUpperCase();
                } else {
                    // Priority 2: x-scp-served-by (newer StackPath)
                    const servedBy = h.get('x-scp-served-by');
                    if (servedBy) {
                        const match = servedBy.match(/([A-Z]{3,4})/i);
                        if (match && match[1]) {
                            pop = match[1].toUpperCase();
                        }
                    }
                }

                // Extra info: show origin cache status if available
                const originCache = h.get('x-origin-cache-status');
                const cacheInfo = h.get('x-proxy-cache-info');

                let extra = 'Detected via StackCDN/StackPath headers';
                if (originCache) {
                    extra = `Origin: ${originCache}`;
                } else if (cacheInfo && cacheInfo !== 'N/A') {
                    extra = `Cache-Info: ${cacheInfo}`;
                }

                return {
                    provider: 'StackPath',
                    cache: cache,
                    pop: pop,
                    extra: extra,
                };
            },
        },
        Zenlayer: {
            getInfo: (h) => {
                let cache = h.get('hittype') || 'N/A';
                if (cache !== 'N/A') {
                    cache = cache.replace('TCP_', '').toUpperCase();
                } else {
                    cache = getCacheStatus(h);
                }

                let pop = 'N/A';
                const via = h.get('via');
                if (via) {
                    const parts = via.split(',');
                    for (let i = parts.length - 1; i >= 0; i--) {
                        const match = parts[i].match(/[A-Z]{2}\.([A-Z]{3})\d+/i);
                        if (match && match[1]) {
                            pop = match[1].toUpperCase();
                            break;
                        }
                    }
                }

                const requestId = h.get('x-tiggee') || 'N/A';

                return {
                    provider: 'Zenlayer',
                    cache: cache,
                    pop: pop,
                    extra: requestId !== 'N/A' ? `Tiggee: ${requestId}` : 'N/A',
                };
            },
        },
        Melbicom: {
            getInfo: (h) => {
                let cache = h.get('x-swifty-cache-status') || getCacheStatus(h);
                let pop = h.get('x-swifty-node') || 'N/A';
                if (pop !== 'N/A') {
                    pop = pop.toUpperCase();
                }
                let requestId = h.get('x-tiggee') || 'N/A';

                return {
                    provider: 'Melbicom',
                    cache: cache,
                    pop: pop,
                    extra: requestId !== 'N/A' ? `Tiggee: ${requestId}` : 'N/A',
                };
            },
        },
    };

    function loadRules() {
        try {
            const rulesText = GM_getResourceText('cdn_rules');
            if (rulesText) {
                cdnRules = JSON.parse(rulesText);
                console.log('[CDN Info] Loaded rules from resource');
            } else {
                console.warn('[CDN Info] No cdn_rules resource found');
            }
        } catch (e) {
            console.error('[CDN Info] Failed to load rules:', e);
        }
    }

    // Generic Info Extractor
    function genericGetInfo(h, rule, providerName) {
        let pop = 'N/A';
        if (rule.pop_header) {
            const val = h.get(rule.pop_header);
            if (val) {
                if (rule.pop_regex) {
                    const match = val.match(new RegExp(rule.pop_regex, 'i'));
                    if (match && match[1]) pop = match[1].toUpperCase();
                } else {
                    // Default heuristic - extract airport code from value
                    // Skip cache-status-like tokens ("HIT", "MISS", "BYPASS", ...)
                    // so a pop_header that actually carries a cache status doesn't
                    // produce a bogus POP value.
                    const cacheLikeTokens =
                        /^(HIT|MISS|BYPASS|DYNAMIC|STALE|REVALIDATED|N\/A|UNKNOWN)$/i;
                    if (cacheLikeTokens.test(val.trim())) {
                        // leave pop as N/A
                    } else {
                        // First try to match letters at the start
                        const letterMatch = val.trim().match(/^([A-Z]+)/i);
                        if (letterMatch && letterMatch[1].length >= 3) {
                            // If we have 3+ letters at start, use first 3-4
                            pop = letterMatch[1]
                                .substring(0, Math.min(4, letterMatch[1].length))
                                .toUpperCase();
                        } else {
                            // For hyphenated formats like "AS-JP-HND-HYBRID", find the 3-4 letter part
                            const parts = val.trim().split(/[-_]/);
                            for (const part of parts) {
                                const partMatch = part.match(/^([A-Z]+)$/i);
                                if (
                                    partMatch &&
                                    partMatch[1].length >= 3 &&
                                    partMatch[1].length <= 4
                                ) {
                                    pop = partMatch[1].toUpperCase();
                                    break;
                                }
                            }
                            // If still not found, use first part
                            if (pop === 'N/A' && parts.length > 0) {
                                pop = parts[0].toUpperCase();
                            }
                        }
                    }
                }
            }
        }

        let extra = 'N/A';
        if (rule.id_header) {
            extra = `${rule.id_header}: ${h.get(rule.id_header) || 'N/A'}`;
        }

        return {
            provider: providerName,
            cache: getCacheStatus(h),
            pop: pop,
            extra: extra,
        };
    }

    // --- Extended Information Functions ---
    function getServerInfo(h) {
        const server = h.get('server');
        if (!server) return 'N/A';

        // Clean up server string: handle cases like "AkamaiGHost; opt=..." or "nginx/1.2.3"
        return server.split(';')[0].trim();
    }

    function getConnectionInfo(response) {
        // Get TLS version from response if available
        // Note: This is not directly available in fetch API, but we can infer from other headers
        const protocol = response.url.startsWith('https') ? 'HTTPS' : 'HTTP';
        return protocol;
    }

    function formatLatency(milliseconds) {
        if (!Number.isFinite(milliseconds) || milliseconds < 0) return 'N/A';
        if (milliseconds < 1000) return `${Math.round(milliseconds)} ms`;
        return `${(milliseconds / 1000).toFixed(milliseconds < 10000 ? 2 : 1)} s`;
    }

    function formatProtocol(nextHopProtocol) {
        if (!nextHopProtocol) return null;
        const normalized = String(nextHopProtocol).trim().toLowerCase();
        if (normalized === 'h2') return 'HTTP/2';
        if (normalized === 'h3') return 'HTTP/3';
        return normalized.toUpperCase();
    }

    function getConnectDescription(latency) {
        if (!latency) return 'Connection timing is unavailable.';
        if (latency.reused === true) {
            return 'TCP/TLS connection was reused; no new handshake was needed for this probe.';
        }
        if (latency.connectMs !== null) {
            return `TCP + TLS handshake took ${latency.connectMs} ms. Closest browser-side equivalent of a network round trip.`;
        }
        return 'Connection timing is unavailable.';
    }

    function createLatency(startTime, endTime, method = 'HEAD', networkMs = null) {
        const ttfbMs = Math.max(0, endTime - startTime);
        return {
            value: formatLatency(ttfbMs),
            ttfbMs: Math.round(ttfbMs),
            networkMs: Number.isFinite(networkMs) && networkMs >= 0 ? Math.round(networkMs) : null,
            method,
        };
    }

    function getResourceTiming(url) {
        const timing = { networkMs: null, protocol: null, connectMs: null, reused: null };
        try {
            const entries = performance.getEntriesByType('resource');
            for (let index = entries.length - 1; index >= 0; index--) {
                const entry = entries[index];
                if (entry.name !== url || entry.entryType !== 'resource') continue;
                let networkMs = null;
                if (entry.responseStart >= entry.startTime && entry.responseStart > 0) {
                    networkMs = entry.responseStart - entry.startTime;
                } else if (entry.responseEnd >= entry.startTime && entry.responseEnd > 0) {
                    networkMs = entry.responseEnd - entry.startTime;
                }
                timing.networkMs = Number.isFinite(networkMs) && networkMs >= 0 ? networkMs : null;
                timing.protocol = entry.nextHopProtocol || null;
                if (entry.connectEnd > entry.connectStart && entry.connectStart > 0) {
                    timing.connectMs = Math.round(entry.connectEnd - entry.connectStart);
                    timing.reused = false;
                } else if (entry.connectEnd > 0 || entry.startTime > 0) {
                    timing.reused = true;
                }
                break;
            }
        } catch (error) {
            console.debug('[CDN Detector] Resource timing unavailable:', error.message);
        }
        return timing;
    }

    function getAdditionalInfo(h) {
        // Get content type
        const contentType = h.get('content-type');
        if (!contentType) return '';

        // Extract just the MIME type
        const mimeType = contentType.split(';')[0].trim();
        return `Type: ${mimeType}`;
    }

    // Escape a string for safe interpolation into HTML text/attribute context.
    // Header and DNS values are attacker/network controlled, so they must never
    // reach innerHTML unescaped.
    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // Enhanced parseInfo function with Scoring System
    function parseInfo(response) {
        if (Object.keys(cdnRules).length === 0) loadRules();

        const h = response.headers;
        const lowerCaseHeaders = new Map();
        for (const [key, value] of h.entries()) {
            lowerCaseHeaders.set(key.toLowerCase(), value);
        }

        const candidates = [];

        for (const [name, rule] of Object.entries(cdnRules)) {
            let score = 0;
            // 1. Header Checks
            // - Exact Key Match: +20
            // - Regex Value Match: +60
            if (rule.headers) {
                for (const [header, val] of Object.entries(rule.headers)) {
                    if (lowerCaseHeaders.has(header)) {
                        if (val === null) {
                            score += 20;
                        } else {
                            if (new RegExp(val, 'i').test(lowerCaseHeaders.get(header))) {
                                score += 60;
                            }
                        }
                    }
                }
            }

            // 2. ID Header Check (Strong Signal) -> +50 for CDN-unique headers,
            //    only +10 for generic headers that many servers also emit.
            const genericIdHeaders = [
                'x-request-id',
                'x-served-by',
                'x-cache',
                'cache',
                'x-id',
                'x-cache-status',
                'x-link-via',
                'x-via',
                'x-cache-lookup',
                'x-cdn-request-id',
                'x-tos-request-id',
                'x-response-cache',
            ];
            if (rule.id_header && lowerCaseHeaders.has(rule.id_header)) {
                score += genericIdHeaders.includes(rule.id_header.toLowerCase()) ? 10 : 50;
            }

            // 3. Server Header Check -> +10 (or +50 for unique signatures)
            if (rule.server) {
                const server = lowerCaseHeaders.get('server');
                if (server && new RegExp(rule.server, 'i').test(server)) {
                    // Unique server signatures get higher weight (+50)
                    // These are exclusive to specific CDNs and should almost guarantee a win against generic headers
                    const uniqueServers = [
                        'TLB',
                        'Byte-nginx',
                        'AkamaiGHost',
                        'cloudflare',
                        'Lego Server',
                        'edgeone',
                        'CloudWAF',
                        'SLT-MID', // Tencent
                        'ESA', // Alibaba
                        'yunjiasu',
                        'JSP3', // Baidu
                        'EdgeNext',
                        'ChinaCache',
                        'MNCDN',
                        'CFS', // CacheFly
                        'ECS',
                        'ECAcc', // Edgio
                        'PWS',
                        'ChinaNetCenter', // Wangsu
                        'BunnyCDN',
                        'keycdn',
                        'stackpath',
                        'HuaweiCloud',
                        'CDN77',
                        'Netlify',
                        'HiNetCDN',
                        'QRATOR',
                        'Zen/',
                    ];
                    const isUnique = uniqueServers.some((sig) =>
                        new RegExp(sig, 'i').test(rule.server)
                    );
                    score += isUnique ? 50 : 10;
                }
            }

            // 4. Via Header Check -> +10
            if (rule.via) {
                const via = lowerCaseHeaders.get('via');
                if (via && new RegExp(rule.via, 'i').test(via)) {
                    score += 10;
                }
            }

            // 5. Cookie Check -> +20
            // Match against individual Set-Cookie name=value pairs rather than a
            // loose substring of the joined header, to avoid false positives.
            if (rule.cookies) {
                const cookieHeader = lowerCaseHeaders.get('set-cookie') || '';
                const cookiePairs = cookieHeader
                    .split(/,(?=[^;]+=[^;]*)/)
                    .map((c) => c.trim())
                    .flatMap((c) => c.split(';').slice(0, 1))
                    .map((c) => c.trim())
                    .filter(Boolean);
                for (const [cName, cVal] of Object.entries(rule.cookies)) {
                    for (const pair of cookiePairs) {
                        const eq = pair.indexOf('=');
                        const name = eq === -1 ? pair : pair.slice(0, eq);
                        const value = eq === -1 ? '' : pair.slice(eq + 1);
                        if (name !== cName) continue;
                        if (cVal === null || value.includes(cVal)) {
                            score += 20;
                            break;
                        }
                    }
                }
            }

            // 6. Custom Logic Match -> +20
            if (rule.custom_check_logic === 'check_aws_compat') {
                if (lowerCaseHeaders.has('x-amz-cf-id')) {
                    const via = lowerCaseHeaders.get('via') || '';
                    if (!via.includes('cloudfront.net')) {
                        score += 20;
                    }
                }
            }

            if (score > 0) {
                // Add base priority from rules
                score += rule.priority || 0;

                const handler = customHandlers[name]?.getInfo || genericGetInfo;
                candidates.push({
                    ...handler(lowerCaseHeaders, rule, name),
                    score: score,
                });
            }
        }

        if (candidates.length > 0) {
            // Sort by score descending
            candidates.sort((a, b) => b.score - a.score);
            const winner = candidates[0];

            // Console log for debugging the scoring decision
            if (candidates.length > 1) {
                console.log(
                    `[CDN Scoring] Winner: ${winner.provider} (${winner.score}) vs Runner-up: ${candidates[1].provider} (${candidates[1].score})`
                );
            }

            // Add extended information
            winner.server = getServerInfo(lowerCaseHeaders);
            if (winner.server === 'N/A' && winner.provider) {
                winner.server = winner.provider; // Intelligent fallback check
            }
            winner.connection = getConnectionInfo(response);
            winner.additional = getAdditionalInfo(lowerCaseHeaders);

            return winner;
        }

        // Fallback: No CDN detected, check if server header exists
        const server = lowerCaseHeaders.get('server');
        const result = {
            provider: server || 'Unknown',
            cache: getCacheStatus(lowerCaseHeaders),
            pop: 'N/A',
            extra: server ? 'No CDN detected' : 'No server header found',
            server: getServerInfo(lowerCaseHeaders),
            connection: getConnectionInfo(response),
            additional: getAdditionalInfo(lowerCaseHeaders),
        };
        return result;
    }

    // --- Icons & Assets ---
    const cdnIcons = {
        CDNetworks:
            '<svg viewBox="0 0 41.6 42.65"><path fill="currentColor" fill-opacity="0.95" d="M32.28,17.54c-.04,1.27-.26,2.53-.65,3.74-.74,2.28-1.92,4.39-3.47,6.21-.19.23-.39.46-.59.66-3.22,3.49-7.22,5.4-10.62,5.3-1.53,0-3.01-.53-4.2-1.5-1.63-1.49-2.51-3.63-2.4-5.83,3.66-.82,6.93-2.87,9.26-5.81,1.58-1.86,2.78-4.01,3.53-6.33.15-.72.85-1.19,1.57-1.04.21.04.41.13.57.27.44.26,1.91,1.17,3.6,2.22.3-1.47.36-2.98.17-4.47.3.17.58.36.84.58,1.67,1.53,2.55,3.74,2.39,6"/><path fill="currentColor" fill-opacity="0.7" d="M14.48,16.01c4.4-5.24,10.67-7.34,14.57-5.05.19,1.49.13,3-.17,4.47-1.69-1.05-3.16-2-3.6-2.22-.57-.46-1.41-.37-1.87.2-.13.17-.23.36-.27.57-.75,2.32-1.95,4.47-3.53,6.33-2.33,2.94-5.6,4.99-9.26,5.81.19-3.74,1.64-7.31,4.13-10.11"/><path fill="currentColor" fill-opacity="0.6" d="M.04,24.46H.04c-.12,5.42,2.2,10.61,6.31,14.15,7.66,6.43,19.6,5,27.69-2.93.54-.48.59-1.31.11-1.85-.09-.1-.2-.19-.32-.26-.28-.24-1.46-1.3-2.76-2.43s-3-2.63-3.42-2.95h-.05c-.8-.7-2.01-.64-2.75.12-2.25,2.23-4.93,3.99-7.87,5.18-4.81,1.88-9.66,1.64-13-1.17C.99,29.84-.21,25.76.29,21.33c0-.09,0-.19,0-.28v-.05l.12-.76c-.27,1.39-.41,2.8-.41,4.22h.04Z"/><path fill="currentColor" fill-opacity="0.8" d="M23.78,0c-2.98.04-5.92.68-8.64,1.9h-.08c-.26.12-.51.23-.76.36s-.63.31-.94.48c-.31.17-.46.25-.7.38l-.37.23c-.24.14-.49.3-.74.47-.46.3-.92.61-1.36,1-.24.17-.46.36-.69.54-.47.38-.93.79-1.39,1.22-.18.16-.36.34-.53.51-.13.12-.25.25-.36.38C12.91,1.77,20.85.3,25.62,4.3c1.97,1.7,3.2,4.1,3.43,6.69.19,1.49.13,3-.17,4.47-.11.66-.26,1.31-.46,1.94-.24.94.17,1.92,1,2.41l2.18,1.5c1.22.84,2.73,1.84,4,2.72s2.44,1.63,2.79,1.85c1.17.71,1.85,0,2-.47,2.64-7.93.96-16.34-5.04-21.38C32.16,1.42,28.16,0,24.04.03l-.26-.03Z"/></svg>',
        'Kingsoft Cloud CDN':
            '<svg viewBox="0 0 1545 1542"><path fill="currentColor" fill-rule="evenodd" d="M1083.4,683.3c-6.27-.67-12.67-1-19.2-1-39,0-74.4,14.3-102,38,13.3-27.6,20.7-58.7,20.7-91.2-.33-13.13-1.67-25.93-4-38.4-18.2-97.6-103.9-171.5-206.9-171.5s-188.7,73.9-206.9,171.5c-2,12.3-3.5,25.1-3.5,38.4,0,32.5,7.4,63.6,20.7,91.2-27.6-23.7-63.5-38-102.5-38-6.53,0-12.77.33-18.7,1-78.3,9.4-138.9,75.9-138.9,156.2,0,87.2,70.4,157.6,157.6,157.6,56.2,0,105.5-29.5,133.6-73.9,3.27-5.27,6.2-10.83,8.8-16.7,9.9-20.2,15.3-42.9,15.3-67,0-16.8-3-33-7.9-48.3,16.8,6.4,31.1,17.2,41.4,31l3.9,5.9c12.4-17.7,29.1-32,48.3-41.3,16.8-7.9,35-12.4,54.7-12.4,40.4,0,75.9,19.3,99,48.8l6.9,9.9c28.1,39.9,77.9,110.8,78.4,111.8,21.2,29.1,55.2,49.3,94.1,51.7l7.9.5h0c87.2,0,157.6-70.4,157.6-157.6,0-80.3-60.1-146.8-138.4-156.2Z"/><path fill="currentColor" fill-rule="evenodd" d="M772.2.5C345.4.5.4,344.9.4,771s345,770.5,771.8,770.5h0c426.9,0,771.9-344.4,771.9-770.5S1199.1.5,772.2.5ZM1074.5,1102.6l-10.3.4c-73.4,0-139.5-34.9-181.3-88.6l-116.8-166.5c-11.8-14.3-29.1-23.2-48.8-23.2-13.8,0-26.1,4.4-36.4,11.3l184.7,264.1c17.3,24.1,45.3,39.4,76.9,39.4,13.8,0,27.1-3,39.4-8.4-21.7,25.2-52.2,42.9-86.7,48.8-7.93,1.33-16.17,2-24.7,2-48.7,0-92.1-24.2-119.2-61.1l-74.4-106.4c-48.3,54.2-118.7,88.6-197.1,88.6-145.3,0-263.6-117.7-263.6-263.5s107.4-252.3,243.9-262.1c24.7-150.3,155.2-264.6,311.9-264.6s287.2,114.3,311.9,264.6h0c136.5,9.8,244.4,123.6,244.4,262.1s-112.9,257.6-253.8,263.1Z"/></svg>',
        'State Cloud CDN':
            '<svg viewBox="0 0 44.54 27"><path fill="currentColor" fill-rule="evenodd" d="M28.78,3.64c3.49-.7,7.01,1.15,8.33,4.4h0c4.27,1.06,7.43,4.84,7.43,9.34,0,5.32-4.41,9.63-9.86,9.63-4.11,0-7.62-2.46-9.1-5.94-.45-1.06-.72-2.22-.74-3.43h-2.49c-.17,0-.26-.21-.14-.32l5.07-4.95c.09-.09.25-.09.34,0l5.07,4.96c.12.12.04.32-.14.32h-2.63c.09.61.28,1.21.6,1.78,1.44,2.55,4.75,3.45,7.34,1.96,2.26-1.3,3.21-4.12,2.18-6.48-1.08-2.47-3.81-3.63-6.28-2.97.51-1.61-.17-3.4-1.74-4.26-1.56-.86-3.49-.49-4.62.78h0s0,0,0,0c-1.26-2.93-4.38-4.83-7.78-4.43-3.66.42-6.39,3.37-6.59,6.84-1.83-.96-4.13-.99-6.08.24-2.17,1.37-3.2,4.03-2.48,6.46.78,2.65,3.2,4.24,5.74,4.24h13.28c.1,0,.19.06.23.16.62,1.42,1.52,2.69,2.63,3.76.1.09.03.26-.1.26H10.23s0,0,0,0h0C4.57,25.95,0,21.47,0,15.96,0,10.45,4.58,5.98,10.22,5.98h.02C12.14,2.43,15.96,0,20.35,0c3.34,0,6.35,1.41,8.44,3.64Z"/></svg>',
        'Adobe Experience Manager':
            '<svg viewBox="0 0 24 21.24"><path fill="currentColor" d="M14.24,21.24l-1.74-4.85h-4.38l3.68-9.26,5.58,14.11h6.63L15.15,0h-6.25L0,21.24h14.24Z"/></svg>',
        'Huawei Cloud CDN':
            '<svg viewBox="0 0 36.45 27.36"><path fill="currentColor" fill-rule="evenodd" d="M4.47,14.49c2.78,2.7,9.51,6.11,11.07,6.88.02,0,.1.04.15-.03,0,0,.06-.05.03-.13h0C11.44,11.89,5.58,4.82,5.58,4.82c0,0-3.19,3.01-2.96,6.03.12,2.28,1.85,3.63,1.85,3.63Z"/><path fill="currentColor" fill-rule="evenodd" d="M14.65,23.65c-.03-.1-.14-.1-.14-.1h0l-11.21.39c1.22,2.16,3.26,3.84,5.4,3.32,1.47-.37,4.81-2.68,5.9-3.46h0c.09-.08.05-.14.05-.14Z"/><path fill="currentColor" fill-rule="evenodd" d="M4.16,22.26c1.08.44,2.14.47,2.14.47.17.03,6.66,0,8.4,0,.07,0,.12-.07.12-.07.05-.09-.04-.17-.04-.17h0C9.86,19.17.32,14.09.32,14.09c-.87,2.67.3,4.82.3,4.82,1.21,2.56,3.53,3.34,3.53,3.34Z"/><path fill="currentColor" fill-rule="evenodd" d="M33.14,23.94l-11.22-.39h0s-.1,0-.13.09c0,0-.03.1.04.15h0c1.08.76,4.32,3.03,5.89,3.47,0,0,2.9.98,5.41-3.33Z"/><path fill="currentColor" fill-rule="evenodd" d="M20.74,21.16s-.05.11.03.18c0,0,.08.05.15,0h0c1.6-.8,8.28-4.18,11.05-6.86,0,0,1.75-1.4,1.85-3.65.2-3.13-2.96-6.02-2.96-6.02,0,0-5.84,7.04-10.12,16.33h0Z"/><path fill="currentColor" fill-rule="evenodd" d="M19.18,20.32c0,.1.09.13.09.13.11.04.16-.06.16-.06h0c1.08-1.55,5.92-8.7,6.9-13.05,0,0,.54-2.11.02-3.54,0,0-.74-2.73-3.7-3.44,0,0-.85-.22-1.77-.34h0s-3.32,4.25-1.7,20.32h0Z"/><path fill="currentColor" fill-rule="evenodd" d="M17.01,20.4c.07.07.13.04.13.04.12-.04.11-.14.11-.14h0C18.87,4.25,15.56,0,15.56,0c-.48.04-1.8.34-1.8.34-2.97.76-3.67,3.44-3.67,3.44-.54,1.69.02,3.54.02,3.54.99,4.38,5.85,11.57,6.9,13.08Z"/><path fill="currentColor" fill-rule="evenodd" d="M36.13,14.08s-9.52,5.09-14.44,8.4h0s-.09.05-.05.16c0,0,.04.08.12.08h0c1.77,0,8.44,0,8.61-.02,0,0,.86-.04,1.93-.44,0,0,2.38-.75,3.6-3.43,0,0,1.09-2.2.24-4.75Z"/></svg>',
        Gcore: '<svg viewBox="0 0 100.15 116"><path fill="currentColor" fill-rule="evenodd" d="M100.15,57.6c0,31.81-25.79,57.6-57.6,57.6-12.35.02-24.38-3.95-34.3-11.32,1.64.92,3.33,1.75,5.07,2.5,6.59,2.84,13.69,4.31,20.87,4.31,27.72-.01,50.76-21.36,52.88-49,.14-1.26.22-2.52.24-3.78,0-1.61-.13-3.47-.3-5.17-.01-.16-.02-.33-.03-.49,0-.19-.01-.38-.03-.56l-.05.05c-.24-2.21-.49-3.91-.49-3.91h-41.8l-3.25,6.08-7.46,14.1h31.58c-1.17,3.49-2.91,6.77-5.17,9.68-6.22,8.15-15.89,12.92-26.14,12.92-3.87,0-7.71-.7-11.34-2.04C9.85,83.81,1.2,71.44,1.19,57.6c0-18.23,14.77-33,33-33.01,6.99-.01,13.81,2.21,19.45,6.34l4.33-8.11,5.16-9.75c-8.61-5.61-18.67-8.59-28.95-8.58-9.02,0-17.88,2.3-25.76,6.68C17.98,4.16,29.78,0,42.55,0c31.81,0,57.6,25.79,57.6,57.6h0Z"/></svg>',
        Cloudflare:
            '<svg viewBox="0 0 256 116" preserveAspectRatio="xMidYMid"><path fill="currentColor" d="M176.332 108.348c1.593-5.31 1.062-10.622-1.593-13.809-2.656-3.187-6.374-5.31-11.154-5.842L71.17 87.634c-.531 0-1.062-.53-1.593-.53-.531-.532-.531-1.063 0-1.594.531-1.062 1.062-1.594 2.124-1.594l92.946-1.062c11.154-.53 22.839-9.56 27.087-20.182l5.312-13.809c0-.532.531-1.063 0-1.594C191.203 20.182 166.772 0 138.091 0 111.535 0 88.697 16.995 80.73 40.896c-5.311-3.718-11.684-5.843-19.12-5.31-12.747 1.061-22.838 11.683-24.432 24.43-.531 3.187 0 6.374.532 9.56C16.996 70.107 0 87.103 0 108.348c0 2.124 0 3.718.531 5.842 0 1.063 1.062 1.594 1.594 1.594h170.489c1.062 0 2.125-.53 2.125-1.594l1.593-5.842Z"/><path fill="currentColor" fill-opacity="0.72" d="M205.544 48.863h-2.656c-.531 0-1.062.53-1.593 1.062l-3.718 12.747c-1.593 5.31-1.062 10.623 1.594 13.809 2.655 3.187 6.373 5.31 11.153 5.843l19.652 1.062c.53 0 1.062.53 1.593.53.53.532.53 1.063 0 1.594-.531 1.063-1.062 1.594-2.125 1.594l-20.182 1.062c-11.154.53-22.838 9.56-27.087 20.182l-1.063 4.78c-.531.532 0 1.594 1.063 1.594h70.108c1.062 0 1.593-.531 1.593-1.593 1.062-4.25 2.124-9.03 2.124-13.81 0-27.618-22.838-50.456-50.456-50.456"/></svg>',
        Vercel: '<svg viewBox="0 0 256 222" preserveAspectRatio="xMidYMid"><path fill="currentColor" d="m128 0 128 221.705H0z"/></svg>',
        CloudFront:
            '<svg xml:space="preserve" viewBox="0 0 304 182"><path fill="currentColor" d="m86 66 2 9c0 3 1 5 3 8v2l-1 3-7 4-2 1-3-1-4-5-3-6c-8 9-18 14-29 14-9 0-16-3-20-8-5-4-8-11-8-19s3-15 9-20c6-6 14-8 25-8a79 79 0 0 1 22 3v-7c0-8-2-13-5-16-3-4-8-5-16-5l-11 1a80 80 0 0 0-14 5h-2c-1 0-2-1-2-3v-5l1-3c0-1 1-2 3-2l12-5 16-2c12 0 20 3 26 8 5 6 8 14 8 25v32zM46 82l10-2c4-1 7-4 10-7l3-6 1-9v-4a84 84 0 0 0-19-2c-6 0-11 1-15 4-3 2-4 6-4 11s1 8 3 11c3 2 6 4 11 4zm80 10-4-1-2-3-23-78-1-4 2-2h10l4 1 2 4 17 66 15-66 2-4 4-1h8l4 1 2 4 16 67 17-67 2-4 4-1h9c2 0 3 1 3 2v2l-1 2-24 78-2 4-4 1h-9l-4-1-1-4-16-65-15 64-2 4-4 1h-9zm129 3a66 66 0 0 1-27-6l-3-3-1-2v-5c0-2 1-3 2-3h2l3 1a54 54 0 0 0 23 5c6 0 11-2 14-4 4-2 5-5 5-9l-2-7-10-5-15-5c-7-2-13-6-16-10a24 24 0 0 1 5-34l10-5a44 44 0 0 1 20-2 110 110 0 0 1 12 3l4 2 3 2 1 4v4c0 3-1 4-2 4l-4-2c-6-2-12-3-19-3-6 0-11 0-14 2s-4 5-4 9c0 3 1 5 3 7s5 4 11 6l14 4c7 3 12 6 15 10s5 9 5 14l-3 12-7 8c-3 3-7 5-11 6l-14 2z"/><path d="M274 144A220 220 0 0 1 4 124c-4-3-1-6 2-4a300 300 0 0 0 263 16c5-2 10 4 5 8z" fill="currentColor" fill-opacity="0.5"/><path d="M287 128c-4-5-28-3-38-1-4 0-4-3-1-5 19-13 50-9 53-5 4 5-1 36-18 51-3 2-6 1-5-2 5-10 13-33 9-38z" fill="currentColor" fill-opacity="0.5"/></svg>',
        Netlify:
            '<svg viewBox="0 0 256 226" preserveAspectRatio="xMidYMid"><path fill="currentColor" d="M69.181 188.087h-2.417l-12.065-12.065v-2.417l18.444-18.444h12.778l1.704 1.704v12.778zM54.699 51.628v-2.417l12.065-12.065h2.417L87.625 55.59v12.778l-1.704 1.704H73.143z"/><path fill="currentColor" d="M160.906 149.198h-17.552l-1.466-1.466v-41.089c0-7.31-2.873-12.976-11.689-13.174-4.537-.119-9.727 0-15.274.218l-.833.852v53.173l-1.466 1.466H95.074l-1.466-1.466v-70.19l1.466-1.467h39.503c15.354 0 27.795 12.441 27.795 27.795v43.882l-1.466 1.466Z"/><path fill="currentColor" d="M71.677 122.889H1.466L0 121.423V103.83l1.466-1.466h70.211l1.466 1.466v17.593zM254.534 122.889h-70.211l-1.466-1.466V103.83l1.466-1.466h70.211L256 103.83v17.593zM117.876 54.124V1.466L119.342 0h17.593l1.466 1.466v52.658l-1.466 1.466h-17.593zM117.876 223.787v-52.658l1.466-1.466h17.593l1.466 1.466v52.658l-1.466 1.465h-17.593z"/></svg>',
        Nginx: '<svg viewBox="0 0 24.52 28"><path fill="currentColor" d="M24.1,6.77c-3.62-2.08-7.24-4.16-10.86-6.25-.31-.19-.64-.37-.97-.53h-.07c-.34.16-.65.35-.97.53C7.62,2.62,4,4.7.39,6.77c-.25.12-.41.39-.39.67v13.16c-.01.28.14.55.4.67,3.85,2.22,7.7,4.43,11.55,6.64.21.12.47.11.66-.04,3.85-2.21,7.7-4.43,11.55-6.64.18-.12.31-.3.36-.51,0-4.39,0-8.78,0-13.16.04-.32-.13-.64-.41-.79ZM19.23,19.52c-.07.68-.58,1.24-1.25,1.37-.94.2-1.92-.1-2.6-.78-2.4-2.85-4.79-5.71-7.18-8.57,0,2.62,0,5.24,0,7.86,0,.52-.26,1-.68,1.29-.65.43-1.51.34-2.06-.21-.28-.29-.44-.68-.43-1.09v-10.86c.03-.78.63-1.42,1.4-1.51,1.01-.15,2.02.25,2.65,1.05,2.34,2.78,4.65,5.57,7,8.33-.02-2.66,0-5.32,0-7.98.07-.77.67-1.37,1.44-1.44.87-.08,1.64.57,1.71,1.44,0,3.69,0,7.39,0,11.08Z"/></svg>',
        Akamai: '<svg viewBox="0 0 46.1 50"><path fill="currentColor" d="M25.42,48.9c1.18.36,1.13,1.1-.17,1.1-13.94,0-25.25-11.19-25.25-25S11.31,0,25.25,0c1.29,0,1.58.69.5,1.01C15.26,4.04,7.6,13.64,7.6,25s7.5,20.75,17.82,23.9M12.39,30.86c-.07-.67-.1-1.35-.1-2.04,0-10.96,8.91-19.85,19.9-19.85,10.39,0,13.51,4.63,13.89,4.32.42-.33-3.77-9.5-15.97-9.5-10.99,0-19.9,8.88-19.9,19.85,0,2.54.48,4.95,1.34,7.18.37.93.93.94.84.04ZM20.72,16.55c5.17-2.25,11.67-2.32,18.05-.09,4.29,1.49,6.77,3.62,6.98,3.54.34-.15-2.49-4.62-7.61-6.56-6.19-2.34-12.86-1.12-17.72,2.69-.53.42-.33.7.3.43Z"/></svg>',
        Fastly: '<svg viewBox="0 0 1389.3 1580.9"><path fill="currentColor" d="M755,864.2c1.9,6.2,3,12.8,3,19.7,0,36.2-28.6,65.5-63.8,65.5s-63.7-29.3-63.7-65.5,28.5-65.6,63.7-65.6c7.4,0,14.4,1.4,21,3.8l130.5-113.8,25.7,25.7-116.4,130.2Z"/><path fill="currentColor" d="M524.2,0v85.8h.8v1.5h40.4v115.1h.9v.3C244,262.8,0,545.3,0,885.1c0,253,135.3,474.3,337.5,595.7v.9c104.4,62.9,226.8,99.2,357.6,99.2,383.4,0,694.2-310.9,694.2-694.3,0-253.5-135.8-475-338.6-596.2v-1.1c-68.7-41.2-145.3-70.9-226.8-86.3v-115.7h41.2V1.5h-.8V0h-340.1ZM673.9,529.1v38.3h1v1.5h40.5v-39.8c180.3,10.5,324.7,154.8,335.4,335.1h-40.5v40.5h40.5v2c-1.3,22-4.4,43.5-9.5,64.2-2.3,9.3-5,18.4-8,27.3-.7,2.1-1.3,4.1-2,6.1-2.3,6.7-5.1,13.2-7.8,19.6-1.7,4.1-3.3,8.3-5.2,12.3s-4,7.8-6,11.7c-3.2,6.2-6.4,12.5-9.9,18.5-.8,1.3-1.6,2.5-2.4,3.8-59.4,97.3-164,164-284.6,170.8v-38.1h-1v-1.5h-40.5v39.6c-180.2-10.5-324.5-154.6-335.3-334.8h40.4v-40.5h-.5v-3h-40c2-33.5,8.6-65.7,19.2-96,.1-.5.3-.9.4-1.3,2.8-7.9,6.1-15.6,9.4-23.2,1.2-2.8,2.3-5.7,3.6-8.5,2.2-4.8,4.8-9.4,7.3-14.1,2.8-5.4,5.5-10.7,8.5-15.9,1-1.7,2.1-3.3,3.2-5,59.5-96.6,163.6-162.8,283.8-169.6h0Z"/></svg>',
        Tencent:
            '<svg viewBox="0 0 541.04 390"><path fill="currentColor" d="M468.46,318.5c-8.7,8.7-26.1,21.7-56.5,21.7h-187c56.5-54.1,104.4-99.6,108.8-104,8.3-8.4,17-16.3,26.1-23.8,21.8-19.5,39.1-21.7,54.4-21.7,21.7,0,39.1,8.7,54.4,21.6,30.3,28.2,30.3,78.1-.2,106.2ZM505.46,177.6c-23-24.8-55.3-39-89.2-39-30.4,0-56.5,10.9-80.5,28.2-8.8,8.7-21.8,17.3-32.7,30.3-8.7,8.7-195.7,190.7-195.7,190.7,10.9,2.2,23.9,2.2,34.8,2.2h237.1c17.4,0,30.5,0,43.5-2.2,30-2.2,58.3-14.4,80.5-34.7,50-47.6,50-127.7,2.2-175.5h0Z"/><path fill="currentColor" d="M200.96,164.6c-23.9-17.3-47.9-26-76.1-26-33.9,0-66.2,14.2-89.2,39-48.4,49.7-47.4,129.2,2.2,177.7,21.7,19.5,43.5,30.3,69.6,32.5l50-47.7h-28.3c-28.3-2.1-45.7-10.8-56.5-21.6-30-29.6-30.9-77.6-2.2-108.3,15.2-15.2,32.6-21.7,54.4-21.7,13.1,0,32.6,2.1,52.2,21.6,8.7,8.7,32.6,26,41.3,34.7h2.1l32.6-32.5v-2.2c-15.1-15.1-39-34.6-52.1-45.5"/><path fill="currentColor" d="M429.36,110.5C404.66,44.2,341.36.1,270.56,0,185.76,0,118.36,62.8,105.26,140.8c6.5,0,13.1-2.1,21.8-2.1s19.6,2.1,28.3,2.1c10.9-54.2,58.7-93.2,115.3-93.2,47.8,0,89.2,28.2,108.7,69.3,0,0,2.2,2.2,2.2,0,15.1-2.1,32.5-6.4,47.8-6.4h0"/></svg>',
        Alibaba:
            '<svg viewBox="0 0 120.2 75"><rect fill="currentColor" x="40.1" y="32.8" width="40.1" height="9"/><path fill="currentColor" d="M100.2,0h-26.5l6.4,9.1,19.4,5.9c3.6,1.1,5.9,4.5,5.8,8h0v29h0c0,3.6-2.3,6.9-5.8,8l-19.3,5.9-6.5,9.1h26.5c11.1,0,20-9,20-20V20c.1-11-8.9-20-20-20"/><path fill="currentColor" d="M20,0h26.5l-6.4,9.1-19.3,5.9c-3.6,1.1-5.9,4.5-5.8,8h0v29h0c0,3.6,2.3,6.9,5.8,8l19.3,5.9,6.4,9.1h-26.5c-11,0-20-9-20-20V20C0,9,9,0,20,0"/></svg>',
        ByteDance:
            '<svg viewBox="0 0 285 240"><path fill="currentColor" d="M0 11l49.5 14.3v198.2L0 237.8zM78.2 112.3l48.4 12.1v106.8l-48.4 9.9zM160.7 91.4l45.2-12.1v131l-45.2-13.2zM235.6 0l49.5 14.3v222.4l-49.5 12.1z"/></svg>',
        'Microsoft Azure CDN':
            '<svg viewBox="0 0 88 82.92"><path fill="currentColor" fill-opacity="0.45" d="M37.25,53.72h13.5l8,23.72c0.73,2.17 -0.43,4.53 -2.6,5.26c-0.43,0.14 -0.88,0.22 -1.33,0.22l-0.87,0c-1.06,0 -2.08,-0.41 -2.85,-1.13l-17.74,-16.56z"/><path fill="currentColor" fill-opacity="0.72" d="M29.34,0h0.31c1.78,0 3.36,1.13 3.93,2.82l10.42,30.89l-15.65,46.39c-0.57,1.68 -2.16,2.82 -3.94,2.81h-20.26c-2.29,0.01 -4.15,-1.84 -4.15,-4.13c0,-0.46 0.07,-0.91 0.22,-1.34l25.18,-74.6c0.57,-1.69 2.15,-2.84 3.94,-2.83z"/><path fill="currentColor" d="M62.6,2.82C62.03,1.13,60.45,0,58.67,0h-29.02c1.78,0,3.36,1.13,3.93,2.82l25.18,74.62c.73,2.17-.43,4.53-2.6,5.26-.43.14-.88.22-1.33.22h29.02c2.29,0,4.15-1.86,4.15-4.15,0-.45-.07-.9-.22-1.33L62.6,2.82Z"/></svg>',
        BytePlus:
            '<svg viewBox="0 0 23.92 18.78"><path fill="currentColor" d="M14.74 7.79c-.09.08-.23.07-.31-.02-.04-.04-.06-.1-.05-.16V.22c0-.19-.23-.29-.36-.17L5.18 7.55c-.09.08-.23.07-.3-.02-.04-.04-.06-.1-.05-.15V2.25c0-.15-.12-.26-.26-.26H.26c-.15 0-.26.12-.26.26v16.05c0 .19.23.29.36.17l8.83-7.5c.09-.08.23-.07.3.02.04.04.06.1.05.15v7.41c0 .18.23.29.36.17l8.83-7.5c.09-.08.23-.07.3.02.04.04.06.1.05.15v5.13c0 .15.12.26.27.26h4.29c.15 0 .27-.12.27-.26V.46c0-.19-.23-.29-.36-.17l-8.82 7.5z"/></svg>',
        Google: '<svg viewBox="0 0 32.7 26.42"><path fill="currentColor" d="M20.8,7.22h1l2.8-2.8.2-1.2C19.4-1.48,11.3-.98,6.7,4.32c-1.3,1.5-2.2,3.2-2.8,5.1.3-.1.7-.2,1-.1l5.7-.9s.3-.5.4-.5c2.5-2.8,6.8-3.1,9.7-.7,0,0,.1,0,.1,0Z"/><path fill="currentColor" d="M28.7,9.42c-.7-2.4-2-4.6-3.9-6.2l-4,4c1.7,1.4,2.7,3.5,2.6,5.6v.7c2,0,3.6,1.6,3.6,3.6s-1.6,3.6-3.6,3.6h-7.1l-.7.7v4.3l.7.7h7.1c5.1,0,9.3-4.1,9.3-9.2,0-3.1-1.5-6-4.1-7.7l.1-.1Z"/><path fill="currentColor" d="M9.2,26.32h7.1v-5.7h-7.1c-.5,0-1-.1-1.5-.3l-1,.3-2.9,2.9-.2,1c1.6,1.2,3.6,1.9,5.6,1.9v-.1Z"/><path fill="currentColor" d="M9.2,7.82C4.1,7.82,0,12.02,0,17.12c0,2.9,1.4,5.5,3.6,7.3l4.1-4.1c-1.8-.8-2.6-2.9-1.8-4.7s2.9-2.6,4.7-1.8c.8.4,1.4,1,1.8,1.8l4.1-4.1c-1.8-2.3-4.5-3.6-7.4-3.6l.1-.1Z"/></svg>',
        QUIC: '<svg viewBox="0 0 64 32"><path fill="currentColor" d="M61.3 7.6c-2.5-3.3-6.2-5.5-10.3-6-.7-.1-1.4-.2-2.1-.2-2.6 0-5 .6-7.3 1.8-.4.2-.8.4-1.1.7h-.1l-1.3.9-.4.3.3.4 3.3 4.3.3.4.4-.3 1-.7c.2-.1.4-.2.6-.3 1.3-.7 2.8-1.1 4.3-1.1.4 0 .8 0 1.2.1 2.5.3 4.6 1.6 6.1 3.6 1.5 2 2.1 4.4 1.8 6.8-.6 4.6-4.6 8-9.2 8-.4 0-.8 0-1.2-.1-1.9-.3-3.7-1.1-5.1-2.4-.2-.2-.3-.3-.5-.5L29.8 7.3l-.8-1v.1l-.5-.7-.2-.2c-.3-.4-.6-.7-1-1-2.5-2.3-5.6-3.8-9-4.2-.7-.1-1.5-.2-2.2-.2C8.2 0 1.2 6.1.2 14.1c-.6 4.3.6 8.6 3.2 12 2.6 3.5 6.5 5.7 10.8 6.3.7.1 1.5.2 2.2.2 2.7 0 5.2-.6 7.6-1.9.1 0 .2-.1.3-.2l.1-.1.5-.3-.4-.5-3.3-4.3-.2-.3-.4.2c-1.3.6-2.8.9-4.2.9-.4 0-.9 0-1.3-.1-5.4-.7-9.2-5.7-8.5-11.1.7-4.9 4.9-8.6 9.8-8.6.4 0 .9 0 1.3.1 2.1.3 3.9 1.2 5.5 2.6.2.2.3.3.5.5l9.6 12.6.8 1v-.1l3.1 4.1.2.2c.3.3.6.7.9 1 2.4 2.2 5.4 3.7 8.6 4.1.7.1 1.4.1 2.1.1 7.8 0 14.4-5.8 15.5-13.5.6-4.1-.5-8.2-3.1-11.5z"/><path fill="currentColor" fill-opacity="0.6" d="M34.7 29.2l-.2-.2-6.2-8.2c-.3-.3-.6-.6-.9-.9-2.3-2.2-5.2-3.6-8.3-4-.3 0-.6-.1-.9-.1h-.5l2.3 3s.1.1.2.2l6.2 8.2c.3.3.6.6.9.9 2.3 2.2 5.2 3.6 8.3 4 .3 0 .6.1.9.1h.5l-2.3-3z"/></svg>',
        Bunny: '<svg viewBox="0 0 38 43"><path fill="currentColor" d="M21 6.9l9.9 5.4L21.8 0c-1.5 2-1.8 4.6-.8 6.9M16.5 26.7c1.2 0 2.3 1 2.3 2.2 0 1.2-1 2.3-2.2 2.3-1.2 0-2.3-1-2.3-2.2 0-.6.2-1.2.7-1.6.4-.4 1-.7 1.6-.7M9.7 1.8l27.6 15c.5.2.8.7.8 1.2s-.3 1-.8 1.2c-2.1 1.3-4.4 2.2-6.8 2.6l-5.8 11.8s-1.8 4.1-6.8 2.6c2.1-2.1 4.6-4 4.6-7.2s-2.7-6.1-6.1-6.1-6.1 2.7-6.1 6.1c0 4.2 4.2 6 6.5 8.9 1 1.5.9 3.5-.3 4.8-2.9-2.8-8.4-7.6-10.7-10.8-1.3-1.6-1.9-3.5-2-5.6.2-4.4 3.2-8.2 7.4-9.5 1.3-.4 2.6-.5 3.9-.5 1.8.1 3.6.7 5.2 1.6 2.5 1.4 3.6 1.1 5.3-.4 1-.8 2.1-3.5.4-4.1-.6-.2-1.1-.3-1.7-.4-3.1-.6-8.6-1.2-10.7-2.3-3.2-1.8-5.4-5.4-4.1-9M22.6 29c1.3-6.7-5.6-13.2-10.8-12.2l.4-.1c-.3.1-.6.1-.8.2-4.2 1.3-7.2 5.1-7.4 9.5 0 2 .7 4 2 5.6 2.3 3.1 7.8 7.9 10.7 10.8 1.2-1.3 1.4-3.3.3-4.8-2.4-2.9-6.5-4.7-6.5-8.9 0-3.4 2.7-6.1 6.1-6.1s6.1 2.7 6.1 6.1M9.7 1.8l21 11.4.6.3c.5.4 1 1.2.4 2.6-1 2.2-5 4.2-9.6 2.6 1.4.4 2.4-.1 3.7-1.1 1-.8 2.1-3.5.4-4.1-.6-.2-1.1-.3-1.7-.4-3.1-.6-8.6-1.2-10.7-2.3-3.2-1.8-5.3-5.4-4.1-9M9.7 1.8c2.2 8 15.4 8.7 22 12L9.7 1.8zM16.9 37.9c-2.3-2.9-6.5-4.7-6.5-8.9 0-3.1 2.3-5.6 5.3-6-4.8 0-8.7 3.9-8.8 8.8 0 .6.1 1.2.2 1.8 1.9 2.2 4.7 4.7 7 6.9.9.9 1.8 1.7 2.4 2.3.6-.7.9-1.5 1-2.4.1-.9-.2-1.7-.7-2.4M22.5 29.7v-.7c1.3-6.7-5.6-13.2-10.8-12.2 1.1-.3 2.3-.4 3.4-.3 6.9.3 8.8 7.6 7.3 13.2M2.3 14.8c1.3 0 2.3 1 2.3 2.3v2.3H2.3c-1.3 0-2.3-1-2.3-2.3s1-2.3 2.3-2.3"/></svg>',
        KeyCDN: '<svg viewBox="0 0 41.4 39.8"><path fill="currentColor" d="M4 32.1c.4 0 .8.1 1.2.2l4.8-4.7.2.2c.3.3.5.7.8 1l.1.1.2.2.1.1.1.1.1.1.1.1.1.1.1.1a12.9 12.9 0 0 0 8 3.1 13 13 0 0 0 6.9-1.8l.4.4c.4.5.9.9 1.3 1.4a15.2 15.2 0 0 1-8.6 2.4 15.2 15.2 0 0 1-9.4-3.6l-3.1 3.1a3.9 3.9 0 1 1-3.7-2.8h.1zm29.6-20a15.2 15.2 0 0 1 2.2 8.3 15.2 15.2 0 0 1-3.8 9.7l1.9 2a2.4 2.4 0 0 1 2.1.7 2.4 2.4 0 0 1-.1 3.4 2.4 2.4 0 0 1-3.4-.1 2.4 2.4 0 0 1-.6-2.1l-3.4-3.6-.2-.2.2-.2a12 12 0 0 0 1.6-1.5 12.8 12.8 0 0 0 3.2-8.2 12.8 12.8 0 0 0-1.6-6.6zM6.6 3.1c.7 0 1.3.3 1.8.7.4.6.6 1.3.6 2.1l3.7 3.9-.2.2c-.6.5-1.1 1-1.6 1.5a12.9 12.9 0 0 0-1.7 14.8l-1.8 1.7a15.1 15.1 0 0 1-2.2-8.4c.1-3.6 1.5-7 3.8-9.7l-2-2.1a2.4 2.4 0 0 1-2.1-.7 2.4 2.4 0 0 1 .1-3.4 2.4 2.4 0 0 1 1.4-.6h.2zM37.5 0a3.9 3.9 0 1 1-1.2 7.6l-5.3 5-.2-.2c-.3-.4-.6-.7-.9-1.1l-.1-.1-.2-.2-.3-.3-.1-.1-.1-.1-.1-.1-.1-.1-.1-.1a12.9 12.9 0 0 0-8-3c-2.4-.1-4.8.5-6.9 1.8l-1.7-1.8A15.2 15.2 0 0 1 21 4a15.2 15.2 0 0 1 9.4 3.6l3.5-3.3A3.9 3.9 0 0 1 37.5 0z"/><path fill="currentColor" fill-opacity="0.7" d="M20.6 8.6c.4 0 .9 0 1.3.1 6.3.8 10.7 6.5 9.9 12.7-.8 6.3-6.5 10.7-12.7 9.9-6.3-.8-10.7-6.5-9.9-12.7.7-5.8 5.6-10 11.4-10zm-.2 4.9c-2.5.2-4.4 2.1-4.4 4.7 0 1.8.8 3 2.2 4l.4.2-.9 4.1h5.9l-.9-4.1c1.6-.8 2.5-2.4 2.6-4.2 0-2.6-2.1-4.6-4.7-4.7z"/></svg>',
        StackPath:
            '<svg viewBox="0 0 390.25 150"><path fill="currentColor" d="M59.73,0C34.98,0,3.72,11.52,3.72,41.02c0,20.75,9.8,33.46,54.3,47.46,18.5,6.5,23.24,11,23.24,20.75,0,16.25-20.25,15.28-20.75,15.28-21.75,0-27.49-9.79-27.49-23.54H.26l-.24.78c-.75,33.5,30.25,48.24,60.5,48.24,32,0,54.74-14.52,54.74-41.02,0-22.75-13-37-50-48-22-7.75-27.73-11.48-27.73-19.73s7.48-15.77,21.73-15.77c15,0,22.27,9.03,22.27,19.78h32.76l.24-.78C115.02,23.48,98.48,0,59.73,0ZM140.25,1.12v147.75h34.52v-50.73h21c32.25,0,56.98-17.04,56.98-48.54,0-27-19.73-48.49-56.98-48.49h-55.52ZM295.52,1.12l-51.27,147.75h31.98L328.72,1.12h-33.2ZM357,1.12l-51.27,147.75h32.03L390.25,1.12h-33.25ZM174.77,27.39h21c18.25,0,22.75,13.21,22.75,22.46s-4.5,22.02-22.75,22.02h-21V27.39Z"/></svg>',
        Apache: '<svg viewBox="0 0 74 146"><path fill="currentColor" d="M63.1 1.4c-2.3 1.3-6.1 5.1-10.6 10.6l4.2 7.8c2.9-4.2 5.9-7.9 8.9-11.1l.3-.4c-.1.1-.2.3-.3.4-1 1.1-3.9 4.5-8.4 11.2 4.3-.2 10.8-1.1 16.2-2 1.6-8.9-1.6-12.9-1.6-12.9S67.8-1.3 63.1 1.4M44.4 40c1.3-2.4 2.6-4.7 3.8-6.9 1.3-2.3 2.7-4.6 4.1-6.8l.2-.4c1.4-2.1 2.7-4.2 4.1-6.2l-4.2-7.8c-.3.4-.6.8-.9 1.2-1.2 1.5-2.4 3.1-3.7 4.8-1.4 1.9-2.9 4-4.4 6.1-1.4 2-2.8 4.1-4.2 6.2-1.2 1.8-2.4 3.7-3.6 5.6l5.4 10.6c1.2-2.3 2.3-4.6 3.5-6.8M19.7 99.8c-.7 2-1.4 4-2.2 6l-.3.9c-.5 1.4-.9 2.6-1.9 5.4 1.6.7 2.9 2.6 4.1 4.8-.1-2.2-1.1-4.3-2.8-6 7.9.4 14.7-1.6 18.1-7.3.3-.5.6-1 .9-1.6-1.6 2-3.6 2.9-7.3 2.7h-.1c5.5-2.4 8.2-4.8 10.6-8.6.6-.9 1.1-1.9 1.7-3-4.8 4.9-10.3 6.3-16.2 5.2l-4.4.5c-.1.4-.3.7-.4 1.1M21.8 90.1c.9-2.4 1.9-4.9 2.9-7.4 1-2.4 1.9-4.8 3-7.2s2-4.8 3.1-7.2c1.1-2.5 2.2-4.9 3.3-7.3 1.1-2.4 2.2-4.8 3.4-7.2.4-.9.8-1.7 1.2-2.6.7-1.5 1.4-2.9 2.2-4.4l.1-.2-5.4-10.6c-.1.1-.2.3-.3.4-1.3 2.1-2.5 4.2-3.8 6.3-1.3 2.2-2.5 4.4-3.7 6.6-1 1.9-2 3.8-3 5.7-.2.4-.4.8-.6 1.2-1.2 2.4-2.2 4.7-3.2 7-1.1 2.5-2.1 5-2.9 7.3-.6 1.5-1.1 3-1.5 4.4-.4 1.2-.7 2.4-1.1 3.6-.8 2.8-1.5 5.6-2.1 8.5l5.5 10.7c.7-1.9 1.5-3.9 2.2-5.8.2-.6.4-1.1.6-1.7M13.4 87.3c-.7 3.4-1.2 6.8-1.4 10.2v.4c-1.7-2.7-6.3-5.3-6.2-5.3 3.3 4.7 5.7 9.4 6.1 13.9-1.7.4-4.1-.2-6.9-1.2 2.9 2.6 5 3.4 5.9 3.6-2.7.2-5.4 2-8.2 4 4.1-1.6 7.3-2.3 9.7-1.8-3.7 10.5-7.5 22-11.2 34.3 1.2-.3 1.8-1.1 2.2-2.1.7-2.2 5.1-16.8 12-35.9.2-.5.4-1.1.6-1.6l.2-.5c.7-2 1.5-4.1 2.3-6.2.2-.5.4-1 .5-1.4v-.1l-5.5-10.7v.4M41.7 47.6c-.2.3-.3.6-.5 1-.5 1-1 1.9-1.4 3-.5 1.1-1.1 2.2-1.6 3.3-.3.6-.5 1.2-.8 1.7-.8 1.8-1.6 3.6-2.5 5.4-1 2.3-2.1 4.7-3.1 7.2-1 2.4-2 4.8-3.1 7.3-1 2.4-2 4.9-3 7.4-.9 2.3-1.8 4.6-2.7 7-.1.1-.1.2-.1.3-.9 2.4-1.8 4.8-2.8 7.4l-.1.2 4.4-.5c-.1 0-.2 0-.3-.1 5.2-.6 12.2-4.5 16.7-9.4 2.1-2.2 4-4.8 5.7-7.9 1.3-2.3 2.5-4.8 3.7-7.6 1-2.4 2-5.1 2.9-7.9-1.2.6-2.6 1.1-4.1 1.4-.3.1-.5.1-.8.2s-.6.1-.8.1c4.9-1.9 8-5.5 10.2-9.9-1.3.9-3.4 2-5.9 2.6-.3.1-.7.1-1 .2-.1 0-.2 0-.3 0 1.7-.7 3.1-1.5 4.4-2.4.3-.2.5-.4.8-.6.4-.3.7-.7 1.1-1 .2-.2.4-.5.6-.7.5-.6.9-1.2 1.4-1.9.1-.2.3-.4.4-.6.2-.3.3-.6.5-.9.7-1.4 1.2-2.6 1.7-3.6.2-.5.4-1 .6-1.5.1-.2.1-.4.2-.5.2-.5.3-1 .4-1.4.2-.6.3-1.1.3-1.4-.2.1-.4.3-.6.4-1.5.9-4 1.7-6 2l4-.4-4 .4h-.1c-.2 0-.4.1-.6.1l.1-.1-13.7 1.5v.1M57.2 19.9c-1.2 1.9-2.6 4-4 6.4l-.2.4c-1.2 2.1-2.6 4.4-4 6.9-1.2 2.2-2.4 4.5-3.7 7-1.1 2.2-2.3 4.5-3.5 6.9l13.7-1.5c4-1.8 5.8-3.5 7.5-5.9.5-.7.9-1.4 1.4-2.1 1.4-2.2 2.8-4.6 4-7 1.2-2.3 2.3-4.6 3.1-6.7.5-1.3.9-2.5 1.2-3.6.3-1 .5-1.9.6-2.7-5.3.9-11.9 1.8-16.2 2"/></svg>',
        LiteSpeed:
            '<svg viewBox="0 0 364 457"><path fill="currentColor" d="M359.7 221.9l-103.2-103.2c-.4-.4-1-.7-1.6-.7h-.1c-.7 0-1.3.4-1.7.9l-44 55.8c-.7.9-.6 2.2.2 3l47.4 47.4c1.7 1.7 2.6 4 2.6 6.4 0 2.4-1 4.6-2.6 6.3l-13.7 13.7c-.8.8-.9 2-.3 2.9 3.4 5.1 9 13.5 9.5 14.5 1.7 3.4 2.3 12.2-2.8 16l-107.8 82.8c-.6.4-.9 1.1-.9 1.8v83.7c0 1.6 0 2.5 1.3 3.2.3.2.7.2 1 .2.9 0 1.3-.4 2.2-1.3l1.8-1.8c1.6-1.6 212.7-212.5 212.7-212.5 5.2-5.3 5.2-13.9 0-19.1M222.5 1l-.1-.1-.1-.2c-.4-.5-1-.8-1.7-.8h-.1c-.6 0-1.2.2-1.6.7L4 215.7c-2.6 2.5-4 5.9-4 9.6s1.4 7 4 9.5l103.2 103.2c.4.4 1 .7 1.6.7h.1c.7 0 1.3-.4 1.7-.9l44-55.8c.7-.9.6-2.2-.2-3l-47.5-47.4c-1.7-1.7-2.6-3.9-2.6-6.3 0-2.4.9-4.7 2.6-6.3l13.7-13.8c.8-.8.9-2 .3-2.9l-9.4-13.5c-3.8-5.4-2.6-13 2.6-17l107.9-82.8c.6-.4.9-1.1.9-1.8V1.5c0-.5-.2-1-.5-1.4"/><path fill="currentColor" fill-opacity="0.7" d="M241.5 267.4l-119.4-77.6 52.8 75.8c1.1 1.7 1 4.7-.2 6.4l-94.5 119.9c-1.7 2.2-3.1 4.5-1.9 7 .6 1.3 2.2 2.3 3.7 2.4 1.9 0 3.3-.8 5.3-2.3l151.9-116.6c4.7-3.6 4.5-12.1 2.5-15M285.4 57.7c-.7-1.5-2.3-2.5-4-2.5-1.5 0-2.9.6-5 2.3L124.5 174.2c-4.8 3.7-5.9 10.7-2.4 15.7l119.4 77.6c-1.7-2.5-52.3-75.8-52.8-76.5-1.1-1.6-1.1-4.8.2-6.4l94.5-120v-.1c1.5-2 3.1-4.3 1.9-6.8"/></svg>',
        OpenResty:
            '<svg viewBox="0 0 91 93"><path fill="currentColor" d="M4.6 45.4c12.6.3 17 .9 26.3 1.8 5.1 10.4 4.9 8.2 7.1 20.5-8.3-9.5-20.9-19.5-33.8-22.3M6 0c11.1 5.7 38.8 24.2 46.4 27.9 4-1 9.8-3.6 17.8-.5-8.9 1-16.5 10.9-25.4 17.7C36.8 24.8 23.4 13.1 17.6 6.9M.2 26.6c15.4 3.1 20.6 4.9 31.7 8 7.1 14.9 5.1 21.9 3.6 31.3C28.3 48.7 15.2 32.8 0 26.6M6.2.1c8.9 5.2 20.7 21 25.6 34 1.8 5.2 4.5 17.7 3.6 31.8 1.6 8.9 12.9 34.4 38.3 23.4-12.9 0-19.2-4.9-25.9-15.9-.4-.3-6.7-18.5-3.1-28.4C36.3 16.9 12.9 3.1 6 0M69.3 82.6c10.3 0 18.5-7 20.5-18.2.1-.7 1.6 8.3-8.2 19.3-.7.7-6.7 1.6-12.1-1M76.5 43c2.2 1.6 3.6 2.9 4.9 4.4 1.3 1-.9-3.6-1.3-4.2.7-3.4-1.4-8.5-1.7-8.6-1.6-1.6-30 9.4-20.2 35.4-.9-21.9 9.3-26 18.2-27.1M73.8 89.3c3.1-1.3 5.1-3.6 7.8-5.7.1-.1-18.1 2.5-23.4-13.7-1.8-2.9-8.3-26.7 20.1-35.5-1.3-2.9-6.7-6.6-8.1-7.1C61.3 28.4 51.3 33.4 45 44.5c-5 9-2.4 46.6 28.8 44.8M76 37.2c.7 0 1.3.7 1.3 1.6s-.6 1.6-1.3 1.6-1.3-.7-1.3-1.6.6-1.6 1.3-1.6"/></svg>',
        EdgeNext:
            '<svg viewBox="0 0 159.81 128.06"><path fill="currentColor" fill-rule="evenodd" d="M149.87,110.4c-13.3,13.3 -34.8,13.3 -48,0l11.3,-11.4c7,7 18.3,7 25.3,0c7,-7 7,-18.3 0,-25.3c-7,-7 -18.3,-7 -25.3,0l-12.7,12.6l-11.4,11.3l0.1,0.1l-20.2,20.1c-14.3,12.5 -35.2,13.6 -50.6,3.2c-2.2,-1.5 -4.3,-3.2 -6.2,-5.1c-1.9,-1.9 -3.6,-4 -5.1,-6.2c-10.9,-16.2 -9.2,-38.3 5.1,-52.6c14.3,-14.3 36.4,-16 52.6,-5.1c2.2,1.5 4.3,3.2 6.2,5.1c3.1,3.1 3.1,8.2 0,11.3l-6.3,6.3c-1.3,-2.4 -2.8,-4.6 -4.8,-6.6c-2,-2 -4.2,-3.6 -6.6,-4.8l-17.25,17.25l17.15,-17.25c-9.6,-4.8 -21.6,-3.2 -29.6,4.8c-8,8 -9.6,20.1 -4.7,29.7l0.03,-0.03c1.2,2.37 2.79,4.55 4.77,6.53c2,2 4.2,3.6 6.6,4.8c9.6,4.8 21.6,3.2 29.6,-4.8l42,-41.9c13.3,-13.2 34.8,-13.3 48,0c13.2,13.3 13.3,34.7 0,48z"/><path fill="currentColor" fill-opacity="0.65" d="M88.27 53.2c7.5-8.4 17.7-14.2 29.3-16.1C116.87 16.5 99.97 0 79.17 0c-17.9 0-32.9 12.3-37.1 28.8 19.1.3 35.9 9.9 46.2 24.4Z"/><path fill="currentColor" fill-opacity="0.38" d="M59.87 68.1c2 2 3.5 4.2 4.8 6.6l-34.4 34.4c-2.4-1.2-4.6-2.8-6.6-4.8s-3.6-4.2-4.8-6.6l34.4-34.4c2.4 1.2 4.6 2.8 6.6 4.8Z"/><path fill="currentColor" fill-opacity="0.48" d="M100.47 86.3l-11.4 11.3 12.8 12.8 11.3-11.4-12.7-12.7Z"/></svg>',
        Imperva:
            '<svg viewBox="0 0 56.5 60.11"><rect fill="currentColor" x="48.35" y="51.29" width="8.14" height="8.82"/><rect fill="currentColor" width="8.14" height="8.82"/><path fill="currentColor" fill-rule="evenodd" d="M46.66,13.23c6.16,0,9.83,4.63,9.83,11.95v21.14h-8.3v-19.26c0-3.48-1.4-5.79-4.28-5.79-2.14,0-4.08,1.45-4.62,4.2v20.85h-8.36v-19.26c0-3.48-1.34-5.79-4.22-5.79-2.14,0-4.15,1.45-4.68,4.2v20.85h-8.3V13.96h8.3v2.68c1.47-2.03,4.22-3.4,7.56-3.4,3.55,0,6.36,1.74,8.03,4.13,1.94-2.32,4.82-4.13,9.03-4.13Z"/><rect fill="currentColor" y="13.79" width="8.14" height="32.54"/></svg>',
        Medianova:
            '<svg viewBox="0 0 157.46 172.69"><path fill="currentColor" fill-rule="evenodd" d="M58.79 56.27l-.22.22L0 22.27V0h25.92l32.87 56.27ZM30.51 108.69l11.85-11.85L0 44.3v-6.66l63.82 37.74 13.42-13.41L40.59 0h7.87l50.24 40.5 12.29-12.3L74.4 0h83.06l-22.5 172.69h-61.95c-48.95.01-73.01-14.41-73.01-53.09v-50.48l30.51 39.57Z"/></svg>',
        Angie: '<svg viewBox="0 0 53.2 68.4"><polygon fill="currentColor" points="53.2 30.9 37.5 30.9 37.5 0 30.9 0 30.9 26.2 12.4 7.7 7.7 12.4 26.2 30.9 0 30.9 0 37.5 26.2 37.5 7.7 56.1 12.4 60.8 30.9 42.2 30.9 68.4 37.5 68.4 37.5 37.5 53.2 37.5 53.2 30.9"/></svg>',
        QRATOR: '<svg viewBox="0 0 26.37 26.58"><path fill="currentColor" fill-opacity="0.35" d="M0.66,13.05c0,-5.45 3.91,-10.22 8.92,-11.85l3.28,13.99v-14.59l0.04,24.85c-6.47,-0.26 -12.24,-5.81 -12.24,-12.4z"/><path fill="currentColor" fill-opacity="0.75" d="M12.86.6c-.4.02-3.3.49-3.3.49l3.3,14.1V.6Z"/><path fill="currentColor" d="M20.99,26.58c-2.98,0-5.39-2.45-5.39-5.43s2.43-5.43,5.39-5.43,5.39,2.45,5.39,5.43-2.41,5.43-5.39,5.43ZM20.99,16.54c-2.51,0-4.58,2.06-4.58,4.61s2.04,4.61,4.58,4.61,4.58-2.06,4.58-4.61-2.06-4.61-4.58-4.61Z"/><path fill="currentColor" d="M12.98,26.18C5.83,26.18,0,20.32,0,13.09S5.81,0,12.98,0s12.98,5.86,12.98,13.09-5.83,13.09-12.98,13.09ZM12.98.84C6.28.84.83,6.33.83,13.09s5.45,12.25,12.15,12.25,12.15-5.49,12.15-12.25S19.69.84,12.98.84Z"/></svg>',
        CacheFly:
            '<svg viewBox="0 0 181.57 186"><path fill="currentColor" d="M102.47 25.64l-1.61 16.66 17.58-10.09 18.84 12.2L180.83 0l-98.67 5.8 18.19 16.04 58.6-16.04-56.49 19.84h0ZM66.66 33.93l-20.11-2.34 1.84-15.93 20.11 2.34-1.84 15.93h0ZM85.81 54.84l-20.03-2.69 1.8-18.23 20.07 2.72-1.84 18.19ZM63.82 67.89l-19.99-2.23 1.92-16.04 20.03 2.26-1.96 16ZM67.01 91.38l-14.97-1.81 1.5-13.85 14.97 1.88-1.5 13.78h0ZM25.98 101.81l-15.04-1.57 1.46-11.47 15.01 1.65s-1.42 11.4-1.42 11.4ZM39.68 122.73l-15.01-1.61 1.38-11.47 15.04 1.65-1.42 11.44Z"/><path fill="currentColor" d="M26.25 130.56l-12.59-1.3 1.19-9.13 12.55 1.27-1.15 9.17ZM53.27 99.2l-14.93-1.84 1.53-13.82 14.89 1.88s-1.5 13.78-1.5 13.78ZM116.13 65.28l-17.46-1.92 1.65-13.74 17.5 1.92s-1.69 13.74-1.69 13.74ZM91.8 70.5l-15.08-1.65 1.34-11.4 15.08 1.69-1.34 11.36h0ZM23.49 146.22l-12.55-1.34 1.19-9.1 12.55 1.38s-1.19 9.06-1.19 9.06ZM28.97 164.48l-12.51-1.34 1.11-9.1 12.59 1.34-1.19 9.1h0ZM51 177.53l-9.9-1.15 1.07-9.29 9.86 1.19-1.04 9.25ZM67.43 180.14l-9.86-1.15 1-9.29 9.94 1.19s-1.07 9.25-1.08 9.25ZM75.91 172.31l-7.41-.84.77-6.99 7.45.92-.81 6.91h0ZM89.65 185.36l-7.49-.85.81-6.99 7.41.92-.73 6.91h0ZM108.8 180.14l-7.41-.85.81-6.99 7.41.92-.81 6.91ZM117.28 167.09l-4.95-.58.54-4.64 4.95.58s-.54 4.64-.54 4.64ZM42.87 156.65l-9.98-1.23 1-9.21 9.94 1.23-.96 9.21h0Z"/><path fill="currentColor" d="M51.08 161.87l-9.98-.88 1-6.95 9.94.96-.96 6.87h0ZM12.55 135.78l-12.55-1.34 1.11-9.1 12.55 1.38-1.11 9.06h0ZM12.55 107.03l-12.55-1.3 1.11-9.13 12.55 1.38-1.11 9.06h0ZM36.84 78.33l-14.89-1.8 1.5-13.85 14.89 1.8s-1.5 13.85-1.5 13.85Z"/></svg>',
        'Baidu Cloud CDN':
            '<svg viewBox="0 0 10 11"><path fill="currentColor" fill-rule="evenodd" d="M3.4,5.4c.5-.9,2-1.5,3.1.1.8,1.1,2.1,2.2,2.1,2.2,0,0,1,.8.4,2.3-.6,1.5-2.8.8-3,.7h0s-.9-.3-1.9,0c-1,.2-1.9.1-1.9.1h0c-.2,0-1.2,0-1.5-1.5-.3-1.5,1.2-2.3,1.3-2.5.1-.1.9-.7,1.4-1.5ZM3.9,6.2v1h-.8s-.8,0-1.1,1c0,.6,0,1,.1,1.1,0,0,.3.5,1,.7h1.5v-3.8s-.7,0-.7,0ZM5.7,7.3h-.7v2s0,.5.7.7h1.8v-2.7h-.8v2h-.7s-.2,0-.3-.2v-1.8ZM3.9,7.9v1.5h-.6s-.4,0-.6-.5c0-.2,0-.5,0-.6,0-.1.2-.3.5-.4h.7ZM8.7,3.3c1,0,1.3,1,1.3,1.4s.1,1.8-1.2,1.8c-1.3,0-1.4-.9-1.4-1.5s.1-1.7,1.2-1.7ZM1.1,2.5c.8,0,1.3.8,1.4,1.3,0,.3.2,1.7-1,2C.3,6.1,0,4.7,0,4c0,0,.1-1.4,1.1-1.5ZM5.6,1.8c0-.7.8-1.7,1.5-1.5.6.1,1.2,1,1.1,1.7-.1.7-.7,1.7-1.5,1.5-.9-.1-1.1-.9-1-1.7ZM3.7,0c.7,0,1.2.8,1.2,1.7s-.5,1.7-1.2,1.7-1.2-.8-1.2-1.7.5-1.7,1.2-1.7Z"/></svg>',
        BelugaCDN:
            '<svg viewBox="0 0 92.85 53.27"><path fill="currentColor" d="M90.29,27.11c.16-2.35-.01-4.7-.5-7-1.8-9.1-6.8-15.5-15.8-18.5C68.49-.12,62.65-.46,56.99.61c-6,1-11.5,3.4-15.6,8l-8.3,9.5c-2.6,3.1-5.1,6.3-8.4,8.7-4,2.9-7.7,1.8-9.7-2.8.82.53,1.74.91,2.7,1.1,4,.1,8.6-5.4,8-9.2,0-.11,0-.22-.03-.33-.17-.92-1.05-1.54-1.97-1.37-1.02,0-2.03.17-3,.5-1.62.61-3.3,1.07-5,1.4-1.26.01-2.38.81-2.8,2-.42-1.19-1.54-1.99-2.8-2-1.02-.09-2.02-.29-3-.6-1.3-.49-2.64-.89-4-1.2-2.4-.3-3.4.8-3,3,.4,1.83,1.22,3.54,2.4,5,2.48,3.17,5.85,3.79,9.41,1.45.06.99.33,1.96.79,2.85,2.01,3.93,4.72,7.45,8,10.4,7.3,6.6,15.9,11,25.3,14,7.21,2.48,14.96,2.93,22.4,1.3,7.2-1.74,13.89-5.17,19.5-10,1.59-1.34,3.09-2.77,4.5-4.3h-1.2l-15.7,1.5c-5.32.43-10.68.43-16,0-1.51-.07-3-.41-4.4-1-.5-.2-.5-.5-.5-1s.6-.5,1-.2c.63.32,1.3.56,2,.7,2.55.39,5.13.52,7.7.4,9,0,18-1,27-1.6.9-.2.5-.6.3-1-1.73-2.55-2.54-5.62-2.3-8.7ZM53.49,37.01c-1.27,0-2.3-1.03-2.3-2.3s1.03-2.3,2.3-2.3c1.25.05,2.25,1.05,2.3,2.3,0,1.27-1.03,2.3-2.3,2.3Z"/></svg>',
        BaishanCloud:
            '<svg viewBox="0 0 73.3 73.4" xmlns="http://www.w3.org/2000/svg"><g><polygon fill="currentColor" fill-opacity="0.9" points="59.6 73.4 73.3 73.4 46.6 0 26.7 0 0 73.4 13.7 73.4 32.1 22.9 41.2 22.9 59.6 73.4"/><polygon fill="currentColor" fill-opacity="0.7" points="39.7 50.4 33.5 50.4 25.2 73.4 48.1 73.4 39.7 50.4"/></g></svg>',
        'HiNet CDN':
            '<svg viewBox="0 0 117.7 60.02"><path fill="currentColor" fill-opacity="0.38" d="M64.84,40.5h-2.24v-2.02zM71.1,41.1v3.2h-3.9v-3.2zM82.7,17.7v3.4h-3.8v-3.4zM78.8,13.8v3.4h-3.8v-3.4zM52,10.8c12.5,-10.2 25,-10.8 25,-10.8c9,0.1 11.2,4.1 11.2,4.1c4.6,4.9 2.2,13.1 2.3,13.2h-7.4v-4.2h-4.1v-3.4h-4.6v3.4h-3.7v4.7h4.1v2.7c-0.2,-0.47 -0.66,-0.8 -1.2,-0.8h-7.4c-0.65,0 -1.19,0.48 -1.28,1.1h-2.52v4.5h2.5v4.15l-10.32,-9.42c-0.24,-0.22 -0.55,-0.34 -0.88,-0.34h-7.4c-0.72,0 -1.3,0.58 -1.3,1.3v18.8c0,0.72 0.58,1.3 1.3,1.3h7.3c0.71,0 1.29,-0.57 1.3,-1.29l0.07,-8.21l5.32,4.8h-1.79v4.7h3.9v3.9h4v5.2c-9.6,8.1 -21.8,9.6 -21.8,9.6c-9.8,1.3 -13.5,-3.7 -13.5,-3.7c-5.5,-7.2 0.2,-19.9 0.2,-19.9c0.2,-0.45 0.4,-0.89 0.6,-1.33v4.93c0,0.72 0.58,1.3 1.3,1.3h7.4c0.72,0 1.3,-0.58 1.3,-1.3v-13.8c0,-0.72 -0.58,-1.3 -1.3,-1.3h-0.31c1.05,-0.97 1.71,-2.36 1.71,-3.9c0,-0.3 -0.02,-0.59 -0.07,-0.87c0.94,-1.03 2.11,-2.13 3.27,-3.23c3.8,-3.7 6.8,-5.9 6.8,-5.9z"/><polygon fill="currentColor" points="19.7 21 19.7 28.2 7.7 28.2 7.7 21 0 21 0 39.8 7.7 39.8 7.7 31.8 19.7 31.8 19.7 39.8 27.4 39.8 27.4 21 19.7 21 19.7 21 19.7 21 19.7 21"/><polygon fill="currentColor" points="33.2 26 33.2 39.8 40.6 39.8 40.6 26 33.2 26 33.2 26 33.2 26 33.2 26"/><polygon fill="currentColor" points="66.2 21 66.2 32.4 53.7 21 46.3 21 46.3 39.8 53.6 39.8 53.7 28.7 66 39.8 73.6 39.8 73.6 21 66.2 21 66.2 21 66.2 21 66.2 21"/><path fill="currentColor" d="M89.6,40.1h.3c2.7,0,5.1-.4,7-1.1,1.8-.7,3.1-1.6,3.9-3h0l.2-.2-.6-.1-6.3-.6-.6-.1-.2.2h0c-.2.5-.5.9-.9,1.2-.6.3-1.4.6-2.5.6-.1,0-.2,0-.3-.1h0v3.2h0ZM89.6,34.2h11.5v-.2h0c0-2.4-.7-4.2-2.3-5.6-2-1.7-5.1-2.6-9.2-2.6h0v3.2h.1c1.3,0,2.3.2,3,.6.7.5,1.1,1.1,1.1,1.9h-4.2v2.7h0ZM89.2,25.7h.3v3.2h0c-1.2,0-2.3.2-3,.8-.7.4-1.1,1-1.2,1.8h4.2v2.7h-4.3c.1.7.5,1.4,1.2,1.8.8.6,1.8.9,3.1.9h0v3.2h0c-1.9,0-3.4-.2-4.8-.5-2.6-.6-4.4-1.5-5.6-2.9-.5-.6-1-1.2-1.2-1.9s-.2-1.3-.2-1.8c0-2,.8-3.7,2.6-5,2.2-1.5,5.2-2.3,8.9-2.3Z"/><path fill="currentColor" d="M117.7,39.2l-.5-2.7-.1-.3-.6.1h-.4c-.5.2-.8.2-1.1.2h0c-.2,0-.6.1-1,.1-1,0-1-.2-1-.3-.1-.4-.2-1-.2-2h0v-5h4.3v-3.3h-4.3v-5.1h-7.5v5.1h-2.9v3.3h2.9v5.5h0c0,1.1.1,1.9.2,2.4.1.5.4.9.8,1.4.5.5,1.3.8,2.6,1.2,1,.2,2.1.3,3.3.3.5,0,1.2-.1,2.3-.2,1.2,0,2.2-.2,2.9-.4h0l.3-.1v-.2h0Z"/><circle fill="currentColor" fill-opacity="0.5" cx="36.7" cy="20.8" r="4"/></svg>',
        'JD Cloud':
            '<svg viewBox="0 0 297.46 177"><path fill="currentColor" d="M294.73,66.51s.01,0,.02.01c-2.95-12.52-16.87-45.02-49.46-58.72-32.29-13.57-63.79-9.61-94.92,13.27-27.45,20.17-38.37,40.49-55.93,57.93-21,20.86-36.75,27.88-49.24,32.6-5.97,2.26-13.04,4.18-20.25,5.52-.55-2.81-.83-5.66-.83-8.52,0-24.43,19.8-44.23,44.23-44.23,8.28,0,16.39,2.32,23.41,6.71,5.63-6,10.61-12.2,15.78-18.45-30.9-21.66-73.5-14.17-95.16,16.72C4.32,80.85,0,94.56,0,108.6c0,3.52.27,7.03.81,10.51,0,0,0,0,0,0,1.3,8.33,4.13,16.36,8.35,23.66.02,0,.03,0,.05,0-.02.01-.04.03-.05.04,12.2,21.15,34.76,34.18,59.18,34.18,45.55,0,69.52-23.43,69.52-23.43-7.34-5.12-16.9-18.74-16.9-18.74-25.42,20.09-52.62,18-52.62,18-11.91.01-23.32-4.8-31.63-13.33-.05,0-.12,0-.17,0,20.39-4.63,35.87-13.25,47-20.03,13.69-8.35,34.29-29.38,45.1-43,17.37-21.86,40-42.77,60.69-49.33,28.9-9.15,57,3.65,70.62,21.73.03.04.08.08.14.13-5.97-1.26-12.08-1.94-18.25-1.99-22.61,0-45.25,8.81-61.18,24.5-11.59,11.4-17.23,20.65-30.08,36.06,4.83,7.36,10.57,14.07,17.08,20,1.66-2.42,11-15.64,18-24.93,9-11.82,18.14-21.27,32-26.74,17.63-7.09,36.79-5.87,52.85,2.12,1.58,3.68,2.57,8.72,2.4,16.64-3.22,35.73-33.55,58.29-63.75,58.29-32.68,0-55.69-23.52-69.53-49.8-3.27-6.21-5.64-13.14-7.87-19.14-4.37,5.94-13.58,15.63-18.27,20.14,2.84,8,6.55,15.67,11.06,22.86,3.69,5.75,13,18.76,26.31,29.06,12.1,9.33,23.71,15.06,36.84,18.33,22.18,5.33,45.55,2.03,65.39-9.22,23.42-13.42,40.01-37.98,43.37-63.61,0,0,.01.02.02.02,1.74-11.7,1.13-23.62-1.76-35.07Z"/></svg>',
        'Qiniu Cloud':
            '<svg viewBox="0 0 30.02 20"><path fill="currentColor" d="M30.02.06c-.4-.13-.84-.05-1.16.22-4.73,5.58-12.34,7.79-19.32,5.58-.45-1.63-.77-2.79-.77-2.79-.24-.67-.93-1.07-1.64-.94l.36,2.95C5.06,3.97,2.89,2.33,1.16.28.84.02.4-.07,0,.06c1.44,3.83,4.28,6.97,7.96,8.78l1,8.07s.45,3.09,3.34,3.09h6.19c2.89,0,3.34-3.09,3.34-3.09l.7-5.78c-1.88-.15-3.06,1.16-3.44,2.46-.63,2.18-.63,2.32-.75,2.71-.17.47-.59.8-1.09.87h-3.72c-.5-.07-.91-.4-1.09-.87-.16-.49-.98-3.43-1.81-6.39C18.66,12.17,27.09,7.9,30.01.09c0,0,0-.03,0-.03Z"/></svg>',
        Sufy: '<svg viewBox="8 18 50.96 30.57"><path fill="currentColor" d="M36.4497 27.236L35.6025 26.3888C35.3729 26.1256 35.0917 25.9124 34.7762 25.7625C34.4608 25.6125 34.1179 25.529 33.7689 25.5171C33.4198 25.5052 33.072 25.5652 32.7471 25.6933C32.4222 25.8215 32.1271 26.0151 31.8802 26.262C31.6332 26.509 31.4396 26.8041 31.3115 27.129C31.1833 27.4539 31.1233 27.8017 31.1352 28.1507C31.1471 28.4998 31.2307 28.8427 31.3806 29.1581C31.5306 29.4735 31.7438 29.7548 32.007 29.9844L35.6025 33.5799L36.7845 34.7642C37.7414 35.7214 38.2789 37.0194 38.2786 38.3729C38.2784 39.7263 37.7406 41.0242 36.7834 41.9811C35.8262 42.938 34.5282 43.4754 33.1747 43.4752C31.8213 43.475 30.5234 42.9372 29.5665 41.98L16.054 28.4653L15.2068 27.6181C14.2507 26.6631 12.9547 26.1267 11.6034 26.1267C10.2521 26.1267 8.95606 26.6631 8 27.6181L25.117 44.7351L25.9642 45.5823C27.2756 46.8951 28.9206 47.825 30.7217 48.2716C32.5228 48.7183 34.4117 48.6646 36.1845 48.1165C37.9574 47.5684 39.5469 46.5467 40.7817 45.1615C42.0165 43.7763 42.8497 42.0803 43.1913 40.2564C44.0602 40.4966 44.9772 40.5022 45.8489 40.2724C46.7205 40.0427 47.5157 39.5858 48.1532 38.9485L36.4497 27.236Z"/><path fill="currentColor" fill-opacity="0.65" d="M47.2497 27.2369L40.9957 20.9852C40.0493 20.0387 38.9257 19.288 37.6892 18.7758C36.4526 18.2636 35.1273 18 33.7889 18C32.4505 18 31.1251 18.2636 29.8886 18.7758C28.652 19.288 27.5285 20.0387 26.5821 20.9852C25.6357 21.9316 24.8849 23.0551 24.3727 24.2917C23.8605 25.5282 23.5969 26.8535 23.5969 28.192C23.5969 29.5304 23.8605 30.8557 24.3727 32.0923C24.8849 33.3288 25.6357 34.4524 26.5821 35.3988L27.7664 36.5808L31.3619 40.1764C31.8486 40.6009 32.4783 40.8248 33.1238 40.8028C33.7693 40.7808 34.3823 40.5146 34.839 40.0579C35.2957 39.6012 35.5619 38.9882 35.5839 38.3427C35.6059 37.6973 35.382 37.0675 34.9574 36.5808L33.7776 35.4033L30.1821 31.8077C29.2246 30.8515 28.6863 29.554 28.6854 28.2008C28.6846 26.8475 29.2213 25.5494 30.1776 24.5919C31.1339 23.6345 32.4314 23.0961 33.7846 23.0952C35.1378 23.0944 36.4359 23.6312 37.3934 24.5874L51.1621 38.3561L51.7531 38.9494C52.7091 39.9043 54.0052 40.4407 55.3565 40.4407C56.7078 40.4407 58.0038 39.9043 58.9599 38.9494L47.2497 27.2369Z"/></svg>',
        'OVHcloud CDN':
            '<svg viewBox="0 0 78.18 47.18"><path fill="currentColor" fill-rule="evenodd" d="M73.14,2.69c7.89,14.22,6.41,31.79-3.74,44.49h-21.44l6.6-11.67h-8.73l10.29-18.13h8.78l8.24-14.67v-.02ZM30.8,47.18H8.94C-1.41,34.52-2.91,16.81,5.15,2.59l14.18,24.63L34.96,0h23l-27.15,47.16h0v.02Z"/></svg>',
        CDN77: '<svg viewBox="0 0 54.29 63.72"><path fill="currentColor" fill-rule="evenodd" d="M27.15,0C12.15,0,0,12.23,0,27.31s27.15,36.41,27.15,36.41c0,0,27.15-21.33,27.15-36.41,0-15.08-12.15-27.31-27.15-27.31 M27.15,9.75c-9.14,0-16.55,7.45-16.55,16.65s7.41,16.65,16.55,16.65,16.55-7.45,16.55-16.65-7.41-16.65-16.55-16.65 M27.14,18.89c-4.12,0-7.46,3.36-7.46,7.51s3.34,7.51,7.46,7.51,7.47-3.36,7.47-7.51-3.34-7.51-7.47-7.51"/></svg>',
        VergeCloud:
            '<svg viewBox="0 0 44 44"><path fill="currentColor" fill-opacity="0.95" d="M21.81,43.99c-.89,0-1.79-.05-2.68-.16-5.81-.7-10.98-3.62-14.56-8.22C-2.83,26.11-1.06,12.27,8.52,4.75,13.2,1.09,19-.55,24.87.16c5.81.7,10.98,3.62,14.56,8.22,7.4,9.51,5.63,23.35-3.95,30.86-3.96,3.11-8.74,4.76-13.67,4.76h0ZM22.2,4.43c-3.92,0-7.71,1.31-10.87,3.79-7.67,6.02-9.1,17.11-3.18,24.72,2.84,3.65,6.94,5.96,11.54,6.52,4.65.56,9.27-.74,12.99-3.66,7.67-6.02,9.1-17.11,3.18-24.72-2.84-3.65-6.94-5.96-11.54-6.52-.71-.09-1.41-.13-2.12-.13Z"/><path fill="currentColor" fill-opacity="0.75" d="M7.33,34.27c-1.17-2.4-1.76-5.06-1.7-7.82.1-4.66,2.05-9.07,5.46-12.39,7.08-6.89,18.39-7,25.2-.24,6.81,6.76,6.59,17.87-.5,24.76-3.42,3.33-7.92,5.19-12.66,5.25-4.78.06-9.22-1.72-12.53-5.01-1.36-1.35-2.45-2.88-3.27-4.55h0ZM35.49,20.26c-.59-1.21-1.39-2.33-2.4-3.33-5.06-5.03-13.51-4.9-18.83.27-2.59,2.52-4.06,5.84-4.13,9.35-.08,3.48,1.22,6.73,3.67,9.16,2.44,2.43,5.74,3.74,9.28,3.7,3.57-.04,6.96-1.45,9.55-3.97,4.26-4.15,5.25-10.3,2.86-15.17h0Z"/><path fill="currentColor" fill-opacity="0.55" d="M29.5,33.52c-5.78,4.63-14.32,3.78-19.03-1.9-4.71-5.68-3.84-14.07,1.94-18.7,5.78-4.63,14.32-3.78,19.03,1.9,4.71,5.68,3.84,14.07-1.94,18.7ZM15.25,16.34c-3.86,3.09-4.44,8.69-1.29,12.48,3.14,3.79,8.84,4.36,12.7,1.27,3.86-3.09,4.44-8.69,1.29-12.48-3.14-3.79-8.84-4.36-12.7-1.27Z"/></svg>',
        Zenlayer:
            '<svg viewBox="0 0 31.8 31.9"><path fill="currentColor" fill-opacity="0.75" d="M19.3 3.9c-1-.4-2.1-.7-3.3-.7H15.4C9.8 3.2 5.2 7.8 5.2 13.4c0 1.2.2 2.5.7 3.6v-.5c0-5.2 4.2-9.4 9.4-9.4s9.4 4.2 9.4 9.4c0 .5 0 1.1-.1 1.6 0 .3-.1.6-.2.9-.3 1-.7 2-1.3 2.9-3.6 5.8-11.3 7.6-17.1 4-3.7-2.2-5.9-6.1-6-10.4v.4c0 8.8 7.2 16 16 16 2 0 3.9-.4 5.8-1.1 7.1-4 9.6-13 5.6-20.1-1.8-3.2-4.7-5.6-8.1-6.8z"/><path fill="currentColor" fill-opacity="0.55" d="M15.3 25.9c-5 0-9.1-3.9-9.4-8.9-.4-1.1-.7-2.4-.7-3.6 0-5.6 4.6-10.2 10.2-10.2H16h-1.7C7.9 3.2 2.7 6.8.4 12.4c0 0-.1.2-.1.4-.2.8-.3 1.6-.3 2.4v.3c.1 6.9 5.8 12.4 12.7 12.3 4.3-.1 8.2-2.3 10.4-5.9-1.7 2.5-4.8 4-7.8 4z"/><path fill="currentColor" fill-opacity="0.95" d="M16 0C9.3 0 3.3 4.1 1 10.4c-.3.8-.6 1.6-.7 2.4 0-.1.1-.4.1-.4 2.3-5.6 7.8-9.3 13.9-9.2H16c1.1.1 2.2.3 3.2.7 7.7 2.6 11.9 11 9.3 18.7-1.2 3.4-3.6 6.3-6.7 8.1C30 27.5 33.9 18.2 30.6 10 28.2 4 22.4.1 16 0z"/></svg>',
        Quantil:
            '<svg viewBox="0 0 45.14 48.96"><path fill="currentColor" d="M45.14,43.68l-7.14-7.14c3.53-3.88,5.69-9.04,5.69-14.7C43.69,9.78,33.91,0,21.84,0S0,9.78,0,21.84s9.78,21.84,21.84,21.84c3.69,0,7.16-.92,10.21-2.53l7.81,7.81,5.28-5.28ZM7.84,21.84c0-7.73,6.27-14,14-14s14,6.27,14,14-6.27,14-14,14-14-6.27-14-14Z"/></svg>',
        Melbicom:
            '<svg viewBox="0 0 29 34"><path fill="currentColor" d="M14.4,33.9l14.6-8.3V0l-14.6,8.3L0,0v25.6l4.5,2.6V7.8l9.9,5.7,10.1-5.8v5.2l-10.1,5.7v5.1l10.1-5.7v5l-10.1,5.7v5.1Z"/></svg>',
        Caddy: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M11.094.47c-.842 0-1.696.092-2.552.288a11.37 11.37 0 0 0-4.87 2.423 10.632 10.632 0 0 0-2.36 2.826A10.132 10.132 0 0 0 .305 8.582c-.398 1.62-.4 3.336-.043 5.048.085.405.183.809.31 1.212a11.85 11.85 0 0 0 1.662 3.729 3.273 3.273 0 0 0-.086.427 3.323 3.323 0 0 0 2.848 3.71 3.279 3.279 0 0 0 1.947-.346c1.045.51 2.17.864 3.339 1.04a11.66 11.66 0 0 0 4.285-.155 11.566 11.566 0 0 0 4.936-2.485 10.643 10.643 0 0 0 2.352-2.894 11.164 11.164 0 0 0 1.356-4.424 11.214 11.214 0 0 0-.498-4.335c.175-.077.338-.175.486-.293a.444.444 89.992 0 0 .001 0c.402-.322.693-.794.777-1.342a2.146 2.146 0 0 0-1.79-2.434 2.115 2.115 0 0 0-1.205.171c-.038-.043-.078-.086-.113-.13a11.693 11.693 0 0 0-3.476-2.93 13.348 13.348 0 0 0-1.76-.81 13.55 13.55 0 0 0-2.06-.613A12.121 12.121 0 0 0 11.093.47Zm.714.328c.345-.004.688.01 1.028.042a9.892 9.892 0 0 1 2.743.639c.984.39 1.89.958 2.707 1.632.803.662 1.502 1.45 2.091 2.328.026.039.048.08.07.12a2.12 2.12 0 0 0-.435 2.646c-.158.114-.97.692-1.634 1.183-.414.308-.733.557-.733.557l.581.68s.296-.276.665-.638c.572-.562 1.229-1.233 1.395-1.403a2.122 2.122 0 0 0 1.907.677 11.229 11.229 0 0 1-.013 4.046 11.41 11.41 0 0 1-1.475 3.897 12.343 12.343 0 0 1-2.079 2.587c-1.19 1.125-2.633 2.022-4.306 2.531a10.826 10.826 0 0 1-3.973.484 11.04 11.04 0 0 1-3.057-.652 3.304 3.304 0 0 0 1.417-2.294 3.275 3.275 0 0 0-.294-1.842c.18-.162.403-.363.656-.6 1.015-.955 2.353-2.303 2.353-2.303l-.47-.599s-1.63.972-2.801 1.728c-.307.198-.573.378-.777.517a3.273 3.273 0 0 0-1.516-.611c-1.507-.198-2.927.672-3.487 2.017a10.323 10.323 0 0 1-.695-1.078A10.92 10.92 0 0 1 .728 14.8a10.35 10.35 0 0 1-.2-1.212c-.164-1.653.103-3.258.629-4.754a12.95 12.95 0 0 1 1.087-2.288c.57-.968 1.248-1.872 2.069-2.656A11.013 11.013 0 0 1 11.808.797Zm-.147 3.257a3.838 3.838 0 0 0-3.82 3.82v2.36h-.94c-.751 0-1.377.625-1.377 1.377v3.8h1.46v-3.718h9.354v6.264H10.02v1.46h6.4c.751 0 1.377-.625 1.377-1.377v-6.43c0-.751-.626-1.377-1.377-1.377h-.94v-2.36a3.838 3.838 0 0 0-3.82-3.819zm0 1.46a2.371 2.371 0 0 1 2.36 2.36v2.36H9.3v-2.36a2.372 2.372 0 0 1 2.36-2.36zm10.141.392a1.253 1.253 0 0 1 1.296 1.434c-.049.319-.217.59-.453.78-.266.213-.61.318-.968.264a1.253 1.253 0 0 1-1.045-1.42 1.255 1.255 0 0 1 1.17-1.058zM5.384 17.425a2.02 2.02 0 0 1 1.917 1.298c.116.3.159.628.114.967a2.015 2.015 0 0 1-2.249 1.728 2.016 2.016 0 0 1-1.727-2.25 2.017 2.017 0 0 1 1.945-1.743z"/></svg>',
        lighttpd:
            '<svg viewBox="0 0 256 211"><path fill="currentColor" d="m46.081 194.998l19.847-18.585l-.138-.87l-15.164-10.227l-4.643 27.742z"/><path fill="currentColor" fill-opacity="0.75" d="m46.081 194.998l5.015-28.526l1.176-.216L251.732 4.664L256 0l-7.561 4.193L31.524 151.445l-.177 1.234z"/><path fill="currentColor" fill-opacity="0.45" d="M31.347 152.679L256 0L0 123.839z"/><path fill="currentColor" fill-opacity="0.55" d="m117.239 210.672l-66.143-44.2L256 0z"/></svg>',
        Envoy: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="m23.351 7.593-7.068-4.379a1.034 1.034 0 0 0-.84-.117c-.02.01-.052.021-.074.032L8.471 6.105a.695.695 0 0 0-.435.68l.17 7.355c.01.298.191.595.478.765l7.068 4.38c.255.159.574.201.84.116.02-.01.053-.021.074-.032l6.898-2.976a.705.705 0 0 0 .436-.68l-.17-7.355c-.011-.297-.192-.584-.479-.765m-7.185 10.044-6.143-3.805-.149-6.388 5.995-2.583 6.143 3.805.149 6.388zm.011-6.027a.832.832 0 0 0-.414-.67l-5.06-3.135-.159.064.032 1.52 4.007 2.487.095 4.06 1.53.946.086-.032zm-6.058 7.132L5.41 15.83l-.116-4.89 2.146-.924-.042-1.69-3.327 1.435a.611.611 0 0 0-.382.595l.138 5.74c0 .265.16.52.414.67l5.516 3.422c.224.138.5.18.734.106a.15.15 0 0 1 .064-.021l3.252-1.403-1.616-1zm-2.615-6.1-1.52-.947.032 1.446 1.52.946zm2.19 5.059-.032-1.414-1.329-.83c-.021-.01-.042-.031-.053-.042l.032 1.425zm-4.751 1.902-3.476-2.158-.085-3.613 1.7-.734-.031-1.445-2.72 1.17a.527.527 0 0 0-.33.51l.106 4.336c0 .223.138.446.35.574l4.167 2.582a.822.822 0 0 0 .627.096c.021-.01.043-.01.064-.021l2.561-1.106-1.392-.86Z"/></svg>',
        Gunicorn:
            '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M10.145 20.014c-.266-.085-.267-.122-.022-.865.244-.743.132-1.432-.32-1.974-.617-.737-.914-1.366-1.009-2.135-.08-.66-.107-.713-.376-.764-.18-.035-.43.034-1.023.281-.864.36-1.07.52-1.273.98-.108.242-.12.387-.06.667.075.342.378.892.494.893.03 0 .196.114.368.252.287.23.307.27.225.458-.176.408-.595.902-.764.902-.095 0-.482-.272-.91-.637-.836-.717-.872-.79-.96-1.965-.1-1.403.244-2.058 1.78-3.375l.964-.827.062-.5c.063-.518-.026-1.748-.177-2.427-.09-.4-.382-.783-.66-.86-.303-.084-.48.09-.712.694-.25.654-.486.882-.92.882-.27 0-.52-.173-.694-.477C4.033 9 3.96 7.691 4.035 7.002c.036-.33.038-.666.005-.745-.054-.128-.52-.405-1.62-.962a4.343 4.343 0 0 1-.518-.303 3.053 3.053 0 0 0-.49-.267C.994 4.54-.095 3.903.007 3.903c.193 0 1.01.252 1.446.445.266.118.52.215.565.215.045 0 .558.165 1.14.366.58.202 1.111.367 1.18.367.16 0 .185-.14.134-.746-.024-.275-.023-.5.002-.5s.132.053.238.118c.324.198 1.02.32 1.84.32.783.002 1.806.157 2.196.335.56.254 1.211 1.05 2.036 2.49.574 1.002 1.19 1.426 2.073 1.427.357 0 1.31-.147 2.6-.4 1.063-.21 2.467-.259 3.012-.103.665.19 1.545.7 2.27 1.314.68.576.786.704 1.204 1.468.5.912 1.05 2.207 1.54 3.622.07.202.216.54.326.753.294.568.28.603-.255.603-.58 0-.853-.092-1.233-.415-.365-.31-.46-.5-1.032-2.05-.292-.796-.577-1.273-.76-1.273-.124 0-.376.852-.376 1.273 0 .3.187.702.67 1.447.788 1.21 1.202 2.922 1.036 4.28l-.07.586-.526.022c-.825.034-.817.046-.817-1.135 0-1.257-.085-1.529-.64-2.035-.23-.21-.748-.81-1.149-1.33-.402-.52-.786-.946-.854-.946-.158 0-.236.428-.244 1.332-.006.595-.03.696-.205.88-.476.497-.81 1.403-1.016 2.754-.046.3-.085.355-.279.398-.285.064-1.075.075-1.143.015-.059-.05.044-.863.278-2.19.088-.504.185-1.18.214-1.503.053-.574-.065-1.65-.204-1.867-.058-.09-.353-.11-1.732-.116-.915-.003-1.918-.033-2.23-.066l-.565-.06v.25c0 .27.07.506.53 1.822.162.464.397 1.17.523 1.57l.227.728-.192.592a6.11 6.11 0 0 1-.348.867c-.152.266-.17.274-.595.27a2.97 2.97 0 0 1-.677-.083z"/></svg>',
        Jetty: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M4.9847 2.7514a.842.842 0 00-.8203.6525l-.617 2.673a.842.842 0 00.023.4591.842.842 0 00-.222.403L.986 17.1715c-.0428.0033-.0642.0065-.1198.0087a.842.842 0 00-.8086.821l-.0575 2.3853a.842.842 0 00.8446.8622c1.3542-.0049 2.7158-.0093 4.0669-.0156.543-.0142 1.0992-.2356 1.5074-.6331.4083-.3976.6578-.921.842-1.548a.8442.8442 0 00.0127-.048l.093-.4032a.842.842 0 00.8083.6073h2.5182a.842.842 0 00.763-.486l6.8882-14.773c.26-.558-.1472-1.1974-.7628-1.1976h-2.5181a.842.842 0 00-.763.4862L12.8664 6.313a.842.842 0 00-.209-.0265h-2.4478l.578-2.5039c.1216-.5275-.279-1.031-.8203-1.0312zm15.6543 0a.842.842 0 00-.763.4862l-6.8883 14.7728c-.26.5581.1473 1.1974.763 1.1976h2.518a.842.842 0 00.763-.486l6.8884-14.773c.26-.5581-.1473-1.1974-.763-1.1976zm-15.6543.842h4.9827l-.617 2.6729H4.3679zm10.0789 0h2.518l-6.8883 14.7728H8.1751l.3446-.739h1.9084a.842.842 0 00.8202-.6524l.856-3.7076c.1216-.5275-.279-1.031-.8202-1.0312h-.2506l.2603-.5581h.5077a.842.842 0 00.8202-.6526l.856-3.7075a.842.842 0 00.008-.3403zm5.5754 0h2.5182l-6.8885 14.7728h-2.518zM4.1685 7.1284h2.6244l-.8122 3.5182c-.1217.5275.2788 1.0311.8202 1.0313H8.101l-.129.558H6.2835a.842.842 0 00-.8203.6525l-.856 3.7076c-.1215.5275.279 1.031.8202 1.0312h1.3003l-.2741 1.1874c-.321 1.0921-.8075 1.5347-1.5882 1.5778l-4.0236.0144.0575-2.3855c.4885-.0192.7073.0034.851-.4182zm3.4882 0h5.0008l-.8559 3.7077H6.801zm1.3083 4.5495h1.4l-.2604.558H8.8361zm-2.6816 1.3999h5.0008l-.856 3.7076H5.4272Z"/></svg>',
        Kestrel:
            '<svg viewBox="0 0 128 128"><path fill="currentColor" d="M61.195 0h4.953c12.918.535 25.688 4.89 36.043 12.676c9.809 7.289 17.473 17.437 21.727 28.906c2.441 6.387 3.664 13.18 4.082 19.992v4.211c-.414 11.293-3.664 22.52-9.73 32.082c-6.801 10.895-16.922 19.73-28.727 24.828A64.4 64.4 0 0 1 65.082 128h-2.144c-11.735-.191-23.41-3.66-33.297-9.992c-11.196-7.113-20.114-17.785-25.028-30.117C1.891 81.19.441 74.02 0 66.812v-4.957c.504-14.39 5.953-28.609 15.41-39.496C23.168 13.31 33.5 6.48 44.887 2.937C50.172 1.27 55.676.41 61.195 0M25.191 37.523c-.03 12.153-.011 24.305-.011 36.454c1.43.011 2.86.011 4.293.011c-.075-10.433.101-20.863-.106-31.293c.48.907.918 1.84 1.465 2.707C37.035 54.91 43.105 64.5 49.309 74q2.607-.035 5.214.004c-.003-12.16-.007-24.32.004-36.48a308 308 0 0 0-4.25-.012c.075 10.32-.136 20.64.125 30.949c-6.507-10.352-13.101-20.645-19.695-30.945a371 371 0 0 0-5.516.007m38.844-.011c-.129 12.16-.004 24.32-.047 36.476c6.469-.015 12.938.024 19.41-.02a83 83 0 0 1 .024-3.952c-5.012-.016-10.027.007-15.043-.02c-.074-4.21-.004-8.426-.04-12.637c4.395-.078 8.79.012 13.18-.047c-.011-1.277-.011-2.554-.019-3.832c-4.387.141-8.773-.054-13.164.012q.019-6.035.02-12.078c4.699 0 9.398-.02 14.093.012c-.008-1.301 0-2.606.016-3.906c-6.145-.016-12.29-.008-18.43-.008m22.602.054c.004 1.266.004 2.528.008 3.79c3.488-.04 6.972.109 10.46.035c-.023 10.863.004 21.718-.011 32.574c1.46.043 2.93.035 4.39-.09c-.12-5.992.118-11.988-.156-17.977c.067-2.699-.07-5.394.117-8.09c.106-2.14-.277-4.277-.035-6.417c3.516.047 7.035.015 10.55.015a60 60 0 0 1 .075-3.832c-8.469-.105-16.937-.094-25.398-.008M13.55 69.094c-1.977.91-2.106 4.023-.149 5.027c1.72 1.18 4.305-.371 4.227-2.41c.133-2.004-2.29-3.688-4.078-2.617m29.23 15.289c-4.277 3.469-4.226 11.195.5 14.25c2.668 1.695 6.102 1.344 8.922.215q.017-.93.05-1.86c-2.671 1.395-6.41 1.68-8.675-.61c-2.965-3.237-2.297-9.269 1.613-11.476c2.211-1.164 4.907-.824 7.086.239c-.007-.66-.004-1.32 0-1.98c-3.097-1.099-6.922-1.04-9.496 1.222m17.207 2.71c-1.89.22-3.758 1.22-4.633 2.966c-1.253 2.496-1.109 5.867.864 7.96c2.035 2.297 5.945 2.32 8.18.297c2.425-2.308 2.699-6.468.757-9.164c-1.148-1.629-3.273-2.183-5.168-2.058m17.887 2.722c-1.66 2.883-1.332 7.25 1.598 9.211c2.183 1.22 4.933.832 7.074-.308q-.008-.927.031-1.848c-1.687 1.07-3.937 1.856-5.812.777c-1.309-.722-1.704-2.257-1.914-3.625c2.875-.039 5.746-.082 8.625-.074c-.075-1.828-.118-3.894-1.45-5.308c-2.199-2.43-6.644-1.657-8.152 1.175M69.46 87.48v12.008q.98-.001 1.973.004c.023-2.195-.04-4.394.023-6.594c.016-1.27.527-2.558 1.484-3.414c.801-.605 1.883-.27 2.801-.246q-.018-.954-.023-1.902c-1.793-.398-3.336.652-4.242 2.117c-.02-.633-.04-1.266-.051-1.894q-.986-.037-1.965-.079m0 0"/><path fill="currentColor" d="M58.758 89.223c1.652-.805 4.023-.41 4.945 1.3c1.05 1.887 1.027 4.383-.137 6.211c-1.52 2.286-5.527 1.786-6.523-.742c-1.008-2.258-.617-5.484 1.715-6.77zm20.282 3.191c.046-1.574 1.144-3.137 2.726-3.48c.976-.164 2.097.007 2.773.793c.672.714.813 1.714.98 2.64c-2.16.012-4.32-.031-6.48.047zm0 0"/></svg>',
        'Microsoft-IIS':
            '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M0 0v11.408h11.408V0zm12.594 0v11.408H24V0zM0 12.594V24h11.408V12.594zm12.594 0V24H24V12.594z"/></svg>',
        Tomcat: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12.66 3.494c-.377.637-.544 2.114-.502 3.162l-.005.004c.036.946.165 1.816.372 2.615-3.096.767-6.466 2.795-8.352 4.754-.882-1.19-1.232-2.168-1.336-2.908-.131-.936.092-1.794.646-2.482.867-1.077 2.098-1.153 3.365-.94-.025.2.001.391.081.51.335.494 2.135.668 3.21.189-.793-1.112-2.4-1.654-2.844-1.437a.762.762 0 00-.335.359c-.438-.078-.873-.137-1.19-.134-1.117.008-1.971.398-2.61 1.193-.628.78-.882 1.747-.734 2.8.14.996.633 2.055 1.46 3.154-.138.147-.27.293-.398.436C1.473 17.023 0 19.44 0 19.842v.207h2.658l-.046-.246c-.15-.793.15-1.785.763-2.526.386-.465 1.024-.996 2.027-1.241.891.87 2.027 1.794 3.291 2.685h1.976v-.208a.678.678 0 00-.327-.577c-.312-.204-.794-.232-1.237-.081-.421-.47-.658-1.098-.709-1.877 4.287.38 8.388 2.11 13.015 4.528h2.546l.033-.167c.048-.237-.082-.556-.346-.851-.456-.51-1.349-.752-2.095-.734-.514-.612-3.342-3.591-3.507-3.765a9.626 9.626 0 002.673-2.847h1.388v-.298H20.89a9.81 9.81 0 00.223-.419h.989v-.299h-.845c.628-1.359.975-2.918.942-4.625l.003.002c-.002-.468-.147-2.445-.415-2.989-.726.276-2.047 1.17-2.346 2.084a14.557 14.557 0 00-4.463.056c-.237-.984-1.423-1.736-2.318-2.16zm.164.577c.211 1.148.593 1.869 1.42 2.223.734-.21 1.58-.34 2.448-.388l.717 1.571.46-1.585c.876.029 1.736.142 2.485.349.762-.554 1.057-1.4 1.218-2.138.202.86.178 2.717.18 2.717a9.883 9.883 0 01-.158 1.988l-.824.35.726.11a9.19 9.19 0 01-.198.714l-.703.205.56.201c-.094.253-.2.5-.314.738h-1.16v.299h1.008a8.788 8.788 0 01-.238.419h-.77v.298h.583a8.634 8.634 0 01-2.921 2.748c-1.334-.664-2.341-1.634-3.079-2.748h.446v-.298h-.636a9.195 9.195 0 01-.236-.419h.872v-.299h-1.026a10.12 10.12 0 01-.46-1.094l.522-.147-.659-.263c-.066-.215-.127-.43-.18-.646l1.015-.069-1.16-.615c-.282-1.563-.225-3.08.062-4.221zm2.946 2.97c-.89 0-1.24.909-1.255.948l.252.094c.012-.033.302-.773 1.003-.773.154 0 .262.062.34.195.182.314.152.933 0 1.58h-1.227v.269h1.159a5.679 5.679 0 01-.496 1.225l-.064.112 1.537.967-.865.57.148.224.967-.637 1.043.681.143-.228-.967-.598 1.518-.986v-.001c-.318-.47-.42-.872-.286-1.329h.108l1.167-.001.002-.268h-1.175c.216-.51.52-.968 1.602-.968v-.27c-.999 0-1.596.397-1.883 1.238h-2.154c.15-.672.177-1.333-.046-1.715a.63.63 0 00-.57-.33zm.55 2.313h2.126c-.095.304-.057.763.178 1.157h-2.737c.166-.334.32-.74.433-1.157zm-3.683.321c.155.515.344.997.562 1.451h-.91v.299h1.06c.075.142.153.282.233.419H12.29v.298h1.478c.91 1.416 2.14 2.499 3.534 3.318a9.45 9.45 0 00.456-.28l.362.39-.61.938 1.04-.474.606.652-1.019.776 1.403-.363 1.905 2.05.16-.014c1.007-.086 1.58.46 1.73.63.112.124.179.237.215.326h-2.036c-4.67-2.437-8.771-4.155-13.127-4.53.01-.607.117-1.293.324-2.058l-.4-.108c-.213.786-.325 1.497-.338 2.134-.454-.03-.91-.046-1.371-.046-.391 0-.747.036-1.072.1a14.771 14.771 0 01-1.09-1.21c.546-.57 1.19-1.123 1.893-1.643l.967.668-.316-1.128c.297-.2.603-.394.914-.58l1.434.73-.673-1.162c.198-.106.398-.21.598-.31l2.007 1.346-.66-1.952a15.32 15.32 0 012.034-.667zm3.492 1.105h2.22l-1.084.715zM4.153 14.675c.273.337.577.678.91 1.021a4.104 4.104 0 00-2.007 1.316c-.629.76-.962 1.762-.886 2.622H.495c.337-.728 1.677-2.833 3.658-4.959z"/></svg>',
        Traefik:
            '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 1.19c1.088 0 2.056.768 2.056 1.714 0 .947-.921 1.715-2.056 1.715-.13 0-.3-.022-.509-.064a.685.685 0 0 0-.475.076l-7.37 4.195a.344.344 0 0 0 .001.597l7.99 4.49c.208.116.461.116.669 0l8.034-4.468a.343.343 0 0 0 .003-.598l-2.507-1.424a.683.683 0 0 0-.67-.003l-2.647 1.468a.234.234 0 0 0-.119.18l-.001.025c0 .946-.921 1.714-2.056 1.714s-2.056-.768-2.056-1.714c0-.947.921-1.715 2.056-1.715.042 0 .09.002.145.007l.087.008.096.013a.685.685 0 0 0 .425-.08l3.913-2.173c.3-.166.662-.171.965-.017l.04.023 5.465 3.104c.686.39.693 1.368.03 1.773l-.037.021-3.656 2.033a.343.343 0 0 0 .007.604l3.62 1.906c.72.378.736 1.402.03 1.804l-10.995 6.272a1.03 1.03 0 0 1-1.019 0L.526 16.43a1.03 1.03 0 0 1 .034-1.806l3.66-1.911a.343.343 0 0 0 .01-.603L.524 10.029a1.03 1.03 0 0 1-.041-1.77l.036-.021L9.618 3.06a.688.688 0 0 0 .308-.369l.011-.036c.32-.952 1.046-1.466 2.063-1.466Zm5.076 12.63-4.492 2.586-.041.022c-.306.158-.671.152-.973-.018l-4.478-2.527a.682.682 0 0 0-.65-.01L3.86 15.224a.343.343 0 0 0-.012.602l7.887 4.515c.21.12.467.121.677 0l7.956-4.547a.343.343 0 0 0-.01-.602l-2.623-1.384a.683.683 0 0 0-.659.012z"/></svg>',
        Uvicorn:
            '<svg viewBox="0 0 89.9 100.0"><path fill="currentColor" d="M40.1,0.0L43.2,1.9L43.5,2.2L41.5,1.9ZM42.5,2.5L44.5,2.8L44.5,3.2L42.5,3.1ZM43.5,3.4L45.7,3.5L45.3,4.1L44.2,3.9ZM45.4,4.2L47.2,5.0L45.1,5.1L44.4,4.4ZM46.4,5.3L48.5,5.8L46.6,6.1L45.5,5.5ZM47.9,6.3L49.2,6.4L49.6,6.9L49.2,7.2L46.9,6.7ZM48.9,7.4L51.1,8.0L50.4,8.2L48.2,7.9ZM50.1,8.6L52.0,8.6L52.7,9.2L52.1,9.3L50.2,9.5L49.5,9.1ZM60.4,8.6L61.9,11.1L66.6,11.1L70.2,13.6L75.2,15.5L77.1,18.0L74.9,16.8L74.3,17.2L78.0,20.4L79.1,22.5L79.0,22.9L76.9,21.6L79.9,29.1L77.1,27.9L80.3,32.6L80.0,33.0L78.0,31.4L81.0,37.4L78.8,37.1L79.1,38.4L81.8,41.6L82.0,44.2L81.6,45.3L80.9,43.2L79.1,42.2L80.4,46.1L80.3,49.9L78.5,55.9L76.5,60.3L82.2,62.6L86.3,62.6L88.8,64.2L89.6,67.6L89.3,71.5L89.9,78.1L88.3,80.4L87.6,83.5L85.0,85.4L82.5,85.5L83.1,80.0L85.0,79.7L83.9,77.1L85.8,75.2L85.3,68.6L84.1,67.7L82.3,67.7L75.8,69.1L71.7,69.2L67.0,68.2L64.5,74.6L61.2,79.0L60.9,82.0L58.8,87.3L59.6,93.9L63.5,100.0L55.0,100.0L55.6,95.9L53.4,93.7L53.4,92.1L55.8,85.8L55.3,80.4L56.9,78.2L57.7,67.9L52.7,68.6L46.0,68.6L39.1,67.2L36.9,70.9L31.2,75.6L31.1,77.2L33.1,79.3L35.3,80.4L38.1,80.9L39.7,82.0L41.2,86.0L42.8,87.7L43.1,90.4L40.9,94.3L36.2,89.5L38.0,88.0L38.1,87.2L35.9,86.1L31.7,82.3L23.2,78.4L22.5,77.5L22.9,75.8L28.0,70.8L28.0,69.5L26.9,68.5L21.0,73.9L13.4,77.8L9.3,83.5L8.2,94.6L11.2,96.6L12.6,100.0L4.5,100.0L3.9,96.2L2.2,92.7L2.0,90.9L4.4,86.9L6.6,74.5L7.9,73.0L11.7,72.1L13.9,69.8L15.5,66.6L13.1,56.1L13.3,51.2L14.7,47.0L12.4,45.5L10.8,45.5L9.2,46.7L8.5,52.6L10.7,59.3L10.2,64.7L9.3,60.6L9.1,63.2L6.3,66.6L6.0,69.1L5.5,69.1L5.0,65.5L4.2,66.6L4.2,69.6L3.2,68.3L3.1,66.0L2.5,66.4L1.3,73.1L0.6,67.2L2.5,62.3L2.6,60.4L2.2,59.6L1.2,62.6L0.6,62.9L1.2,60.4L0.0,55.2L0.0,48.6L1.2,43.6L4.1,39.6L7.6,38.1L10.5,38.1L13.0,39.3L16.8,44.5L20.3,42.3L24.1,41.3L28.9,41.3L42.6,43.5L49.1,43.2L53.7,41.9L58.2,35.2L58.5,30.2L57.8,27.9L57.1,27.3L49.2,27.2L47.7,28.6L45.7,28.9L43.2,27.7L42.6,24.4L52.8,16.4L54.5,14.0L53.1,12.3L56.6,12.0L57.1,9.6L59.1,11.5ZM52.1,9.6L53.4,9.8L54.0,10.5L51.5,10.7L50.8,9.9ZM53.7,10.8L55.5,11.4L53.7,12.0L52.1,11.2Z"/></svg>',
        Varnish:
            '<svg viewBox="36 70 86 106"><path fill="currentColor" d="M69.7 106.4c4.8 13.2 19.4 20.1 32.6 15.3 13.2-4.8 20.1-19.4 15.3-32.6C112.8 75.9 98.2 69 85 73.8s-20.1 19.4-15.3 32.6z"/><path fill="currentColor" fill-opacity="0.75" d="M49.1 149.7c-5 8.8-1.9 20 7 25 8.8 5 20.1 1.9 25-7 5-8.8 1.9-20-7-25-8.7-5-20-1.8-25 7z"/><path fill="currentColor" fill-opacity="0.55" d="M38 117.9c-1.2 5.8 2.6 11.4 8.3 12.5 5.8 1.2 11.4-2.6 12.5-8.3 1.2-5.8-2.6-11.4-8.3-12.5-5.7-1.2-11.3 2.5-12.5 8.3z"/></svg>',
        HAProxy:
            '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M9.75 13.75h-3.5v-3.5h3.5zm4-4h-3.5v-3.5h3.5zm0 8h-3.5v-3.5h3.5zm4-4h-3.5v-3.5h3.5zm-1-8h-2.5v-2.5h2.5zm-7 0h-2.5v-2.5h2.5zm-4 4h-2.5v-2.5h2.5zm0 7h-2.5v-2.5h2.5zm15 0h-2.5v-2.5h2.5zm0-7h-2.5v-2.5h2.5zM3 6.5H1.5V5H3ZM6.5 3H5V1.5h1.5zm4-1.5H9V0h1.5zm-9 9H0V9h1.5Zm19.5-4V5h1.5v1.5ZM17.5 3V1.5H19V3Zm-4-1.5V0H15v1.5zm9 9V9H24v1.5zM9.75 20.75h-2.5v-2.5h2.5zm7 0h-2.5v-2.5h2.5zM22.5 19H21v-1.5h1.5zM19 22.5h-1.5V21H19ZM15 24h-1.5v-1.5H15Zm9-9h-1.5v-1.5H24ZM1.5 19v-1.5H3V19ZM5 22.5V21h1.5v1.5zM9 24v-1.5h1.5V24Zm-9-9v-1.5h1.5V15Z"/></svg>',
        Tengine:
            '<svg viewBox="0 0 32 24"><path fill="currentColor" d="M8.4 3h20.6l-1.3 4.8h-7.4l-3.2 13.2h-5.6l3.2-13.2H7.1z"/><path fill="currentColor" fill-opacity="0.7" d="M2.6 10.2h8.1l-.9 3.6H1.7z"/><path fill="currentColor" fill-opacity="0.45" d="M1 16h7.2l-.9 3.4H.1z"/></svg>',
    };

    // --- Region Detection Logic ---
    // Session cache for the detected user region (TTL handled in getUserRegion).
    const userRegionCache = { value: null, time: 0 };
    /**
     * 检测用户当前IP所在地区
     * 使用Cloudflare trace API,快速且可靠
     * 不缓存结果,支持VPN分流场景实时切换
     * @returns {Promise<string>} 国家代码 (如 'CN', 'US', 'JP' 等)
     */
    async function getUserRegion() {
        // Cache the detected region for a short TTL to avoid one round-trip per
        // domain lookup, while still honouring VPN switching.
        const now = Date.now();
        if (userRegionCache.value && now - userRegionCache.time < 10 * 60 * 1000) {
            return userRegionCache.value;
        }
        try {
            const result = await new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: 'https://1.1.1.1/cdn-cgi/trace',
                    timeout: 3000, // 3秒超时
                    onload: function (response) {
                        if (response.status === 200) {
                            resolve(response.responseText);
                        } else {
                            reject(new Error(`Status: ${response.status}`));
                        }
                    },
                    onerror: reject,
                    ontimeout: reject,
                });
            });

            // 解析返回的文本格式: loc=CN
            const match = result.match(/loc=([A-Z]{2})/);
            if (match && match[1]) {
                const region = match[1];
                console.log(`[CDN Region] Detected user region: ${region}`);
                userRegionCache.value = region;
                userRegionCache.time = Date.now();
                return region;
            }

            console.warn('[CDN Region] Could not parse region from Cloudflare trace');
            return 'UNKNOWN';
        } catch (e) {
            console.warn('[CDN Region] Failed to detect region:', e);
            // 降级方案: 使用浏览器语言推断
            const lang = navigator.language || navigator.userLanguage;
            if (lang.startsWith('zh-CN')) {
                console.log('[CDN Region] Fallback to CN based on browser language');
                userRegionCache.value = 'CN';
                userRegionCache.time = Date.now();
                return 'CN';
            }
            console.log('[CDN Region] Fallback to UNKNOWN');
            return 'UNKNOWN';
        }
    }

    // --- DNS Detection Logic ---
    const dnsCache = new Map(); // Cache results to avoid redundant requests

    // CNAME 规则匹配（cdn_rules.json 的 cnames 数组）支持三种写法:
    //   "akadns"       -> 完整标签匹配, 命中 xxx.akadns.net / xxx.akadns.com
    //   "dnsv1.com"    -> 域名后缀匹配
    //   "kunlun*.com"  -> 通配符匹配, "*" 只在单个标签内展开 (来自 ip438 CNAME 列表)
    const globPatternCache = new Map();

    function cnameMatchesPattern(cnameLower, labels, pattern) {
        const patternLower = String(pattern).toLowerCase();

        if (!patternLower.includes('*')) {
            return (
                labels.includes(patternLower) ||
                cnameLower === patternLower ||
                cnameLower.endsWith('.' + patternLower)
            );
        }

        let regex = globPatternCache.get(patternLower);
        if (!regex) {
            const body = patternLower
                .split('*')
                .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
                .join('[a-z0-9_-]*');
            regex = new RegExp(`^(?:.*\\.)?${body}$`);
            globPatternCache.set(patternLower, regex);
        }
        return regex.test(cnameLower);
    }

    async function checkDNS(domain) {
        if (config.settings.dnsLookup === false) return null;
        if (!domain) {
            console.log('[CDN DNS] Skipped: no domain');
            return null;
        }
        if (dnsCache.has(domain)) {
            console.log('[CDN DNS] Using cached result for', domain);
            return dnsCache.get(domain);
        }

        console.log('[CDN DNS] Starting DNS lookup for', domain);

        // 检测用户当前所在地区 (每次都检测,不缓存,支持VPN切换)
        const userRegion = await getUserRegion();

        // 根据地区选择DNS服务器
        let dohProviders;
        if (userRegion === 'CN') {
            // 中国大陆: 优先使用阿里DNS,备用Google DNS
            dohProviders = [
                `https://dns.alidns.com/resolve?name=${domain}&type=CNAME`,
                `https://dns.google/resolve?name=${domain}&type=CNAME`,
            ];
            console.log('[CDN DNS] Using Alibaba DNS (primary) for CN region');
        } else {
            // 其他地区: 优先使用Google DNS,备用阿里DNS
            dohProviders = [
                `https://dns.google/resolve?name=${domain}&type=CNAME`,
                `https://dns.alidns.com/resolve?name=${domain}&type=CNAME`,
            ];
            console.log(`[CDN DNS] Using Google DNS (primary) for ${userRegion} region`);
        }

        for (const url of dohProviders) {
            try {
                const result = await new Promise((resolve, reject) => {
                    GM_xmlhttpRequest({
                        method: 'GET',
                        url: url,
                        timeout: 4000,
                        onload: function (response) {
                            if (response.status === 200) {
                                try {
                                    resolve(JSON.parse(response.responseText));
                                } catch (e) {
                                    reject(e);
                                }
                            } else {
                                reject(new Error(response.statusText));
                            }
                        },
                        onerror: reject,
                        ontimeout: reject,
                    });
                });

                if (result && result.Answer) {
                    const candidates = [];
                    const foundCnames = [];

                    for (const record of result.Answer) {
                        const cname = record.data;
                        if (!cname) continue;

                        // Check against rules
                        // Remove trailing dot if present
                        const cleanCname = cname.endsWith('.') ? cname.slice(0, -1) : cname;
                        foundCnames.push(cleanCname);

                        const cnameLower = cleanCname.toLowerCase();
                        const cnameLabels = cnameLower.split('.');

                        for (const [providerName, rule] of Object.entries(cdnRules)) {
                            if (rule.cnames && Array.isArray(rule.cnames)) {
                                for (const pattern of rule.cnames) {
                                    if (cnameMatchesPattern(cnameLower, cnameLabels, pattern)) {
                                        candidates.push({
                                            provider: providerName,
                                            cname: cleanCname,
                                            priority: rule.priority || 0,
                                        });
                                        break; // 找到匹配后跳出当前 provider 的循环
                                    }
                                }
                            }
                        }
                    }

                    // If multiple matches, choose the one with highest priority
                    if (candidates.length > 0) {
                        candidates.sort((a, b) => b.priority - a.priority);
                        const winner = candidates[0];
                        console.log(
                            `[CDN DNS] Confirmed ${winner.provider} via CNAME: ${winner.cname} (Priority: ${winner.priority})`
                        );
                        if (candidates.length > 1) {
                            console.log(
                                `[CDN DNS] Runner-up: ${candidates[1].provider} (Priority: ${candidates[1].priority})`
                            );
                        }
                        const match = { provider: winner.provider, cname: winner.cname };
                        dnsCache.set(domain, match);
                        return match;
                    } else if (foundCnames.length > 0) {
                        // Found CNAME but no matching CDN - still return the CNAME for display
                        console.log(
                            `[CDN DNS] Found CNAME(s) but no matching CDN: ${foundCnames.join(', ')}`
                        );
                        const match = { provider: null, cname: foundCnames[0] };
                        dnsCache.set(domain, match);
                        return match;
                    }
                }
            } catch (e) {
                console.warn(`[CDN DNS] Failed to query ${url}:`, e);
                // Continue to next provider
            }
        }

        console.log('[CDN DNS] No CNAME found for', domain);
        // Do NOT cache a negative result: a transient DoH failure must not
        // permanently suppress CNAME detection for this host.
        return null;
    }

    // Update the panel if DNS detection finds a better result
    function updatePanelWithDNS(dnsResult, currentInfo, expectedHost, expectedDomain) {
        if (config.settings.dnsLookup === false) return;
        if (!dnsResult) return;

        // Guard against SPA races: an in-flight DNS lookup from a previous URL
        // must not mutate the panel that now belongs to a different page.
        if (expectedDomain && window.location.hostname !== expectedDomain) return;
        if (expectedHost && !expectedHost.isConnected) return;

        const panel = document.getElementById('cdn-info-host-enhanced');
        if (!panel || !panel.shadowRoot) return;
        if (expectedHost && panel !== expectedHost) return;

        const providerValue = panel.shadowRoot.querySelector('.provider-name');
        if (!providerValue) return;

        if (dnsResult.provider && dnsResult.provider !== currentInfo.provider) {
            // DNS result differs from header detection - SILENTLY OVERRIDE
            console.log(
                `[CDN DNS] ⚠️ Correcting provider from ${currentInfo.provider} to ${dnsResult.provider}`
            );

            // Update provider text
            providerValue.textContent = dnsResult.provider;
            providerValue.title = `Detected via DNS: ${dnsResult.cname}`;

            updateProviderBadge(panel, dnsResult.provider);
            updateProviderCaption(panel, dnsResult.provider, currentInfo.server);

            // Add DNS status at bottom
            addDNSStatus(panel, `DNS: ${dnsResult.cname}`);
        } else {
            // No provider match or provider matches - just show CNAME
            if (dnsResult.provider) {
                console.log(
                    `[CDN DNS] ✓ Confirmed ${dnsResult.provider} via CNAME: ${dnsResult.cname}`
                );
            } else {
                console.log(`[CDN DNS] Found CNAME but no CDN match: ${dnsResult.cname}`);
            }
            addDNSStatus(panel, `DNS: ${dnsResult.cname}`);
        }
    }

    // Helper function to add DNS status line at bottom
    function addDNSStatus(panel, statusText) {
        if (!panel || !panel.shadowRoot) return;

        // Check if status already exists
        let statusLine = panel.shadowRoot.querySelector('.dns-status');
        if (!statusLine) {
            statusLine = document.createElement('div');
            statusLine.className = 'dns-status';
            statusLine.setAttribute('role', 'status');
            statusLine.setAttribute('aria-live', 'polite');
            const panelFooter = panel.shadowRoot.querySelector('.panel-footer');
            panel.shadowRoot.querySelector('.panel-surface').insertBefore(statusLine, panelFooter);
        }

        const prefix = 'DNS: ';
        let value = statusText;
        if (statusText.startsWith(prefix)) {
            value = statusText.substring(prefix.length);
        }

        statusLine.innerHTML = `<span class="dns-label">DNS:</span><span class="dns-value" title="${escapeHtml(value)}">${escapeHtml(value)}</span>`;
    }

    // --- UI & Execution Functions ---

    // Detect if the user's language is RTL (Right-to-Left)
    function isRTLLanguage() {
        const lang = navigator.language || navigator.userLanguage || '';
        const rtlLanguages = ['ar', 'he', 'fa', 'ur', 'yi', 'ji'];
        return rtlLanguages.some((rtl) => lang.toLowerCase().startsWith(rtl));
    }

    const pageThemeAttributes = [
        'data-theme',
        'data-bs-theme',
        'data-color-mode',
        'data-color-scheme',
        'data-mode',
        'data-appearance',
    ];

    function themeFromValue(value) {
        if (!value) return null;
        const normalized = String(value).trim().toLowerCase();
        if (!normalized) return null;
        const isDark = /(^|[\s_-])(dark|darkmode|night)([\s_-]|$)/.test(normalized);
        const isLight = /(^|[\s_-])(light|lightmode)([\s_-]|$)/.test(normalized);
        if (isDark === isLight) return null;
        return isDark ? 'dark' : 'light';
    }

    function themeFromElementAttributes(element) {
        if (!element) return null;
        for (const attribute of pageThemeAttributes) {
            const theme = themeFromValue(element.getAttribute(attribute));
            if (theme) return theme;
        }
        return null;
    }

    function isTransparentColor(color) {
        if (!color) return true;
        const normalized = String(color).trim().toLowerCase();
        if (!normalized || normalized === 'transparent') return true;
        const match = normalized.match(/^rgba?\((.*)\)$/);
        if (!match) return false;
        const parts = match[1].split(/[\s,/]+/).filter(Boolean);
        return parts.length >= 4 && Number.parseFloat(parts[3]) === 0;
    }

    function themeFromBackgroundColor(color) {
        if (isTransparentColor(color)) return null;
        return calculateBrightness(color) < 128 ? 'dark' : 'light';
    }

    function getBackgroundTheme() {
        for (const element of [document.body, document.documentElement]) {
            if (!element) continue;
            const bgColor = getComputedStyle(element).backgroundColor;
            const theme = themeFromBackgroundColor(bgColor);
            if (theme) return theme;
        }
        return null;
    }

    // Detect if the current page is using dark or light theme
    function detectPageTheme() {
        try {
            // Method 1: Trust the rendered page background first. This matches
            // what the user actually sees and avoids stale theme attributes.
            const backgroundTheme = getBackgroundTheme();
            if (backgroundTheme) return backgroundTheme;

            // Method 2: Check explicit theme attributes on html/body
            const htmlTheme = themeFromElementAttributes(document.documentElement);
            if (htmlTheme) return htmlTheme;

            const bodyTheme = themeFromElementAttributes(document.body);
            if (bodyTheme) return bodyTheme;

            // Method 3: Check class names such as dark, theme-dark or dark-mode
            const combinedClasses =
                `${document.documentElement.className || ''} ${document.body?.className || ''}`.toLowerCase();
            const classTheme = themeFromValue(combinedClasses);
            if (classTheme) return classTheme;

            // Method 4: Check an explicit color-scheme. "light dark" means both are
            // supported and the used scheme follows the system, so it is not decisive.
            const schemeValue = getComputedStyle(document.documentElement).colorScheme || '';
            const explicitSchemes = schemeValue
                .toLowerCase()
                .split(/\s+/)
                .filter((scheme) => scheme === 'dark' || scheme === 'light');
            if (explicitSchemes.length === 1) return explicitSchemes[0];

            return null; // Cannot determine
        } catch (e) {
            console.warn('[CDN Detector] Error detecting page theme:', e);
            return null;
        }
    }

    // Calculate brightness from RGB color string
    function calculateBrightness(color) {
        const rgb = color.match(/\d+/g);
        if (!rgb || rgb.length < 3) return 255; // Default to light
        const [r, g, b] = rgb.map(Number);
        // Standard brightness formula
        return (r * 299 + g * 587 + b * 114) / 1000;
    }

    function getEffectiveTheme() {
        if (config.settings.theme !== 'auto') {
            return config.settings.theme === 'dark' ? 'dark' : 'light';
        }
        const pageTheme = detectPageTheme();
        if (pageTheme) return pageTheme;
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }

    // Detect if user is on mobile device
    function isMobileDevice() {
        return (
            /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
                navigator.userAgent
            ) || window.innerWidth <= 768
        );
    }

    function getPanelCSS() {
        const isDarkTheme = getEffectiveTheme() === 'dark';
        const isMobile = isMobileDevice();
        const uiFont =
            '"Avenir Next", Avenir, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const monoFont = '"SFMono-Regular", "SF Mono", Menlo, Consolas, monospace';
        const panelWidth = isMobile ? 258 : 286;
        const controlSize = isMobile ? 44 : 32;
        const greenColor = isDarkTheme ? '#c0e899' : '#3e663b';
        const redColor = isDarkTheme ? '#f2a39b' : '#ae463d';
        const blueColor = isDarkTheme ? '#a4c8e6' : '#466e90';

        return `
        :host {
            --atlas-surface: ${isDarkTheme ? '#171d25' : '#f7f9fc'};
            --atlas-shell: ${isDarkTheme ? '#26303d' : '#e1e7ef'};
            --atlas-edge: ${isDarkTheme ? '#485565' : '#bdc8d5'};
            --atlas-line: ${isDarkTheme ? '#35414f' : '#dce3eb'};
            --atlas-text: ${isDarkTheme ? '#edf3fa' : '#1e2a3a'};
            --atlas-muted: ${isDarkTheme ? '#9aaabd' : '#718094'};
            --atlas-accent: ${isDarkTheme ? '#91bfff' : '#3476bf'};
            --atlas-accent-soft: ${isDarkTheme ? '#91bfff17' : '#e7f0fc'};
            --atlas-brand: ${isDarkTheme ? '#cbd5e1' : '#4b5563'};
            --atlas-map: ${isDarkTheme ? '#101720' : '#ffffff'};
            --atlas-map-grid: ${isDarkTheme ? '#2c3948' : '#e8edf2'};
            --atlas-map-line: ${isDarkTheme ? '#769aca' : '#6f97c3'};
            --atlas-map-node: ${isDarkTheme ? '#7f92a8' : '#93a4b7'};
            --atlas-shadow: ${isDarkTheme ? '0 16px 42px #0007, inset 0 1px #ffffff0a' : '0 13px 30px #26344c1a, inset 0 1px #ffffff'};
            --panel-surface: var(--atlas-surface);
            --panel-shell: var(--atlas-shell);
            --panel-edge: var(--atlas-edge);
            --panel-line: var(--atlas-line);
            --panel-text: var(--atlas-text);
            --panel-muted: var(--atlas-muted);
            --panel-accent: var(--atlas-accent);
            --panel-accent-soft: var(--atlas-accent-soft);
            --panel-brand: var(--atlas-brand);
            --panel-shadow: var(--atlas-shadow);
        }
        :host {
            all: initial;
            position: fixed;
            display: block;
            width: ${panelWidth}px;
            --panel-surface: ${isDarkTheme ? '#262a24' : '#f5f6f1'};
            --panel-shell: ${isDarkTheme ? '#343930' : '#d9ded7'};
            --panel-edge: ${isDarkTheme ? '#4b5047' : '#a2afa3'};
            --panel-line: ${isDarkTheme ? '#3b4036' : '#c9d1c6'};
            --panel-text: ${isDarkTheme ? '#edf0e6' : '#2b332b'};
            --panel-muted: ${isDarkTheme ? '#a5ad9a' : '#727b6d'};
            --panel-accent: ${isDarkTheme ? '#c3de9b' : '#6e8151'};
            --panel-accent-soft: ${isDarkTheme ? '#c3de9b12' : '#e2ead8'};
            --panel-brand: ${isDarkTheme ? '#cbd5e1' : '#4b5563'};
            --panel-shadow: ${isDarkTheme ? '0 20px 50px #0005, inset 0 1px #777c6840' : '0 20px 50px #27302229, inset 0 1px #ffffff90'};
            z-index: 2147483647;
            ${getPositionCSS()}
            font-family: ${uiFont};
            -webkit-font-smoothing: antialiased;
            -moz-osx-font-smoothing: grayscale;
            text-size-adjust: 100%;
        }
        #cdn-info-panel-enhanced {
            all: unset;
            position: relative;
            box-sizing: border-box;
            width: ${panelWidth}px;
            padding: 5px;
            border: 1px solid var(--panel-edge);
            border-radius: 29px;
            background: linear-gradient(135deg, ${isDarkTheme ? '#555b5050' : '#ffffff70'}, var(--panel-shell));
            box-shadow: var(--panel-shadow);
            color: var(--panel-text);
            user-select: none;
            display: flex;
            flex-direction: column;
            line-height: 1.4;
            font-size: 14px;
            font-style: normal;
            font-weight: normal;
            text-align: ${isRTLLanguage() ? 'right' : 'left'};
            text-decoration: none;
            text-transform: none;
            direction: ${isRTLLanguage() ? 'rtl' : 'ltr'};
        }
        #cdn-info-panel-enhanced * { box-sizing: border-box; letter-spacing: normal; }
        .panel-surface {
            border: 1px solid var(--panel-line);
            border-radius: 24px;
            background: var(--panel-surface);
            overflow: hidden;
        }
        #cdn-info-panel-enhanced.collapsed {
            display: flex;
        }
        #cdn-info-panel-enhanced.collapsed .status-tag { display: flex; }
        #cdn-info-panel-enhanced.collapsed .panel-surface { display: none; }
        #cdn-info-panel-enhanced.settings-open { min-height: ${isMobile ? 470 : 0}px; }
        .panel-hero {
            position: relative;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            min-height: ${isMobile ? 146 : 154}px;
            padding: ${isMobile ? 68 : 56}px 24px ${isMobile ? 18 : 20}px;
            background: radial-gradient(ellipse at 50% 100%, ${isDarkTheme ? '#c3de9b17' : '#adc78625'}, transparent 70%);
        }
        .provider-brand {
            display: flex;
            align-items: center;
            justify-content: center;
            width: 142px;
            height: ${isMobile ? 50 : 61}px;
            margin-bottom: 12px;
            color: var(--panel-brand);
        }
        .provider-brand svg { display: block; width: 100%; height: 100%; overflow: visible; }
        .provider-monogram {
            display: flex;
            align-items: center;
            justify-content: center;
            width: ${isMobile ? 56 : 68}px;
            height: ${isMobile ? 56 : 68}px;
            border: 1px solid var(--panel-edge);
            border-radius: 50%;
            color: var(--panel-accent);
            font-family: ${uiFont};
            font-size: ${isMobile ? 25 : 30}px;
            font-weight: 400;
            letter-spacing: -2px !important;
            line-height: 1;
            padding-right: 3px;
            box-shadow: 0 0 0 5px var(--panel-accent-soft), inset 0 0 20px var(--panel-accent-soft);
            white-space: nowrap;
        }
        .provider-name {
            display: block;
            max-width: 100%;
            color: var(--panel-text);
            font-family: ${uiFont};
            font-size: 16px;
            font-weight: 500;
            line-height: 1.35;
            text-align: center;
            overflow-wrap: anywhere;
        }
        .provider-caption {
            margin-top: 5px;
            color: var(--panel-muted);
            font-size: 10px;
            letter-spacing: 0.8px !important;
            line-height: 1.4;
        }
        .icon-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 ${controlSize}px;
            width: ${controlSize}px;
            height: ${controlSize}px;
            padding: 0;
            border: 0;
            border-radius: 8px;
            background: transparent;
            color: var(--panel-muted);
            font: inherit;
            cursor: pointer;
            -webkit-appearance: none;
            appearance: none;
        }
        .icon-btn:hover { background: var(--panel-accent-soft); color: var(--panel-text); }
        .icon-btn svg { width: 16px; height: 16px; flex-shrink: 0; }
        .minimize-btn {
            position: absolute;
            top: 8px;
            ${isRTLLanguage() ? 'right' : 'left'}: 8px;
        }
        .settings-popover {
            position: absolute;
            inset: 5px;
            z-index: 5;
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 18px;
            border: 1px solid var(--panel-edge);
            border-radius: 24px;
            background: var(--panel-surface);
            color: var(--panel-text);
            box-shadow: 0 18px 38px #0003, inset 0 1px #ffffff20;
            overflow: auto;
        }
        .settings-popover[hidden],
        #cdn-info-panel-enhanced.collapsed .settings-popover { display: none; }
        .settings-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            min-height: ${controlSize}px;
        }
        .settings-title {
            color: var(--panel-muted);
            font-size: 10px;
            letter-spacing: 1.2px !important;
        }
        .settings-section { display: flex; flex-direction: column; gap: 6px; }
        .settings-label {
            color: var(--panel-muted);
            font-size: 10px;
            letter-spacing: 0.8px !important;
            text-transform: uppercase;
        }
        .settings-hint { color: var(--panel-muted); font-size: 10px; line-height: 1.45; }
        .settings-theme-options {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 4px;
        }
        .settings-theme-btn {
            min-width: 0;
            min-height: ${controlSize}px;
            padding: 0 4px;
            border: 1px solid var(--panel-line);
            border-radius: 8px;
            background: transparent;
            color: var(--panel-muted);
            font: inherit;
            font-size: 10px;
            cursor: pointer;
        }
        .settings-theme-btn[aria-pressed="true"] {
            border-color: var(--panel-accent);
            background: var(--panel-accent-soft);
            color: var(--panel-text);
        }
        .settings-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
        }
        .settings-switch {
            position: relative;
            flex: 0 0 40px;
            width: 40px;
            height: 24px;
            padding: 0;
            border: 1px solid var(--panel-edge);
            border-radius: 999px;
            background: var(--panel-shell);
            cursor: pointer;
        }
        .settings-switch::after {
            content: '';
            position: absolute;
            top: 2px;
            left: 2px;
            width: 18px;
            height: 18px;
            border-radius: 50%;
            background: var(--panel-muted);
            transition: left 160ms ease, background 160ms ease;
        }
        .settings-switch[aria-checked="true"] {
            border-color: var(--panel-accent);
            background: var(--panel-accent-soft);
        }
        .settings-switch[aria-checked="true"]::after {
            left: 18px;
            background: var(--panel-accent);
        }
        .settings-action {
            width: 100%;
            min-height: ${controlSize}px;
            padding: 0 10px;
            border: 1px solid var(--panel-line);
            border-radius: 8px;
            background: transparent;
            color: var(--panel-text);
            font: inherit;
            font-size: 11px;
            text-align: ${isRTLLanguage() ? 'right' : 'left'};
            cursor: pointer;
        }
        .settings-action:hover {
            border-color: var(--panel-accent);
            background: var(--panel-accent-soft);
        }
        .settings-action.danger { color: ${redColor}; }
        .settings-feedback {
            min-height: 14px;
            color: var(--panel-accent);
            font-size: 10px;
            line-height: 1.4;
        }
        .hero-actions {
            position: absolute;
            top: 8px;
            ${isRTLLanguage() ? 'left' : 'right'}: 8px;
            display: flex;
            gap: 2px;
        }
        .info-lines-container {
            display: grid;
            grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.15fr) minmax(0, 0.95fr);
            border-top: 1px solid var(--panel-line);
            border-bottom: 1px solid var(--panel-line);
        }
        .origin-note {
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 13px 16px;
            border-top: 1px solid var(--panel-line);
            border-bottom: 1px solid var(--panel-line);
        }
        .origin-title {
            color: var(--panel-accent);
            font-size: 10px;
            letter-spacing: 0.9px !important;
        }
        .origin-copy { color: var(--panel-muted); font-size: 11px; line-height: 1.45; }
        .info-line { min-width: 0; padding: 12px 15px; }
        .info-line + .info-line { ${isRTLLanguage() ? 'border-right' : 'border-left'}: 1px solid var(--panel-line); }
        .info-label {
            display: block;
            margin-bottom: 5px;
            color: var(--panel-muted);
            font-size: 10px;
            font-weight: 400;
            text-transform: uppercase;
            letter-spacing: 1px !important;
        }
        .info-value {
            display: block;
            font-family: ${monoFont};
            font-size: 12px;
            font-weight: 500;
            color: var(--panel-text);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .info-value.provider-name {
            font-family: ${uiFont};
            font-size: 16px;
            text-align: center;
            white-space: normal;
            overflow: visible;
            overflow-wrap: anywhere;
        }
        .cache-HIT { color: ${greenColor} !important; }
        .cache-MISS { color: ${redColor} !important; }
        .cache-BYPASS, .cache-DYNAMIC { color: ${blueColor} !important; }
        .server-line {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 12px;
            min-height: 38px;
            padding: 8px 16px;
            color: var(--panel-muted);
            font-size: 11px;
        }
        .server-line .info-label,
        .detail-line .info-label {
            margin-bottom: 0;
            line-height: 1.35;
            white-space: nowrap;
        }
        .server-line .info-value {
            max-width: 70%;
            font-size: 11px;
            line-height: 1.35;
            text-align: ${isRTLLanguage() ? 'left' : 'right'};
        }
        .detail-lines {
            display: flex;
            flex-direction: column;
            gap: 5px;
            margin: 0 16px;
            padding: 9px 0 11px;
            border-top: 1px solid var(--panel-line);
        }
        .detail-line {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 12px;
            min-width: 0;
            color: var(--panel-muted);
            font-size: 10px;
        }
        .detail-line .info-value {
            max-width: 72%;
            font-size: 10px;
            line-height: 1.35;
            text-align: ${isRTLLanguage() ? 'left' : 'right'};
        }
        .panel-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            min-height: 42px;
            padding: 4px 9px 6px 16px;
        }
        .footer-caption { color: var(--panel-muted); font-size: 9px; letter-spacing: 0.7px !important; white-space: nowrap; }
        .footer-actions { display: flex; align-items: center; gap: 1px; }
        .expand-btn { gap: 5px; width: auto; padding: 0 6px; font-size: 11px; font-family: ${uiFont}; }
        .expand-btn svg { width: 14px; height: 14px; transition: transform 180ms ease; }
        #cdn-info-panel-enhanced.details-hidden .expand-btn svg { transform: rotate(180deg); }
        #cdn-info-panel-enhanced.details-hidden .server-line,
        #cdn-info-panel-enhanced.details-hidden .detail-lines,
        #cdn-info-panel-enhanced.details-hidden .dns-status { display: none; }
        .dns-status {
            display: flex;
            align-items: center;
            gap: 10px;
            min-width: 0;
            margin: 0 16px;
            padding: 9px 0;
            border-top: 1px solid var(--panel-line);
            font-family: ${monoFont};
            font-size: 10px;
            color: var(--panel-muted);
        }
        .dns-label { white-space: nowrap; flex-shrink: 0; font-family: ${uiFont}; font-size: 10px; letter-spacing: 0.5px !important; }
        .dns-value { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--panel-text); }
        .status-tag:focus-visible, .icon-btn:focus-visible,
        .settings-theme-btn:focus-visible, .settings-switch:focus-visible,
        .settings-action:focus-visible { outline: 2px solid var(--panel-accent); outline-offset: 2px; }
        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after { animation-duration: 0.001ms !important; animation-iteration-count: 1 !important; transition-duration: 0.001ms !important; }
        }
        `;
    }

    function getAtlasPanelCSS() {
        const isDarkTheme = getEffectiveTheme() === 'dark';
        const isMobile = isMobileDevice();
        const greenColor = isDarkTheme ? '#7ce2b0' : '#087f5b';
        const redColor = isDarkTheme ? '#ff9b94' : '#c74640';
        const blueColor = isDarkTheme ? '#91c4ff' : '#3476bf';
        const neutralColor = isDarkTheme ? '#a8b3c0' : '#77827d';
        const greenSoft = isDarkTheme ? '#7ce2b017' : '#e3f3eb';
        const redSoft = isDarkTheme ? '#ff9b9417' : '#ffebe8';
        const blueSoft = isDarkTheme ? '#91c4ff17' : '#e7f0fc';
        const neutralSoft = isDarkTheme ? '#a8b3c017' : '#e9edef';
        const collapsedWidth = 130;
        const collapsedHeight = isMobile ? 48 : 46;
        const panelWidth = isMobile ? 278 : 302;
        const controlSize = isMobile ? 44 : 32;
        const gutter = 10;
        return `
        :host { width: ${panelWidth}px; --panel-surface: var(--atlas-surface); --panel-shell: var(--atlas-shell); --panel-edge: var(--atlas-edge); --panel-line: var(--atlas-line); --panel-text: var(--atlas-text); --panel-muted: var(--atlas-muted); --panel-accent: var(--atlas-accent); --panel-accent-soft: var(--atlas-accent-soft); --panel-brand: var(--atlas-brand); --panel-shadow: var(--atlas-shadow); }
        :host { --panel-status: ${greenColor}; --panel-status-soft: ${greenSoft}; }
        :host(.cdn-panel-collapsed) { width: ${collapsedWidth}px; height: ${collapsedHeight}px; }
        #cdn-info-panel-enhanced {
            width: ${panelWidth}px;
            padding: 1px;
            border: 1px solid var(--atlas-edge);
            border-radius: 16px;
            background: var(--atlas-shell);
        }
        .panel-surface { border: 1px solid var(--atlas-line); border-radius: 13px; background: var(--atlas-surface); }
        .status-tag {
            display: none;
            position: relative;
            align-items: center;
            justify-content: flex-start;
            gap: 9px;
            width: ${collapsedWidth}px;
            height: ${collapsedHeight}px;
            margin: 0;
            padding: 0 10px;
            border: 1px solid var(--atlas-edge);
            border-radius: 13px;
            background: var(--atlas-surface);
            color: var(--atlas-text);
            box-shadow: var(--atlas-shadow);
            text-align: left;
            overflow: hidden;
            cursor: grab;
            -webkit-tap-highlight-color: transparent;
            touch-action: none;
            transition: transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 180ms ease;
        }
        .status-tag:hover { border-color: var(--atlas-accent); transform: translateY(-1px); }
        .status-tag:active { cursor: grabbing; transform: scale(0.985); }
        .status-tag[data-cache="MISS"] { --panel-status: ${redColor}; --panel-status-soft: ${redSoft}; }
        .status-tag[data-cache="BYPASS"], .status-tag[data-cache="DYNAMIC"] { --panel-status: ${blueColor}; --panel-status-soft: ${blueSoft}; }
        .status-tag[data-cache="N/A"] { --panel-status: ${neutralColor}; --panel-status-soft: ${neutralSoft}; }
        .tag-brand {
            display: flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 32px;
            width: 32px;
            height: 24px;
            color: var(--atlas-brand);
        }
        .tag-brand svg { display: block; width: 100%; height: 100%; overflow: visible; }
        .tag-readout { min-width: 0; }
        .tag-cache { display: block; color: var(--panel-status); font-size: 11px; font-weight: 700; line-height: 1.15; }
        .tag-metrics { display: block; margin-top: 4px; color: var(--atlas-muted); font-size: 8px; line-height: 1.15; white-space: nowrap; }
        #cdn-info-panel-enhanced.collapsed { width: ${collapsedWidth}px; height: ${collapsedHeight}px; padding: 0; border: 0; border-radius: 13px; background: transparent; box-shadow: none; overflow: visible; }
        #cdn-info-panel-enhanced.collapsed .status-tag { display: flex; }
        #cdn-info-panel-enhanced.collapsed .panel-surface { display: none; }
        #cdn-info-panel-enhanced.settings-open { min-height: ${isMobile ? 500 : 380}px; }
        .panel-hero {
            position: relative;
            display: flex;
            flex-direction: row;
            align-items: center;
            justify-content: flex-start;
            gap: 8px;
            min-height: ${isMobile ? 48 : 50}px;
            padding: 8px ${gutter}px;
            border-bottom: 1px solid var(--atlas-line);
            background: transparent;
        }
        .provider-heading { display: flex; flex: 1 1 auto; align-items: center; gap: 8px; min-width: 0; overflow: hidden; }
        .provider-brand { display: flex; align-items: center; justify-content: center; flex: 0 0 28px; width: 28px; height: 22px; margin: 0; color: var(--atlas-brand); }
        .provider-brand svg { display: block; width: 100%; height: 100%; overflow: visible; }
        .provider-monogram { display: flex; align-items: center; justify-content: center; width: 30px; height: 26px; padding: 0; border: 1px solid var(--atlas-line); border-radius: 6px; background: var(--atlas-accent-soft); color: var(--atlas-accent); font-size: 11px; font-weight: 650; letter-spacing: 0 !important; line-height: 1; box-shadow: none; white-space: nowrap; }
        .status-tag .tag-brand .provider-monogram { width: 100%; height: 24px; padding: 0; border: 0; border-radius: 0; background: transparent; font-size: 11px; font-weight: 650; letter-spacing: 0 !important; line-height: 24px; text-shadow: none; }
        .info-value.provider-name { flex: 1 1 auto; min-width: 0; color: var(--atlas-text); font-size: ${isMobile ? 13 : 14}px; font-weight: 600; line-height: 20px; text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .provider-caption { display: none; }
        .minimize-btn { position: static; }
        .hero-actions { position: static; display: flex; flex: 0 0 auto; align-items: center; gap: 1px; margin-inline-start: auto; }
        .hero-actions .icon-btn { flex: 0 0 ${isMobile ? 32 : 30}px; width: ${isMobile ? 32 : 30}px; height: ${isMobile ? 32 : 30}px; }
        .icon-btn { flex-basis: ${controlSize}px; width: ${controlSize}px; height: ${controlSize}px; }
        .edge-map {
            position: relative;
            height: ${isMobile ? 112 : 122}px;
            margin: 14px ${gutter}px;
            border: 1px solid var(--atlas-line);
            border-radius: 9px;
            background-color: var(--atlas-map);
            background-image: linear-gradient(var(--atlas-map-grid) 1px, transparent 1px), linear-gradient(90deg, var(--atlas-map-grid) 1px, transparent 1px);
            background-size: 18px 18px;
            overflow: hidden;
        }
        .edge-route { display: block; width: 100%; height: 100%; }
        .edge-route-line { fill: none; stroke: var(--atlas-map-line); stroke-width: 1.5; stroke-dasharray: 3 3; }
        .edge-route-origin { fill: var(--atlas-map); stroke: var(--atlas-map-node); stroke-width: 1.5; }
        .edge-route-node { fill: var(--panel-status); }
        .edge-route-cross { fill: none; stroke: var(--atlas-map); stroke-width: 1; }
        .edge-map-label { position: absolute; left: 12px; bottom: 10px; color: var(--atlas-muted); font-family: "SFMono-Regular", Menlo, monospace; font-size: 7px; letter-spacing: 0.9px !important; }
        .edge-map-code { position: absolute; top: 10px; right: 11px; max-width: 65%; color: var(--panel-status); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .atlas-summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 ${gutter}px 14px; }
        .latency-readout { min-width: 0; }
        .latency-readout .latency-value { overflow: visible; color: var(--atlas-text); font-size: 28px; font-weight: 450; letter-spacing: -1.5px !important; line-height: 1.1; }
        .latency-caption { display: block; margin-top: 5px; color: var(--atlas-muted); font-size: 8px; }
        .cache-badge { flex-shrink: 0; max-width: 52%; padding: 5px 8px; border-radius: 4px; background: var(--panel-status-soft); color: var(--panel-status); font-size: 10px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        #cdn-info-panel-enhanced[data-cache="MISS"] { --panel-status: ${redColor}; --panel-status-soft: ${redSoft}; }
        #cdn-info-panel-enhanced[data-cache="BYPASS"], #cdn-info-panel-enhanced[data-cache="DYNAMIC"] { --panel-status: ${blueColor}; --panel-status-soft: ${blueSoft}; }
        #cdn-info-panel-enhanced[data-cache="N/A"] { --panel-status: ${neutralColor}; --panel-status-soft: ${neutralSoft}; }
        .origin-note { margin: 14px 0 0; border: 0; padding: 0 ${gutter}px; }
        .origin-title { color: var(--atlas-muted); }
        .server-line { padding: 9px ${gutter}px; border-top: 1px solid var(--atlas-line); }
        .atlas-summary + .server-line { border-top: 0; }
        .server-line .info-label, .detail-line .info-label { font-size: 10px; letter-spacing: 0.7px !important; }
        .server-line .info-value, .detail-line .info-value { font-size: 10px; }
        .detail-lines { margin: 0 ${gutter}px; padding: 9px 0 11px; }
        .panel-footer { padding: 4px ${gutter}px 6px; border-top: 1px solid var(--atlas-line); }
        #cdn-info-panel-enhanced.details-hidden .edge-map { display: none; }
        #cdn-info-panel-enhanced.details-hidden .atlas-summary { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--atlas-line); }
        .settings-popover { inset: 1px; border-radius: 13px; }
        .status-tag:focus-visible { outline-color: var(--atlas-accent); }
        `;
    }

    function getPositionCSS() {
        if (config.settings.customAnchor) {
            const { right, bottom } = config.settings.customAnchor;
            if (Number.isFinite(right) && Number.isFinite(bottom)) {
                return `right: ${right}px; bottom: ${bottom}px;`;
            }
        }
        if (config.settings.customPosition) {
            const { left, top } = config.settings.customPosition;
            if (Number.isFinite(left) && Number.isFinite(top)) {
                return `left: ${left}px; top: ${top}px;`;
            }
        }
        switch (config.settings.panelPosition) {
            case 'top-left':
                return 'top: 20px; left: 20px;';
            case 'top-right':
                return 'top: 20px; right: 20px;';
            case 'bottom-left':
                return 'bottom: 20px; left: 20px;';
            case 'bottom-right':
            default:
                return `bottom: ${config.initialPosition.bottom}; right: ${config.initialPosition.right};`;
        }
    }

    function syncThemeButton(host) {
        if (!host || !host.shadowRoot) return;
        const themeButton = host.shadowRoot.querySelector('.theme-btn');
        if (!themeButton) return;
        const isDark = getEffectiveTheme() === 'dark';
        const isAuto = config.settings.theme === 'auto';
        themeButton.innerHTML = isDark
            ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>'
            : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';
        const label = isAuto
            ? `Theme: Auto (${isDark ? 'Dark' : 'Light'})`
            : `Theme: ${isDark ? 'Dark' : 'Light'}`;
        themeButton.title = label;
        themeButton.setAttribute('aria-label', label);
    }

    function syncSettingsControls(host) {
        if (!host || !host.shadowRoot) return;
        const theme = ['auto', 'light', 'dark'].includes(config.settings.theme)
            ? config.settings.theme
            : 'auto';
        host.shadowRoot.querySelectorAll('.settings-theme-btn').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.themeValue === theme));
        });
        const dnsToggle = host.shadowRoot.querySelector('.settings-dns-toggle');
        if (dnsToggle) {
            dnsToggle.setAttribute('aria-checked', String(config.settings.dnsLookup !== false));
        }
    }

    function refreshPanelTheme(host) {
        if (!host || !host.shadowRoot) return;
        const styleEl = host.shadowRoot.querySelector('style');
        if (styleEl) styleEl.textContent = getPanelCSS() + getAtlasPanelCSS();
        syncThemeButton(host);
        syncSettingsControls(host);
    }

    async function copyTextToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.setAttribute('readonly', '');
            textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
            document.body.appendChild(textarea);
            textarea.select();
            const copied = document.execCommand('copy');
            textarea.remove();
            return copied;
        }
    }

    function createDisplayPanel(info) {
        if (!info || document.getElementById('cdn-info-host-enhanced')) return;
        const host = document.createElement('div');
        host.id = 'cdn-info-host-enhanced';
        document.body.appendChild(host);
        const shadowRoot = host.attachShadow({ mode: 'open' });
        const styleEl = document.createElement('style');
        styleEl.textContent = getPanelCSS() + getAtlasPanelCSS();
        shadowRoot.appendChild(styleEl);
        const panel = document.createElement('div');
        panel.id = 'cdn-info-panel-enhanced';

        const cacheStatus = String(info.cache || 'N/A').toUpperCase();
        const cacheClass = 'cache-' + cacheStatus.split(' ')[0];
        const cacheKey = cacheStatus.split(' ')[0];
        const pop = info.pop && info.pop !== 'N/A' ? String(info.pop) : '—';
        const server = info.server && info.server !== 'N/A' ? String(info.server) : '—';
        const latency = info.latency?.value || '—';
        const latencyDescription = info.latency
            ? `${info.latency.method} HTTP time to first byte: ${info.latency.ttfbMs} ms. Includes server processing, not ICMP ping.${info.latency.networkMs !== null ? ` Browser network timing: ${info.latency.networkMs} ms.` : ''}`
            : 'HTTP time to first byte is unavailable.';
        const protocol = formatProtocol(info.latency?.protocol);
        let connectionState = 'CONNECT N/A';
        if (info.latency?.reused === true) connectionState = 'REUSED';
        if (info.latency?.reused === false) connectionState = 'NEW CONNECTION';
        const connectDescription = getConnectDescription(info.latency);
        const popTitle =
            info.popKind === 'node-code'
                ? `${pop} — provider-reported edge node code; not a verified city.`
                : pop;
        const providerRole = getProviderRole(info.provider, info.server);
        const isOriginResponse = providerRole === 'WEB SERVER' && cacheStatus === 'N/A';
        const cachePopMarkup = isOriginResponse
            ? `
                <div class="origin-note">
                    <span class="origin-title">ORIGIN RESPONSE</span>
                    <span class="origin-copy">No CDN cache headers were returned. This response appears to come directly from the web server.</span>
                </div>
            `
            : `
                <div class="edge-map">
                    <svg class="edge-route" viewBox="0 0 268 122" fill="none" aria-hidden="true"><path class="edge-route-line" d="M52 75C97 23 151 27 216 49"/><circle class="edge-route-origin" cx="52" cy="75" r="5"/><circle class="edge-route-node" cx="216" cy="49" r="5"/><path class="edge-route-cross" d="M216 41v16M208 49h16"/></svg>
                    <span class="edge-map-label">YOUR CONNECTION</span><span class="info-value pop-value edge-map-code" title="${escapeHtml(popTitle)}">${escapeHtml(pop)}</span>
                </div>
                <div class="atlas-summary">
                    <div class="latency-readout"><span class="info-value latency-value" title="${escapeHtml(latencyDescription)}">${escapeHtml(latency)}</span><small class="latency-caption">TIME TO FIRST BYTE</small></div>
                    <span class="info-value cache-value cache-badge ${cacheClass}" title="${escapeHtml(cacheStatus)}">${escapeHtml(cacheStatus)}</span>
                </div>
            `;

        panel.innerHTML = `
            <button class="status-tag" data-cache="${escapeHtml(cacheKey)}" title="Cache ${escapeHtml(cacheStatus)} — expand network details" aria-label="Cache ${escapeHtml(cacheStatus)}. Expand network details" aria-expanded="false"></button>
            <div class="panel-surface">
                <div class="panel-hero">
                    <div class="provider-heading"><div class="provider-brand"></div><span class="info-value provider-name" title="${escapeHtml(info.provider)}">${escapeHtml(info.provider)}</span><span class="provider-caption">${escapeHtml(providerRole)}</span></div>
                    <div class="hero-actions">
                        <button class="icon-btn minimize-btn" type="button" title="Collapse to brand status tag" aria-label="Collapse to brand status tag"></button>
                        <button class="icon-btn settings-btn" type="button" title="Settings" aria-label="Settings" aria-haspopup="dialog" aria-expanded="false" aria-controls="cdn-panel-settings"></button>
                        <button class="icon-btn theme-btn" type="button" title="Toggle light / dark theme" aria-label="Toggle light / dark theme"></button>
                        <button class="icon-btn close-btn" type="button" title="Close" aria-label="Close"></button>
                    </div>
                </div>
                ${cachePopMarkup}
                <div class="server-line">
                    <span class="info-label">Server</span>
                    <span class="info-value server-value" title="${escapeHtml(server)}">${escapeHtml(server)}</span>
                </div>
                <div class="detail-lines">
                    <div class="detail-line">
                        <span class="info-label">Protocol</span>
                        <span class="info-value" title="Negotiated HTTP protocol for this probe">${escapeHtml(protocol || '—')}</span>
                    </div>
                    <div class="detail-line">
                        <span class="info-label">Connect</span>
                        <span class="info-value" title="${escapeHtml(connectDescription)}">${escapeHtml(info.latency?.reused === true ? 'reused' : info.latency?.connectMs !== null ? `${info.latency.connectMs} ms` : '—')}</span>
                    </div>
                </div>
                <div class="panel-footer">
                    <span class="footer-caption">${escapeHtml(protocol || 'HTTP')} · ${escapeHtml(connectionState)}</span>
                    <div class="footer-actions">
                        <button class="icon-btn drag-btn" title="Drag to move" aria-label="Drag to move"></button>
                        <button class="icon-btn expand-btn" title="Hide details" aria-label="Hide details" aria-expanded="true"></button>
                    </div>
                </div>
            </div>
            <div class="settings-popover" id="cdn-panel-settings" role="dialog" aria-modal="true" aria-labelledby="cdn-settings-title" hidden>
                <div class="settings-head">
                    <span class="settings-title" id="cdn-settings-title">PANEL SETTINGS</span>
                    <button class="icon-btn settings-close-btn" title="Close settings" aria-label="Close settings"></button>
                </div>
                <div class="settings-section">
                    <span class="settings-label">Theme</span>
                    <div class="settings-theme-options" role="group" aria-label="Theme">
                        <button class="settings-theme-btn" type="button" data-theme-value="auto" aria-pressed="false">Auto</button>
                        <button class="settings-theme-btn" type="button" data-theme-value="light" aria-pressed="false">Light</button>
                        <button class="settings-theme-btn" type="button" data-theme-value="dark" aria-pressed="false">Dark</button>
                    </div>
                    <span class="settings-hint">Auto follows the page theme, then your system preference.</span>
                </div>
                <div class="settings-section">
                    <div class="settings-row">
                        <span class="settings-label">DNS lookup</span>
                        <button class="settings-switch settings-dns-toggle" type="button" role="switch" aria-checked="true" aria-label="DNS lookup"></button>
                    </div>
                    <span class="settings-hint">Sends this hostname to Google or AliDNS DoH for CNAME detection.</span>
                </div>
                <div class="settings-section">
                    <button class="settings-action danger settings-hide-site" type="button">Hide on this site</button>
                    <button class="settings-action settings-reset-position" type="button">Reset position</button>
                    <button class="settings-action settings-copy-details" type="button">Copy details</button>
                </div>
                <div class="settings-feedback" role="status" aria-live="polite"></div>
            </div>
        `;
        panel.dataset.cache = cacheKey;
        shadowRoot.appendChild(panel);
        updateProviderBadge(host, info.provider);

        const closeIcon =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
        shadowRoot.querySelector('.minimize-btn').innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';
        shadowRoot.querySelector('.settings-btn').innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>';
        shadowRoot.querySelector('.close-btn').innerHTML = closeIcon;
        shadowRoot.querySelector('.settings-close-btn').innerHTML = closeIcon;
        shadowRoot.querySelector('.drag-btn').innerHTML =
            '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="8" cy="6" r="1.3"/><circle cx="16" cy="6" r="1.3"/><circle cx="8" cy="12" r="1.3"/><circle cx="16" cy="12" r="1.3"/><circle cx="8" cy="18" r="1.3"/><circle cx="16" cy="18" r="1.3"/></svg>';

        const settingsButton = shadowRoot.querySelector('.settings-btn');
        const panelSurface = shadowRoot.querySelector('.panel-surface');
        const settingsPopover = shadowRoot.querySelector('.settings-popover');
        const settingsFeedback = shadowRoot.querySelector('.settings-feedback');
        const dnsToggle = shadowRoot.querySelector('.settings-dns-toggle');
        let feedbackTimer;

        function setSettingsFeedback(message) {
            clearTimeout(feedbackTimer);
            settingsFeedback.textContent = message;
            if (message) {
                feedbackTimer = setTimeout(() => {
                    if (settingsFeedback.textContent === message) settingsFeedback.textContent = '';
                }, 3500);
            }
        }

        function setSettingsOpen(open, restoreFocus = true) {
            settingsPopover.hidden = !open;
            settingsButton.setAttribute('aria-expanded', String(open));
            panel.classList.toggle('settings-open', open);
            panelSurface.toggleAttribute('inert', open);
            requestAnimationFrame(() => constrainPanelPosition(host));
            if (!open) {
                setSettingsFeedback('');
                if (restoreFocus) settingsButton.focus();
                return;
            }
            syncSettingsControls(host);
            const selectedTheme = settingsPopover.querySelector(
                '.settings-theme-btn[aria-pressed="true"]'
            );
            requestAnimationFrame(() => {
                (selectedTheme || settingsPopover.querySelector('.settings-close-btn')).focus();
            });
        }

        function removeDnsStatus() {
            shadowRoot.querySelector('.dns-status')?.remove();
        }

        function runDnsLookup(announce = false) {
            if (!config.settings.dnsLookup) return;
            const dnsDomain = window.location.hostname;
            checkDNS(dnsDomain)
                .then((dnsResult) => {
                    if (!config.settings.dnsLookup) return;
                    updatePanelWithDNS(dnsResult, info, host, dnsDomain);
                    if (announce) {
                        setSettingsFeedback(
                            dnsResult
                                ? 'DNS lookup complete.'
                                : 'DNS lookup complete; no CNAME found.'
                        );
                    }
                })
                .catch(() => {
                    if (announce) setSettingsFeedback('DNS lookup failed.');
                });
        }

        syncThemeButton(host);
        syncSettingsControls(host);
        setPanelDetailsHidden(panel, false);

        shadowRoot.querySelector('.minimize-btn').addEventListener('click', (event) => {
            event.stopPropagation();
            setSettingsOpen(false, false);
            setPanelCollapsed(host, panel, true);
        });
        shadowRoot.querySelector('.close-btn').addEventListener('click', (event) => {
            event.stopPropagation();
            host.remove();
        });
        settingsButton.addEventListener('click', (event) => {
            event.stopPropagation();
            setSettingsOpen(settingsPopover.hidden);
        });
        shadowRoot
            .querySelector('.settings-close-btn')
            .addEventListener('click', () => setSettingsOpen(false));
        shadowRoot.querySelector('.theme-btn').addEventListener('click', (event) => {
            event.stopPropagation();
            config.settings.theme = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
            saveUserSettings();
            refreshPanelTheme(host);
            requestAnimationFrame(() => constrainPanelPosition(host));
        });
        settingsPopover.querySelectorAll('.settings-theme-btn').forEach((button) => {
            button.addEventListener('click', () => {
                const nextTheme = button.dataset.themeValue;
                if (!['auto', 'light', 'dark'].includes(nextTheme)) return;
                config.settings.theme = nextTheme;
                saveUserSettings();
                refreshPanelTheme(host);
                setSettingsFeedback(`Theme set to ${button.textContent.trim()}.`);
                requestAnimationFrame(() => constrainPanelPosition(host));
            });
        });
        dnsToggle.addEventListener('click', () => {
            const enabled = !config.settings.dnsLookup;
            config.settings.dnsLookup = enabled;
            saveUserSettings();
            syncSettingsControls(host);
            if (!enabled) {
                removeDnsStatus();
                const providerName = shadowRoot.querySelector('.provider-name');
                providerName.textContent = info.provider;
                providerName.title = info.provider;
                updateProviderBadge(host, info.provider);
                updateProviderCaption(host, info.provider, info.server);
                setSettingsFeedback('DNS lookup disabled; header detection restored.');
                return;
            }
            setSettingsFeedback('DNS lookup enabled.');
            runDnsLookup(true);
        });
        shadowRoot.querySelector('.settings-hide-site').addEventListener('click', () => {
            const hostname = window.location.hostname.toLowerCase();
            const disabledSites = Array.isArray(config.settings.disabledSites)
                ? config.settings.disabledSites
                : [];
            if (!disabledSites.includes(hostname)) disabledSites.push(hostname);
            config.settings.disabledSites = disabledSites;
            saveUserSettings();
            host.remove();
        });
        shadowRoot.querySelector('.settings-reset-position').addEventListener('click', () => {
            config.settings.panelPosition = 'bottom-right';
            delete config.settings.customAnchor;
            delete config.settings.customPosition;
            applyPanelAnchor(host, { right: 20, bottom: 20 });
            saveUserSettings();
            setSettingsFeedback('Panel position reset to the bottom-right.');
            requestAnimationFrame(() => constrainPanelPosition(host));
        });
        shadowRoot.querySelector('.settings-copy-details').addEventListener('click', async () => {
            const readValue = (selector) => {
                const text = shadowRoot.querySelector(selector)?.textContent?.trim() || '';
                return text && text !== '—' ? text : null;
            };
            const cacheValue = readValue('.cache-value') || info.cache;
            const details = {
                url: window.location.href,
                provider: readValue('.provider-name') || info.provider,
                role: readValue('.provider-caption'),
                cache: cacheValue,
                pop: readValue('.pop-value') || info.pop,
                popType: info.popKind === 'node-code' ? 'node-code' : null,
                server: readValue('.server-value') || info.server,
                latency: info.latency || null,
                dns: readValue('.dns-value'),
            };
            const copied = await copyTextToClipboard(JSON.stringify(details, null, 2));
            setSettingsFeedback(copied ? 'Details copied to clipboard.' : 'Clipboard copy failed.');
        });
        shadowRoot.addEventListener('keydown', (event) => {
            if (settingsPopover.hidden) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                setSettingsOpen(false);
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(
                settingsPopover.querySelectorAll('button:not([disabled])')
            );
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && shadowRoot.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && shadowRoot.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });

        setupPanelCollapse(host, panel);
        makeDraggable(host, panel);
        if (config.settings.panelCollapsed === false) {
            setPanelCollapsed(host, panel, false);
        }

        runDnsLookup(false);
    }

    function getProviderIcon(provider) {
        const rawProvider = String(provider || '').trim();
        const normalizedProvider = rawProvider.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (!normalizedProvider) return null;
        const providerToken = rawProvider
            .split(/[\s/;(]/)[0]
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '');
        const iconAliases = {
            iis: 'Microsoft-IIS',
            apachetomcat: 'Tomcat',
            apachecoyote: 'Tomcat',
        };
        const aliasKey = iconAliases[providerToken];
        if (aliasKey && cdnIcons[aliasKey]) return cdnIcons[aliasKey];
        if (normalizedProvider.includes('tomcat') && cdnIcons.Tomcat) return cdnIcons.Tomcat;
        const iconKey = Object.keys(cdnIcons).find((key) => {
            const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (normalizedProvider.length < 4 || normalizedKey.length < 4) {
                return normalizedProvider === normalizedKey || providerToken === normalizedKey;
            }
            return (
                normalizedProvider === normalizedKey || normalizedProvider.includes(normalizedKey)
            );
        });
        return iconKey ? cdnIcons[iconKey] : null;
    }

    function getProviderMonogram(provider) {
        const name = String(provider || '').trim();
        if (!name || /^unknown$/i.test(name)) return '?';
        const normalizedName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
        const knownMonograms = {
            nginx: 'NG',
            openresty: 'OR',
            apache: 'AP',
            litespeed: 'LS',
            edgenext: 'EN',
            bunnycdn: 'BC',
        };
        if (knownMonograms[normalizedName]) return knownMonograms[normalizedName];
        const stopWords = new Set(['cdn', 'cloud', 'server', 'network', 'networks', 'the', 'and']);
        const words = name
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .split(/[^a-zA-Z0-9]+/)
            .filter(Boolean);
        const meaningfulWords = words.filter((word) => !stopWords.has(word.toLowerCase()));
        const sourceWords = meaningfulWords.length ? meaningfulWords : words;
        if (sourceWords.length > 1) {
            return (sourceWords[0][0] + sourceWords[1][0]).toUpperCase();
        }
        if (sourceWords.length === 1) {
            return (
                sourceWords[0]
                    .replace(/[^a-zA-Z0-9]/g, '')
                    .slice(0, 2)
                    .toUpperCase() || '?'
            );
        }
        return Array.from(name.replace(/\s+/g, '')).slice(0, 2).join('').toUpperCase() || '?';
    }

    function getProviderRole(provider, server) {
        const webServerNames = new Set([
            'angie',
            'apache',
            'apache-coyote',
            'caddy',
            'envoy',
            'gunicorn',
            'haproxy',
            'iis',
            'jetty',
            'kestrel',
            'lighttpd',
            'litespeed',
            'microsoft-iis',
            'nginx',
            'openresty',
            'tengine',
            'tomcat',
            'traefik',
            'uvicorn',
            'varnish',
        ]);
        const providerName = String(provider || '')
            .trim()
            .split(/[\s/;(]/)[0]
            .toLowerCase();
        if (providerName && providerName !== 'unknown') {
            return webServerNames.has(providerName) ? 'WEB SERVER' : 'NETWORK SERVICE';
        }
        const serverName = String(server || '')
            .trim()
            .split(/[\s/;(]/)[0]
            .toLowerCase();
        return webServerNames.has(serverName) ? 'WEB SERVER' : 'NETWORK SERVICE';
    }

    function updateProviderCaption(host, provider, server) {
        if (!host || !host.shadowRoot) return;
        const caption = host.shadowRoot.querySelector('.provider-caption');
        if (caption) caption.textContent = getProviderRole(provider, server);
    }

    function updateCollapsedStatusTag(statusTag, icon, badgeMarkup) {
        if (!statusTag) return;
        const panel = statusTag.closest('#cdn-info-panel-enhanced');
        const pop = panel?.querySelector('.pop-value')?.textContent?.trim() || '—';
        const latency = panel?.querySelector('.latency-value')?.textContent?.trim() || '—';
        const cache = statusTag.dataset.cache || 'N/A';
        statusTag.innerHTML = `<span class="tag-brand" aria-hidden="true">${badgeMarkup}</span><span class="tag-readout"><span class="info-value tag-cache">${escapeHtml(cache)}</span><small class="tag-metrics">${escapeHtml(pop)} · ${escapeHtml(latency.replace(/\s+/g, ''))}</small></span>`;
    }

    function updateProviderBadge(host, provider) {
        if (!host || !host.shadowRoot) return;
        const icon = getProviderIcon(provider);
        const badgeMarkup = icon
            ? icon
            : `<span class="provider-monogram" aria-hidden="true">${escapeHtml(getProviderMonogram(provider))}</span>`;
        host.shadowRoot.querySelector('.provider-brand').innerHTML = badgeMarkup;
        const statusTag = host.shadowRoot.querySelector('.status-tag');
        updateCollapsedStatusTag(statusTag, icon, badgeMarkup);
        const cacheLabel =
            statusTag.dataset.cache === 'N/A'
                ? 'Cache status unavailable'
                : `Cache ${statusTag.dataset.cache || 'unknown'}`;
        statusTag.setAttribute('aria-label', `${cacheLabel}. Expand ${provider} network details`);
    }

    function saveUserSettings() {
        if (typeof GM_setValue !== 'undefined') {
            GM_setValue('cdnInfoSettings', JSON.stringify(config.settings));
        }
    }

    function usesBottomRightAnchor() {
        return (
            config.settings.panelPosition === 'bottom-right' ||
            Boolean(config.settings.customPosition) ||
            Boolean(config.settings.customAnchor)
        );
    }

    function getBottomRightAnchor(host) {
        const rect = host.getBoundingClientRect();
        return {
            right: Math.max(0, Math.round(window.innerWidth - rect.right)),
            bottom: Math.max(0, Math.round(window.innerHeight - rect.bottom)),
        };
    }

    function normalizeAnchor(anchor) {
        const right = Number(anchor?.right);
        const bottom = Number(anchor?.bottom);
        if (!Number.isFinite(right) || !Number.isFinite(bottom)) return null;
        return {
            right: Math.max(0, Math.round(right)),
            bottom: Math.max(0, Math.round(bottom)),
        };
    }

    function getConfiguredAnchor(host) {
        const customAnchor = normalizeAnchor(config.settings.customAnchor);
        if (customAnchor) return customAnchor;
        if (config.settings.customPosition && host) {
            const migratedAnchor = normalizeAnchor(getBottomRightAnchor(host));
            if (migratedAnchor) {
                config.settings.customAnchor = migratedAnchor;
                delete config.settings.customPosition;
                return migratedAnchor;
            }
        }
        return {
            right: Math.max(0, Math.round(parseFloat(config.initialPosition.right) || 20)),
            bottom: Math.max(0, Math.round(parseFloat(config.initialPosition.bottom) || 20)),
        };
    }

    function applyPanelAnchor(host, anchor) {
        const normalizedAnchor = normalizeAnchor(anchor);
        if (!normalizedAnchor) return;
        host.style.left = 'auto';
        host.style.top = 'auto';
        host.style.right = `${normalizedAnchor.right}px`;
        host.style.bottom = `${normalizedAnchor.bottom}px`;
    }

    function setPanelCollapsed(host, panel, collapsed, persist = true) {
        let anchor = null;
        if (usesBottomRightAnchor()) {
            anchor = getConfiguredAnchor(host);
            applyPanelAnchor(host, anchor);
        }
        panel.classList.toggle('collapsed', collapsed);
        host.classList.toggle('cdn-panel-collapsed', collapsed);
        host.dataset.collapsed = String(collapsed);
        if (!collapsed) setPanelDetailsHidden(panel, false);
        if (persist) {
            config.settings.panelCollapsed = collapsed;
            saveUserSettings();
        }
        host.shadowRoot
            .querySelector('.status-tag')
            .setAttribute('aria-expanded', String(!collapsed));
        requestAnimationFrame(() => {
            if (anchor) applyPanelAnchor(host, anchor);
            constrainPanelPosition(host);
        });
    }

    function setPanelDetailsHidden(panel, detailsHidden) {
        panel.classList.toggle('details-hidden', detailsHidden);
        const expandButton = panel.querySelector('.expand-btn');
        if (!expandButton) return;
        expandButton.setAttribute('aria-expanded', String(!detailsHidden));
        expandButton.setAttribute('aria-label', detailsHidden ? 'Show details' : 'Hide details');
        expandButton.title = detailsHidden ? 'Show details' : 'Hide details';
        expandButton.innerHTML = `<span>${detailsHidden ? 'Expand' : 'Less'}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>`;
    }

    function constrainPanelPosition(host) {
        const margin = 12;
        const rect = host.getBoundingClientRect();
        if (usesBottomRightAnchor()) {
            const anchor = getConfiguredAnchor(host);
            const maxRight = Math.max(margin, window.innerWidth - rect.width - margin);
            const maxBottom = Math.max(margin, window.innerHeight - rect.height - margin);
            const right = Math.min(Math.max(anchor.right, margin), maxRight);
            const bottom = Math.min(Math.max(anchor.bottom, margin), maxBottom);
            if (
                Math.abs(right - (window.innerWidth - rect.right)) < 1 &&
                Math.abs(bottom - (window.innerHeight - rect.bottom)) < 1
            ) {
                return;
            }
            applyPanelAnchor(host, { right, bottom });
            return;
        }
        const left = Math.max(margin, Math.min(rect.left, window.innerWidth - rect.width - margin));
        const top = Math.max(margin, Math.min(rect.top, window.innerHeight - rect.height - margin));
        if (Math.abs(left - rect.left) < 1 && Math.abs(top - rect.top) < 1) return;
        host.style.left = `${left}px`;
        host.style.top = `${top}px`;
        host.style.right = 'auto';
        host.style.bottom = 'auto';
        config.settings.customPosition = { left, top };
    }

    function setupPanelCollapse(host, panel) {
        const statusTag = host.shadowRoot.querySelector('.status-tag');
        const expandButton = host.shadowRoot.querySelector('.expand-btn');
        statusTag.addEventListener('click', (event) => {
            if (host.dataset.justDragged) return;
            event.stopPropagation();
            setPanelCollapsed(host, panel, false);
        });
        statusTag.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            setPanelCollapsed(host, panel, false);
        });
        expandButton.addEventListener('click', (event) => {
            event.stopPropagation();
            setPanelDetailsHidden(panel, !panel.classList.contains('details-hidden'));
            requestAnimationFrame(() => constrainPanelPosition(host));
        });
        setPanelCollapsed(host, panel, true, false);

        const controller = new AbortController();
        window.addEventListener('resize', () => constrainPanelPosition(host), {
            passive: true,
            signal: controller.signal,
        });
        const observer = new MutationObserver(() => {
            if (!host.isConnected) {
                controller.abort();
                observer.disconnect();
            }
        });
        observer.observe(document.body, { childList: true });
    }

    function makeDraggable(element, panelElement) {
        let startX = 0;
        let startY = 0;
        let elementX = 0;
        let elementY = 0;
        let activePointer = null;
        let hasMoved = false;
        let dragHandle = null;
        const dragTargets = [
            element.shadowRoot.querySelector('.status-tag'),
            element.shadowRoot.querySelector('.drag-btn'),
        ];

        function dragStart(event) {
            if (event.button !== 0 || activePointer !== null) return;
            activePointer = event.pointerId;
            dragHandle = event.currentTarget;
            hasMoved = false;
            startX = event.clientX;
            startY = event.clientY;
            const rect = element.getBoundingClientRect();
            elementX = rect.left;
            elementY = rect.top;
            dragHandle.setPointerCapture(activePointer);
            event.preventDefault();
        }

        function drag(event) {
            if (event.pointerId !== activePointer) return;
            const deltaX = event.clientX - startX;
            const deltaY = event.clientY - startY;
            if (!hasMoved && Math.hypot(deltaX, deltaY) < 5) return;
            if (!hasMoved) {
                hasMoved = true;
                element.style.left = `${elementX}px`;
                element.style.top = `${elementY}px`;
                element.style.right = 'auto';
                element.style.bottom = 'auto';
            }
            const margin = 12;
            const rect = element.getBoundingClientRect();
            const left = Math.max(
                margin,
                Math.min(elementX + deltaX, window.innerWidth - rect.width - margin)
            );
            const top = Math.max(
                margin,
                Math.min(elementY + deltaY, window.innerHeight - rect.height - margin)
            );
            element.style.left = `${left}px`;
            element.style.top = `${top}px`;
            element.style.right = 'auto';
            element.style.bottom = 'auto';
        }

        function dragEnd(event) {
            if (event.pointerId !== activePointer) return;
            if (dragHandle && dragHandle.hasPointerCapture(activePointer)) {
                dragHandle.releasePointerCapture(activePointer);
            }
            activePointer = null;
            dragHandle = null;
            if (!hasMoved) return;
            element.dataset.justDragged = '1';
            setTimeout(() => delete element.dataset.justDragged, 0);
            const anchor = getBottomRightAnchor(element);
            applyPanelAnchor(element, anchor);
            config.settings.customAnchor = anchor;
            delete config.settings.customPosition;
            saveUserSettings();
        }

        dragTargets.forEach((target) => {
            target.addEventListener('pointerdown', dragStart);
            target.addEventListener('pointermove', drag);
            target.addEventListener('pointerup', dragEnd);
            target.addEventListener('pointercancel', dragEnd);
        });
        panelElement.addEventListener('dragstart', (event) => event.preventDefault());
    }

    function shouldExcludePage() {
        const url = window.location.href.toLowerCase();
        if (config.excludePatterns.some((pattern) => pattern.test(url))) {
            console.log('[CDN Detector] Excluded by URL pattern.');
            return true;
        }
        const hostname = window.location.hostname.toLowerCase();
        const disabledSites = Array.isArray(config.settings.disabledSites)
            ? config.settings.disabledSites
            : [];
        if (disabledSites.includes(hostname)) {
            console.log('[CDN Detector] Excluded by site preference.');
            return true;
        }
        return false;
    }

    async function runExecution(retriesLeft) {
        const currentHref = window.location.href;
        const status = window.cdnScriptStatus;
        if (
            status[currentHref] === 'succeeded' ||
            shouldExcludePage() ||
            document.getElementById('cdn-info-host-enhanced')
        )
            return;
        console.log(`[CDN Detector] Attempting to fetch headers... Retries left: ${retriesLeft}`);
        try {
            const headStartTime = performance.now();
            let response = await fetch(currentHref, {
                method: 'HEAD',
                cache: 'no-store',
                redirect: 'follow',
                headers: {
                    'User-Agent': navigator.userAgent,
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
                },
            });
            let latency = createLatency(headStartTime, performance.now());
            Object.assign(latency, getResourceTiming(response.url));

            // If HEAD returns 403, try GET as some CDNs block HEAD requests
            if (response.status === 403 || response.status === 405) {
                console.log(
                    `[CDN Detector] HEAD returned ${response.status}, retrying with GET...`
                );
                const getStartTime = performance.now();
                response = await fetch(currentHref, {
                    method: 'GET',
                    cache: 'no-store',
                    redirect: 'follow',
                    headers: {
                        'User-Agent': navigator.userAgent,
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
                    },
                });
                latency = createLatency(getStartTime, performance.now(), 'GET');
                Object.assign(latency, getResourceTiming(response.url));
            }

            const info = parseInfo(response);
            if (info) {
                info.latency = latency;
                createDisplayPanel(info);
                status[currentHref] = 'succeeded';
                console.log('[CDN Detector] Success:', info);
            } else {
                throw new Error('No server info found.');
            }
        } catch (error) {
            console.warn(
                `[CDN Detector] Fetch failed: ${error.message}. This often indicates an active security challenge.`
            );
            status[currentHref] = 'retrying';
            if (retriesLeft > 0) {
                console.log(`[CDN Detector] Retrying in ${config.retry_delay / 1000} seconds...`);
                setTimeout(() => runExecution(retriesLeft - 1), config.retry_delay);
            } else {
                console.error('[CDN Detector] Max retries reached. Aborting for this page.');
                status[currentHref] = 'failed';
            }
        }
    }

    function loadUserSettings() {
        // Load settings from GM storage if available
        if (typeof GM_getValue !== 'undefined') {
            try {
                const savedSettings = GM_getValue('cdnInfoSettings');
                if (savedSettings) {
                    const parsed = JSON.parse(savedSettings);
                    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                        config.settings = { ...config.settings, ...parsed };
                    }
                    console.log('[CDN Detector] Loaded saved settings:', config.settings);
                } else {
                    console.log(
                        '[CDN Detector] No saved settings, using defaults:',
                        config.settings
                    );
                }
                if (!['auto', 'light', 'dark'].includes(config.settings.theme)) {
                    config.settings.theme = 'auto';
                }
                if (typeof config.settings.dnsLookup !== 'boolean') {
                    config.settings.dnsLookup = true;
                }
                const normalizedSites = [];
                if (Array.isArray(config.settings.disabledSites)) {
                    for (const site of config.settings.disabledSites) {
                        if (typeof site === 'string' && site.trim()) {
                            normalizedSites.push(site.trim().toLowerCase());
                        }
                    }
                }
                config.settings.disabledSites = normalizedSites;
                saveUserSettings();
            } catch (e) {
                console.warn('[CDN Detector] Failed to load user settings:', e);
            }
        } else {
            console.log('[CDN Detector] GM_getValue not available, using defaults');
        }
    }

    function registerMenuCommands() {
        if (typeof GM_registerMenuCommand === 'undefined') return;
        GM_registerMenuCommand('Enable CDN panel on this site', () => {
            const hostname = window.location.hostname.toLowerCase();
            const disabledSites = Array.isArray(config.settings.disabledSites)
                ? config.settings.disabledSites
                : [];
            config.settings.disabledSites = disabledSites.filter((site) => site !== hostname);
            saveUserSettings();
            window.location.reload();
        });
    }

    function main() {
        // Load user settings
        loadUserSettings();
        registerMenuCommands();

        setTimeout(() => runExecution(config.max_retries), config.initial_delay);
        let lastUrl = window.location.href;
        const observer = new MutationObserver(() => {
            if (window.location.href !== lastUrl) {
                console.log('[CDN Detector] URL changed (SPA), resetting...');
                lastUrl = window.location.href;
                const oldPanel = document.getElementById('cdn-info-host-enhanced');
                if (oldPanel) oldPanel.remove();
                setTimeout(() => runExecution(config.max_retries), config.initial_delay);
            }
        });
        if (document.body) {
            observer.observe(document.body, { childList: true, subtree: true });
        } else {
            new MutationObserver((__, obs) => {
                if (document.body) {
                    observer.observe(document.body, { childList: true, subtree: true });
                    obs.disconnect();
                }
            }).observe(document.documentElement, { childList: true });
        }

        // Listen for system theme changes
        const themeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        themeMediaQuery.addEventListener('change', () => {
            // Only update if using auto theme
            if (config.settings.theme === 'auto' || !config.settings.theme) {
                console.log('[CDN Detector] System theme changed, updating panel...');
                const oldPanel = document.getElementById('cdn-info-host-enhanced');
                if (oldPanel) refreshPanelTheme(oldPanel);
            }
        });

        // Listen for page theme changes (class/style changes on html/body)
        let lastPageTheme = detectPageTheme();
        console.log('[CDN Detector] Initial page theme detected:', lastPageTheme);
        let themeCheckTimeout;

        const pageThemeObserver = new MutationObserver(() => {
            // Debounce: only check after 300ms of no changes
            clearTimeout(themeCheckTimeout);
            themeCheckTimeout = setTimeout(() => {
                if (config.settings.theme === 'auto' || !config.settings.theme) {
                    const currentPageTheme = detectPageTheme();
                    console.log(
                        '[CDN Detector] Theme check - Last:',
                        lastPageTheme,
                        'Current:',
                        currentPageTheme
                    );

                    if (currentPageTheme !== lastPageTheme) {
                        console.log(
                            `[CDN Detector] Page theme changed: ${lastPageTheme} -> ${currentPageTheme}`
                        );
                        lastPageTheme = currentPageTheme;

                        const oldPanel = document.getElementById('cdn-info-host-enhanced');
                        if (oldPanel) refreshPanelTheme(oldPanel);
                    }
                }
            }, 300);
        });

        // Observe both html and body for attribute changes
        if (document.documentElement) {
            pageThemeObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class', 'style', ...pageThemeAttributes],
            });
        }
        if (document.body) {
            pageThemeObserver.observe(document.body, {
                attributes: true,
                attributeFilter: ['class', 'style', ...pageThemeAttributes],
            });
        }
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            parseInfo,
            getCacheStatus,
            cnameMatchesPattern,
            getProviderIcon,
            cdnIcons,
            getProviderRole,
            escapeHtml,
            createLatency,
            formatLatency,
            formatProtocol,
            loadRules,
            themeFromValue,
            themeFromBackgroundColor,
        };
    }

    if (typeof window !== 'undefined') main();
})();
