#!/usr/bin/env node
// Regression tests for response parsing, cache semantics and provider roles.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const rulesPath = new URL('../cdn_rules.json', import.meta.url);

globalThis.GM_getResourceText = (name) => {
    if (name !== 'cdn_rules') throw new Error(`Unexpected resource: ${name}`);
    return fs.readFileSync(rulesPath, 'utf8');
};

const {
    parseInfo,
    getCacheStatus,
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
} = require('../cdn-server-info.user.js');

loadRules();

function makeHeaders(values = {}) {
    const map = new Map(
        Object.entries(values).map(([name, value]) => [name.toLowerCase(), String(value)])
    );
    return {
        get(name) {
            return map.get(name.toLowerCase()) ?? null;
        },
        entries() {
            return map.entries();
        },
    };
}

function makeResponse(values = {}, url = 'https://example.com/') {
    return { url, headers: makeHeaders(values) };
}

function parse(values, url) {
    const originalLog = console.log;
    console.log = () => {};
    try {
        return parseInfo(makeResponse(values, url));
    } finally {
        console.log = originalLog;
    }
}

let failures = 0;
let checks = 0;

function check(name, callback) {
    checks++;
    try {
        callback();
    } catch (error) {
        failures++;
        console.error(`FAIL ${name}: ${error.message}`);
    }
}

check('Cloudflare headers and POP', () => {
    const result = parse({
        'cf-cache-status': 'HIT',
        'cf-ray': '8f1234567890-SJC',
    });
    assert.equal(result.provider, 'Cloudflare');
    assert.equal(result.cache, 'HIT');
    assert.equal(result.pop, 'SJC');
});

check('Akamai headers and POP', () => {
    const result = parse({
        server: 'AkamaiGHost',
        'x-ak-cache': 'HIT',
        'x-served-by': 'cache-lga1234-lga',
    });
    assert.equal(result.provider, 'Akamai');
    assert.equal(result.cache, 'HIT');
    assert.equal(result.pop, 'LGA');
    assert.equal(result.server, 'AkamaiGHost');
});

check('Alibaba preserves the reported numeric edge node code', () => {
    const result = parse({
        eagleid: '3ad80e2617943607821885547e',
        server: 'Tengine',
        via: 'cache18.cn3842[4,0]',
        'x-cache': 'MISS TCP_MISS',
    });
    assert.equal(result.provider, 'Alibaba Cloud CDN');
    assert.equal(result.pop, 'CN3842');
    assert.equal(result.popKind, 'node-code');
});

check('Alibaba preserves multi-layer and numeric node suffixes', () => {
    const result = parse({
        eagleid: 'test',
        via: 'cache53.l2ea120-5[57,57,200-0,M], cache19.l2ea120-5[59,0], ens-cache11.cn9604[96,95,200-0,M], ens-cache15.cn9604[98,0]',
    });
    assert.equal(result.pop, 'CN9604');
});

check('Alibaba does not invent a POP from unrelated Via formats', () => {
    const result = parse({ eagleid: 'test', via: '1.1 example.proxy' });
    assert.equal(result.pop, 'N/A');
});

check('Tencent does not confuse a request UUID with a POP', () => {
    const result = parse({
        'eo-cache-status': 'HIT',
        'eo-log-uuid': '8905593979387011449',
    });
    assert.equal(result.provider, 'Tencent Cloud CDN');
    assert.equal(result.pop, 'N/A');
});

check('ByteDance parses its city-bearing Via node code', () => {
    const result = parse({
        'x-tt-trace-tag': 'id=03;cdn-cache=hit;type=static',
        via: 'cache17.jswuxi-ct32[0,0]',
    });
    assert.equal(result.provider, 'ByteDance CDN');
    assert.equal(result.pop, 'JSWUXI');
    assert.equal(result.popKind, 'node-code');
});

check('ByteDance retains opaque numeric node IDs', () => {
    const result = parse({
        'x-tt-trace-tag': 'id=03;cdn-cache=miss;type=dyn',
        via: 'live4.cn7594[899,0]',
    });
    assert.equal(result.pop, 'CN7594');
});

check('Baidu exposes the reported cache node', () => {
    const result = parse({
        'x-logserver': 'yunjiasu-nginx',
        'ohc-cache-hit': '1 from bjct3',
    });
    assert.equal(result.provider, 'Baidu Cloud CDN');
    assert.equal(result.pop, 'BJCT3');
});

