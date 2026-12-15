// 存储当前的代理设置（Service Worker 休眠后会丢失，需从 storage 恢复）
let currentProxySettings = null;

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
    chrome.storage.local.get(['proxySettings', 'proxyEnabled'], (result) => {
        if (result.proxyEnabled && result.proxySettings) {
            applyProxySettings(result.proxySettings);
        }
    });
}

restoreProxyFromStorage();
chrome.runtime.onStartup.addListener(restoreProxyFromStorage);
chrome.runtime.onInstalled.addListener(restoreProxyFromStorage);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'enableProxy' && message.proxySettings) {
        chrome.storage.local.set({ proxyEnabled: true });
        applyProxySettings(message.proxySettings);
        sendResponse({ success: true });
    } else if (message.action === 'disableProxy') {
        currentProxySettings = null;
        chrome.storage.local.set({ proxyEnabled: false });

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
        });
    }
    return true;
});

function applyProxySettings(proxySettings) {
    const { ip, port } = proxySettings;
    currentProxySettings = proxySettings;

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
        if (chrome.runtime.lastError) {
            console.error('代理设置失败:', chrome.runtime.lastError);
        } else {
            console.log('代理已设置:', ip, port);
        }
    });
}
