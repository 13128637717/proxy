// 存储当前的代理设置（Service Worker 休眠后会丢失，需从 storage 恢复）
let currentProxySettings = null;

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

function applyProxySettings(proxySettings, done) {
    const { ip, port } = proxySettings;
    const config = {
        mode: 'fixed_servers',
        rules: {
            singleProxy: {
                scheme: proxyScheme(proxySettings.scheme),
                host: ip,
                port: parseInt(port, 10)
            },
            bypassList: ['localhost', '127.0.0.1']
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
}