check('Huawei matches lowercase Via node codes', () => {
    const result = parse({
        'dl-from': 'HWCDN',
        via: 'HCDN-hdzj1',
    });
    assert.equal(result.provider, 'Huawei Cloud CDN');
    assert.equal(result.pop, 'HD-ZJ');
});

check('UpYun parses the documented Via node format', () => {
    const result = parse({
        server: 'marco/2.9',
        'x-upyun-width': '100',
        via: 'T.200.M, V.mix-hb-wuxi-084, T.61.1',
    });
    assert.equal(result.provider, 'UpYun');
    assert.equal(result.pop, 'MIX-HB-WUXI-084');
});

check('Vercel headers and POP', () => {
    const result = parse({
        'x-vercel-id': 'iad1::abc123',
        'x-vercel-cache': 'MISS',
    });
    assert.equal(result.provider, 'Vercel');
    assert.equal(result.cache, 'MISS');
    assert.equal(result.pop, 'IAD');
});

check('Caddy is treated as a web server', () => {
    const result = parse({ server: 'Caddy' });
    assert.equal(result.provider, 'Caddy');
    assert.equal(result.cache, 'N/A');
    assert.equal(getProviderRole(result.provider, result.server), 'WEB SERVER');
    assert.equal(getProviderIcon(result.provider), cdnIcons.Caddy);
});

check('Web server logos and roles cover common origin servers', () => {
    const cases = [
        ['lighttpd/1.4.73', cdnIcons.lighttpd],
        ['envoy', cdnIcons.Envoy],
        ['gunicorn/21.2.0', cdnIcons.Gunicorn],
        ['Jetty(11.0.15)', cdnIcons.Jetty],
        ['Kestrel', cdnIcons.Kestrel],
        ['Microsoft-IIS/10.0', cdnIcons['Microsoft-IIS']],
        ['IIS/10.0', cdnIcons['Microsoft-IIS']],
        ['Tomcat', cdnIcons.Tomcat],
        ['Apache/2.4.57', cdnIcons.Apache],
        ['Traefik', cdnIcons.Traefik],
        ['uvicorn', cdnIcons.Uvicorn],
        ['Varnish', cdnIcons.Varnish],
        ['HAProxy', cdnIcons.HAProxy],
        ['Angie/1.4.0', cdnIcons.Angie],
        ['Tengine', cdnIcons.Tengine],
        ['Tengine/2.3.3', cdnIcons.Tengine],
    ];
    for (const [serverHeader, expectedIcon] of cases) {
        const result = parse({ server: serverHeader });
        assert.equal(getProviderRole(result.provider, result.server), 'WEB SERVER', serverHeader);
        assert.equal(getProviderIcon(result.provider), expectedIcon, serverHeader);
    }
    assert.equal(getProviderIcon('Apache Tomcat/10.1'), cdnIcons.Tomcat);
    assert.equal(getProviderIcon('Apache-Coyote/1.1'), cdnIcons.Tomcat);
});

check('All provider logos use currentColor without hardcoded styles', () => {
    for (const [name, svg] of Object.entries(cdnIcons)) {
        assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'), `${name} should be an <svg>`);
        assert.ok(svg.includes('viewBox="'), `${name} missing viewBox`);
        assert.ok(svg.includes('currentColor'), `${name} should use currentColor`);
        assert.ok(!/#[0-9a-f]{3,8}/i.test(svg), `${name} has hardcoded hex color`);
        assert.ok(!/rgb\(/i.test(svg), `${name} has hardcoded rgb color`);
        assert.ok(!/<style|<defs/i.test(svg), `${name} should not contain <style> or <defs>`);
    }
});

check('Unknown response falls back safely', () => {
    const result = parse({});
    assert.equal(result.provider, 'Unknown');
    assert.equal(result.cache, 'N/A');
    assert.equal(result.pop, 'N/A');
});

check('NOHIT is not classified as HIT', () => {
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'NOHIT' })), 'N/A');
});

check('STALE is treated as HIT', () => {
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'STALE' })), 'HIT');
});

check('REVALIDATED is treated as MISS', () => {
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'REVALIDATED' })), 'MISS');
});

