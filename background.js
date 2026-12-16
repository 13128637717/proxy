// 存储当前的代理设置（Service Worker 休眠后会丢失，需从 storage 恢复）
let currentProxySettings = null;

// 与弹窗缺省查询地址的主机名一致。配置缺失或地址非法时绕过这个主机
const DEFAULT_QUERY_HOST = 'dep.kungeek.com';

const FIXED_BYPASS = [
    '<local>',
    'localhost',
    '127.0.0.0/8',
    '[::1]',
    '10.0.0.0/8',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '169.254.0.0/16'
];

// 启用、清除和启动恢复串行执行，避免后完成的请求覆盖先完成的结果
const proxyJobs = [];
let proxyJobRunning = false;

function enqueueProxyJob(job) {
    proxyJobs.push(job);
    if (!proxyJobRunning) {
        runNextProxyJob();
    }
}

function runNextProxyJob() {
    const job = proxyJobs.shift();
    if (!job) {
        proxyJobRunning = false;
        return;
    }
    proxyJobRunning = true;
    job(function() {
        runNextProxyJob();
    });
}

// MV3 要求：事件监听器必须在 Service Worker 顶层同步注册，不能放在异步回调里
function proxyCredentials(settings) {
    if (!settings) {
        return null;
    }
    const username = settings.username;
    const password = settings.password;
    if (typeof username !== 'string' || username === '' || typeof password !== 'string' || password === '') {
        return null;
    }
    return { username: username, password: password };
}

function authHandler(details) {
    // 非代理认证交给浏览器自己的对话框
    if (!details.isProxy) {
        return {};
    }
    const settings = currentProxySettings;
    // auth 明确关闭时，即使存了账号密码也不回传
    if (!settings || settings.auth === false) {
        return {};
    }
    // auth 为 true，或旧数据没有布尔 auth：账号和密码都非空才回传
    const credentials = proxyCredentials(settings);
    if (!credentials) {
        return {};
    }
    return { authCredentials: credentials };
}

function proxyScheme(scheme) {
    if (scheme === 'http' || scheme === 'https' || scheme === 'socks5') {
        return scheme;
    }
    return 'http';
}

chrome.webRequest.onAuthRequired.addListener(
    authHandler,
    { urls: ['<all_urls>'] },
    ['blocking']
);

function restoreProxyFromStorage() {
    enqueueProxyJob(function(finish) {
        chrome.storage.local.get(['proxySettings', 'proxyEnabled'], (result) => {
            if (chrome.runtime.lastError || !result.proxyEnabled || !result.proxySettings) {
                finish();
                return;
            }
            applyProxySettings(result.proxySettings, function() {
                finish();
            });
        });
    });
}

restoreProxyFromStorage();
chrome.runtime.onStartup.addListener(restoreProxyFromStorage);
chrome.runtime.onInstalled.addListener(restoreProxyFromStorage);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'enableProxy' && message.proxySettings) {
        const proxySettings = message.proxySettings;
        enqueueProxyJob(function(finish) {
            const previousSettings = currentProxySettings;
            applyProxySettings(proxySettings, (error) => {
                if (error) {
                    sendResponse({ success: false, error: error.message });
                    finish();
                    return;
                }
                chrome.storage.local.set({
                    proxyEnabled: true,
                    proxySettings: proxySettings
                }, () => {
                    const saveError = chrome.runtime.lastError;
                    if (!saveError) {
                        sendResponse({ success: true });
                        finish();
                        return;
                    }
                    console.error('代理状态保存失败:', saveError);
                    rollbackProxy(previousSettings, function() {
                        sendResponse({ success: false, error: saveError.message });
                        finish();
                    });
                });
            });
        });
    } else if (message.action === 'disableProxy') {
        enqueueProxyJob(function(finish) {
            currentProxySettings = null;
            chrome.storage.local.set({ proxyEnabled: false }, () => {
                if (chrome.runtime.lastError) {
                    console.error('代理状态保存失败:', chrome.runtime.lastError);
                }
                chrome.proxy.settings.set({
                    value: { mode: 'system' },
                    scope: 'regular'
                }, () => {
                    if (chrome.runtime.lastError) {
                        console.error('代理禁用失败:', chrome.runtime.lastError);
                        sendResponse({ success: false, error: chrome.runtime.lastError.message });
                    } else {
                        console.log('代理已成功禁用');
                        sendResponse({ success: true });
                    }
                    finish();
                });
            });
        });
    } else if (message.action === 'testProxy') {
        enqueueProxyJob(function(finish) {
            const target = message.proxySettings;
            if (!target) {
                respond(sendResponse, { success: false, error: '连接失败' });
                finish();
                return;
            }
            const previousSettings = currentProxySettings;
            if (sameProxy(previousSettings, target)) {
                probeExitAddress().then(function(result) {
                    respond(sendResponse, {
                        success: true,
                        ip: result.ip,
                        region: result.region,
                        ms: result.ms
                    });
                    finish();
                }, function() {
                    respond(sendResponse, { success: false, error: '连接失败' });
                    finish();
                });
                return;
            }
            applyProxySettings(target, function(error) {
                if (error) {
                    respond(sendResponse, {
                        success: false,
                        error: error.message ? error.message : '连接失败'
                    });
                    finish();
                    return;
                }
                probeExitAddress().then(function(result) {
                    rollbackProxy(previousSettings, function() {
                        respond(sendResponse, {
                            success: true,
                            ip: result.ip,
                            region: result.region,
                            ms: result.ms
                        });
                        finish();
                    });
                }, function() {
                    rollbackProxy(previousSettings, function() {
                        respond(sendResponse, { success: false, error: '连接失败' });
                        finish();
                    });
                });
            });
        });
    }
    return true;
});

