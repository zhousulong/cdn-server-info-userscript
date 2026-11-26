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

console.log(`detection checks: ${checks}`);
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