check('Underscore-delimited and RefreshHit cache tokens normalize accurately', () => {
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'TCP_HIT' })), 'HIT');
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'TCP_MEM_HIT' })), 'HIT');
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'TCP_MISS' })), 'MISS');
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'CONFIG_NOCACHE' })), 'BYPASS');
    assert.equal(getCacheStatus(makeHeaders({ 'x-cache': 'RefreshHit from cloudfront' })), 'HIT');
});

check('Cloudflare ignores upstream Vercel cache when Cloudflare status is present', () => {
    const result = parse({
        server: 'cloudflare',
        'cf-ray': 'a60dcb9abbf4c10b-LAX',
        'cf-cache-status': 'DYNAMIC',
        'x-vercel-cache': 'HIT',
    });
    assert.equal(result.provider, 'Cloudflare');
    assert.equal(result.cache, 'DYNAMIC');
    assert.equal(result.pop, 'LAX');
});

check('Fastly shielding reads the edge hop cache status and keeps NETWORK SERVICE role', () => {
    const result = parse({
        server: 'gunicorn',
        'x-cache': 'MISS, HIT, HIT',
        'x-served-by': 'cache-iad-khef600042-IAD, cache-bur-kbur8200109-BUR',
        'x-timer': 'S1795747478.961157,VS0,VE2',
    });
    assert.equal(result.provider, 'Fastly');
    assert.equal(result.cache, 'HIT');
    assert.equal(result.pop, 'BUR');
    assert.equal(getProviderRole(result.provider, result.server), 'NETWORK SERVICE');
});

check('Akamai parses akamai-cache-status, akamai-request-bc, and avoids Fastly x-served-by', () => {
    const dell = parse({
        'akamai-cache-status': 'Hit from child',
        'akamai-grn': '0.caa6dc17.1795747603.2ab1af50',
        'akamai-request-bc': '[a=23.220.166.202,b=716287824,c=g,n=US_CA_ELSEGUNDO,o=20940]',
    });
    assert.equal(dell.provider, 'Akamai');
    assert.equal(dell.cache, 'HIT');
    assert.equal(dell.pop, 'US-ELSEGUNDO');

    const adobe = parse({
        'akamai-cache-status': 'Miss from child, Hit from parent',
        'server-timing': 'ak_p; desc="106c798d6c410"',
        'x-served-by': 'cache-iad-kiad7000165-IAD, cache-bur-kbur8200134-BUR',
        'x-timer': 'S1795626546.903814,VS0,VE0',
    });
    assert.equal(adobe.provider, 'Akamai');
    assert.equal(adobe.cache, 'MISS');
    assert.equal(adobe.pop, 'N/A');
});

check('Azure Front Door extracts POP from x-azure-ref and normalizes x-cache', () => {
    const bypass = parse({
        'x-azure-ref': '20261127T024511Z-17569f4bcd8hh822hC1LAXutyw00000001b0000000001szz',
        'x-cache': 'CONFIG_NOCACHE',
    });
    assert.equal(bypass.provider, 'Microsoft Azure CDN');
    assert.equal(bypass.cache, 'BYPASS');
    assert.equal(bypass.pop, 'LAX');

    const hit = parse({
        'x-azure-ref': '20261127T024438Z-16594b599fcjx6g2hC1BY15chc0000001fzg000000003k6w',
        'x-cache': 'TCP_HIT',
    });
    assert.equal(hit.provider, 'Microsoft Azure CDN');
    assert.equal(hit.cache, 'HIT');
    assert.equal(hit.pop, 'BY1');
});

check('Vercel prioritizes x-vercel-pop over x-vercel-id region', () => {
    const result = parse({
        'x-vercel-cache': 'HIT',
        'x-vercel-id': 'sfo1::8nf2n-1795747478031-2fee6ffd06dc',
        'x-vercel-pop': 'LAX54-P1',
    });
    assert.equal(result.provider, 'Vercel');
    assert.equal(result.cache, 'HIT');
    assert.equal(result.pop, 'LAX');
});