function rollbackProxy(previousSettings, done) {
    if (!previousSettings) {
        currentProxySettings = null;
        chrome.proxy.settings.set({
            value: { mode: 'system' },
            scope: 'regular'
        }, () => {
            if (chrome.runtime.lastError) {
                console.error('代理回滚失败:', chrome.runtime.lastError);
            }
            done();
        });
        return;
    }
    applyProxySettings(previousSettings, function(error) {
        if (error) {
            console.error('代理回滚失败:', error);
        }
        done();
    });
}

function bypassToken(hostname) {
    if (hostname.indexOf(':') !== -1 && hostname.charAt(0) !== '[') {
        return '[' + hostname + ']';
    }
    return hostname;
}

function hostFromQueryConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config) || typeof config.url !== 'string') {
        return DEFAULT_QUERY_HOST;
    }
    try {
        const parsed = new URL(config.url.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return DEFAULT_QUERY_HOST;
        }
        if (!parsed.hostname) {
            return DEFAULT_QUERY_HOST;
        }
        return bypassToken(parsed.hostname);
    } catch (e) {
        return DEFAULT_QUERY_HOST;
    }
}

function bypassListFor(host) {
    const list = FIXED_BYPASS.slice();
    const folded = host.toLowerCase();
    for (let i = 0; i < list.length; i++) {
        if (list[i].toLowerCase() === folded) {
            return list;
        }
    }
    list.push(host);
    return list;
}

function loadBypassList(done) {
    try {
        chrome.storage.local.get(['proxyQueryConfig'], function(result) {
            if (chrome.runtime.lastError) {
                done(bypassListFor(DEFAULT_QUERY_HOST));
                return;
            }
            done(bypassListFor(hostFromQueryConfig(result && result.proxyQueryConfig)));
        });
    } catch (e) {
        done(bypassListFor(DEFAULT_QUERY_HOST));
    }
}

function credentialText(value) {
    if (value == null) {
        return '';
    }
    return String(value);
}

function sameProxy(current, next) {
    if (!current) {
        return false;
    }
    if (String(current.ip) !== String(next.ip)) {
        return false;
    }
    const currentPort = parseInt(current.port, 10);
    const nextPort = parseInt(next.port, 10);
    if (!Number.isFinite(currentPort) || !Number.isFinite(nextPort) || currentPort !== nextPort) {
        return false;
    }
    if (proxyScheme(current.scheme) !== proxyScheme(next.scheme)) {
        return false;
    }
    if (current.auth !== next.auth) {
        return false;
    }
    if (credentialText(current.username) !== credentialText(next.username)) {
        return false;
    }
    return credentialText(current.password) === credentialText(next.password);
}

function parseIpip(text) {
    const raw = typeof text === 'string' ? text.trim() : '';
    const ipMatch = raw.match(/当前\s*IP[:：]\s*(\S+)/);
    if (!ipMatch || !ipMatch[1]) {
        throw new Error('连接失败');
    }
    const regionMatch = raw.match(/来自于[:：]\s*(.+)$/);
    return {
        ip: ipMatch[1],
        region: regionMatch && regionMatch[1] ? regionMatch[1].trim() : ''
    };
}

function probeExitAddress() {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(function() {
        controller.abort();
    }, 8000);
    return Promise.resolve().then(function() {
        return fetch('https://myip.ipip.net/', {
            method: 'GET',
            cache: 'no-store',
            signal: controller.signal
        });
    }).then(function(response) {
        if (!response.ok) {
            throw new Error('连接失败');
        }
        return response.text();
    }).then(function(text) {
        const parsed = parseIpip(text);
        return {
            ip: parsed.ip,
            region: parsed.region,
            ms: Date.now() - started
        };
    }).finally(function() {
        clearTimeout(timer);
    });
}

function respond(sendResponse, payload) {
    try {
        sendResponse(payload);
    } catch (e) {
        // 弹窗关掉后回复会失败，回滚和队列仍要走完
    }
}

function applyProxySettings(proxySettings, done) {
    const { ip, port } = proxySettings;
    loadBypassList(function(bypassList) {
        const config = {
            mode: 'fixed_servers',
            rules: {
                singleProxy: {
                    scheme: proxyScheme(proxySettings.scheme),
                    host: ip,
                    port: parseInt(port, 10)
                },
                bypassList: bypassList
            }
        };

        chrome.proxy.settings.set({
            value: config,
            scope: 'regular'
        }, () => {
            const error = chrome.runtime.lastError;
            if (error) {
                console.error('代理设置失败:', error);
                if (done) {
                    done(error);
                }
                return;
            }
            currentProxySettings = proxySettings;
            console.log('代理已设置:', ip, port);
            if (done) {
                done(null);
            }
        });
    });
}

// 只在接口地址变化时重放当前代理，用来换绕过列表。不看 proxySettings，避免启用写入再次进入
chrome.storage.onChanged.addListener(function(changes, area) {
    if (area !== 'local' || !Object.prototype.hasOwnProperty.call(changes, 'proxyQueryConfig')) {
        return;
    }
    enqueueProxyJob(function(finish) {
        if (!currentProxySettings) {
            finish();
            return;
        }
        applyProxySettings(currentProxySettings, function() {
            finish();
        });
    });
});