check('KeyCDN and Medianova do not collide on x-edge-location', () => {
    const keycdn = parse({
        server: 'keycdn',
        'x-cache': 'HIT',
        'x-edge-location': 'usla',
    });
    assert.equal(keycdn.provider, 'KeyCDN');
    assert.equal(keycdn.cache, 'HIT');
    assert.equal(keycdn.pop, 'USLA');

    const medianova = parse({
        server: 'MNCDN-176140',
        'x-cache-status': 'Edge : HIT, ',
        'x-edge-location': 'US-387',
    });
    assert.equal(medianova.provider, 'Medianova');
    assert.equal(medianova.cache, 'HIT');
    assert.equal(medianova.pop, 'US');
});

check('Gcore, CDN77, and CacheFly extract normalized cache and edge POP', () => {
    const gcore = parse({
        server: 'nginx',
        cache: 'HIT, MISS',
        'x-id-fe': 'la1-hw-edge-gc10',
    });
    assert.equal(gcore.provider, 'Gcore');
    assert.equal(gcore.cache, 'HIT');
    assert.equal(gcore.pop, 'LA1');
    assert.equal(getProviderRole(gcore.provider, gcore.server), 'NETWORK SERVICE');

    const cdn77 = parse({
        server: 'CDN77-Turbo',
        'x-77-cache': 'MISS',
        'x-77-pop': 'losangelesUSCA',
        'x-nextjs-cache': 'HIT',
    });
    assert.equal(cdn77.provider, 'CDN77');
    assert.equal(cdn77.cache, 'MISS');
    assert.equal(cdn77.pop, 'USCA');

    const cachefly = parse({
        server: 'CFS 1124',
        'x-cf1': '28787:fN.lax1:co:1795605746:cacheN.lax1-01:P',
        'x-cf3': 'P',
    });
    assert.equal(cachefly.provider, 'CacheFly');
    assert.equal(cachefly.cache, 'BYPASS');
    assert.equal(cachefly.pop, 'LAX1');
});

check('ByteDance, Baidu, Huawei, and Alibaba handle L2/miss headers accurately', () => {
    const bytedance = parse({
        'x-tt-trace-tag': 'id=03;cdn-cache=miss;type=dyn',
        'x-bdcdn-cache-status': 'TCP_MEM_HIT',
        via: 'cache53.l2ea120-5[61,61,200-0,M], ens-cache12.cn8686[66,65,200-0,M]',
    });
    assert.equal(bytedance.provider, 'ByteDance CDN');
    assert.equal(bytedance.cache, 'HIT');
    assert.equal(bytedance.pop, 'CN8686');

    const baidu = parse({
        'ohc-cache-hit': 'lygct51 [1], csix95 [1]',
        'x-cache-status': 'MISS',
    });
    assert.equal(baidu.provider, 'Baidu Cloud CDN');
    assert.equal(baidu.cache, 'MISS');
    assert.equal(baidu.pop, 'LYGCT51');

    const huawei = parse({
        server: 'openresty',
        age: '1',
        'x-ccdn-cachettl': '2592000',
        via: 'CHN-JSyangzhou-AREACT6-CACHE2[351,TCP_MISS,354]',
    });
    assert.equal(huawei.provider, 'Huawei Cloud CDN');
    assert.equal(huawei.cache, 'MISS');
    assert.equal(huawei.pop, 'JS-YANGZHOU');
    assert.equal(getProviderRole(huawei.provider, huawei.server), 'NETWORK SERVICE');

    const alibaba = parse({
        eagleid: 'b465c72f17957475508201524e',
        'server-timing': 'cdn-cache; desc=Hit, request_time=0.002',
        via: 'ens-cache19.cn9603[2,0]',
    });
    assert.equal(alibaba.provider, 'Alibaba Cloud CDN');
    assert.equal(alibaba.cache, 'HIT');
    assert.equal(alibaba.pop, 'CN9603');
});

check('Header values are HTML-escaped', () => {
    assert.equal(
        escapeHtml('<script>alert("x")</script>'),
        '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
    );
});

check('Latency reports HTTP TTFB without claiming ICMP ping', () => {
    const result = createLatency(100, 135.6);
    assert.equal(result.value, '36 ms');
    assert.equal(result.ttfbMs, 36);
    assert.equal(result.method, 'HEAD');
    assert.equal(result.networkMs, null);
});

check('Theme tokens recognize dark and light naming conventions', () => {
    assert.equal(themeFromValue('dark'), 'dark');
    assert.equal(themeFromValue('theme-dark'), 'dark');
    assert.equal(themeFromValue('dark-mode'), 'dark');
    assert.equal(themeFromValue('night'), 'dark');
    assert.equal(themeFromValue('light'), 'light');
    assert.equal(themeFromValue('theme-light'), 'light');
    assert.equal(themeFromValue('light-mode'), 'light');
});

check('Theme tokens ignore unrelated class names', () => {
    assert.equal(themeFromValue('highlight'), null);
    assert.equal(themeFromValue('delight'), null);
    assert.equal(themeFromValue('dark:bg-black'), null);
    assert.equal(themeFromValue('light dark'), null);
    assert.equal(themeFromValue('auto'), null);
});

check('Rendered background colors use the original brightness threshold', () => {
    assert.equal(themeFromBackgroundColor('rgb(13, 18, 25)'), 'dark');
    assert.equal(themeFromBackgroundColor('rgb(255, 255, 255)'), 'light');
    assert.equal(themeFromBackgroundColor('rgb(107, 114, 128)'), 'dark');
    assert.equal(themeFromBackgroundColor('rgb(128, 128, 128)'), 'light');
    assert.equal(themeFromBackgroundColor('rgba(0, 0, 0, 0)'), null);
    assert.equal(themeFromBackgroundColor('transparent'), null);
});

check('GET fallback records its own request and network timing', () => {
    const result = createLatency(500, 1780, 'GET', 1200.4);
    assert.equal(result.value, '1.28 s');
    assert.equal(result.method, 'GET');
    assert.equal(result.networkMs, 1200);
});

check('Invalid latency stays unavailable', () => {
    assert.equal(formatLatency(null), 'N/A');
    assert.equal(formatLatency(-1), 'N/A');
    assert.equal(formatLatency(Infinity), 'N/A');
});

check('Protocol names are normalized for display', () => {
    assert.equal(formatProtocol('h2'), 'HTTP/2');
    assert.equal(formatProtocol('h3'), 'HTTP/3');
    assert.equal(formatProtocol('http/1.1'), 'HTTP/1.1');
    assert.equal(formatProtocol(''), null);
    assert.equal(formatProtocol(null), null);
});

check('BytePlus CDN parses multi-letter city Via node codes', () => {
    const result = parse({
        server: 'TLB',
        'x-tt-logid': '2026112707442438EB0EC64BD440296F3D',
        'x-tt-trace-tag': 'id=16;cdn-cache=miss;type=dyn',
        via: 'cache08.jswxct02',
    });
    assert.equal(result.provider, 'BytePlus CDN');
    assert.equal(result.cache, 'MISS');
    assert.equal(result.pop, 'JSWXCT');
    assert.equal(result.popKind, 'node-code');
});

check('Sufy separates overseas Qiniu zones and parses QNM cache/POP', () => {
    const result = parse({
        server: 'openresty',
        'x-qiniu-zone': 'as0',
        'x-qnm-cache': 'Miss,RawProxy',
        'x-m-log': 'QNM:dal129;QNM:dal25;SRCPROXY:dal20',
        'x-m-reqid': 'i1niZj1y3',
        'x-reqid': 'veAAAADiY2KB1usY',
    });
    assert.equal(result.provider, 'Sufy');
    assert.equal(result.cache, 'MISS');
    assert.equal(result.pop, 'DAL129');
    assert.equal(result.popKind, 'node-code');
    assert.ok(getProviderIcon('Sufy'));
});

check('Qiniu Cloud keeps domestic nodes and parses QNM cache/POP', () => {
    const result = parse({
        server: 'openresty',
        'x-qnm-cache': 'Miss,RawProxy',
        'x-m-log': 'QNM:cz30;SRCPROXY:cz17',
        'x-m-reqid': 'lpoAABfZC4PJ1usY',
    });
    assert.equal(result.provider, 'Qiniu Cloud');
    assert.equal(result.cache, 'MISS');
    assert.equal(result.pop, 'CZ30');
    assert.equal(result.popKind, 'node-code');

    const zoned = parse({
        'x-qiniu-zone': '0',
        'x-reqid': '5CIAAACGo7ew1usY',
    });
    assert.equal(zoned.provider, 'Qiniu Cloud');
});

console.log(`detection checks: ${checks}`);
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
